import "server-only";
import { readFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { z } from "zod";
import { env } from "@/lib/env";
import { UnavailableError } from "@/lib/errors";
import { ArmataSim, CliBackend, mapsDirFor, mapsDirOfBuild, SimFailedError, SimMissingError } from "@/lib/armata/sim/cli";
import { pinnedCopy, updateSimulation } from "@/lib/armata/sim/updater";
import { engineFaction } from "@/lib/lite/armata/kinds";
import { logger } from "@/lib/logger";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import { BriefingSchema, type Briefing } from "@/schemas/armata/briefing";

/**
 * The maps a browser trains on (the lab page's engine, lib/armata/sim/wasm.ts): made by the documented `armata`
 * command line, once per seed (~6 s), in the same cache as the server's trainer (TNN_DIR/maps), and served as
 * the engine resumes them: the tick-0 scenario and replay, and our player's briefing.
 */

/** The parts of the command line's battle file the engine needs. */
const StateFileSchema = z.object({
  battle: z.object({ scenario: z.string() }),
  replay: z.string(),
  tick: z.number().int(),
});

let backend: { mapsDir: string; cli: CliBackend } | null = null;

/**
 * A path from the environment, relative to the project. The standalone server (`npm start`) runs from
 * .next/standalone (its server.js changes directory there), so a relative path is taken from the project root.
 */
export function projectPath(path: string, cwd = process.cwd()): string {
  if (isAbsolute(path)) return path;
  const standalone = basename(cwd) === "standalone" && basename(dirname(cwd)) === ".next";
  return resolve(standalone ? resolve(cwd, "..", "..") : cwd, path);
}

const missing = () => new UnavailableError("The server has no Armata simulation to make maps with (npm run armata:fetch -- --sim)");

/** The command line's backend, made again when the simulation is fetched again (its maps: that build's own). */
function cliBackend(): CliBackend {
  // (a pinned process: its own copy of the build, nobody else renames it)
  const bin = pinnedBin ?? projectPath(env.ARMATA_SIM_BIN);
  const root = projectPath(env.TNN_DIR);
  let mapsDir: string;
  try {
    mapsDir = pinnedMapsDir ?? mapsDirFor(root, bin);
  } catch {
    throw missing();
  }
  if (backend?.mapsDir !== mapsDir) {
    let sim: ArmataSim;
    try {
      sim = ArmataSim.fromBinary(bin);
    } catch (error) {
      if (error instanceof SimMissingError) throw missing();
      throw error;
    }
    backend = { mapsDir, cli: new CliBackend(sim, { mapsDir, workDir: join(root, "lab") }) };
  }
  return backend.cli;
}

/**
 * Only what the tab reads of a briefing (BriefingSchema): the whole is ~2.6 MB of JSON (the map's buildings, props…),
 * ~35× this, and a tab keeping a test's maps (a duel's has two briefings) ran out of memory (#416: Chrome's code 5).
 */
// —— #945, the simulation kept as armata.game publishes it (its engine refuses maps made by another build) ——

/** how often the server asks armata.game whether its simulation is still the current one */
export const SIM_CHECK_MS = 5 * 60 * 1000;
let simCheckedAt = -Infinity;
let simChecking: Promise<void> | null = null;
/** false: this process stays on its build (a long run on the training servers: its engine is loaded once) */
let simFollows = true;
/** the pinned process's own copy of its build, and that build's maps (the shared binary's folder when pinned) */
let pinnedBin: string | null = null;
let pinnedMapsDir: string | null = null;

/**
 * The simulation brought to armata.game's current build: asked at most every SIM_CHECK_MS (one ask at a time), or now
 * (`now`). A new build gets a fresh backend (its maps apart: `mapsDirFor`). Never throws: armata.game unreachable,
 * the build in place stays.
 */
export function keepSimulationCurrent(now = false): Promise<void> {
  if (!simFollows && !now) return Promise.resolve();
  if (!now && Date.now() - simCheckedAt < SIM_CHECK_MS) return simChecking ?? Promise.resolve();
  simChecking ??= (async () => {
    simCheckedAt = Date.now();
    const update = await updateSimulation({ bin: projectPath(env.ARMATA_SIM_BIN), site: env.ARMATA_SITE_URL });
    if (update.updated) {
      backend = null;
      logger.info({ md5: update.md5 }, "Armata's simulation: armata.game's new build in place");
    } else if (update.skipped) logger.warn({ reason: update.skipped }, "Armata's simulation couldn't be checked: the build in place stays");
  })().finally(() => (simChecking = null));
  return simChecking;
}

/**
 * This process stays on the build it has now (the training scripts, after one `keepSimulationCurrent(true)`): it asks
 * no more, and makes its maps with its own copy of the build (another process following armata.game renames the shared
 * one: its maps would be the new build's, which this process's engine refuses).
 */
export async function pinSimulation(): Promise<void> {
  simFollows = false;
  try {
    // (its folder fixed only once the copy is made: a failed copy leaves the process following the shared binary)
    const { copy, build } = await pinnedCopy(projectPath(env.ARMATA_SIM_BIN));
    pinnedMapsDir = mapsDirOfBuild(projectPath(env.TNN_DIR), build);
    pinnedBin = copy;
    backend = null;
  } catch (error) {
    logger.warn({ err: error instanceof Error ? error.message : String(error) }, "Armata's simulation couldn't be copied: this run makes its maps with the shared one");
  }
}

export function tabBriefing(briefing: unknown): Briefing {
  return BriefingSchema.parse(briefing);
}

/**
 * #733, the whole catalogue as a battle's briefing has it (every faction's units and weapons, all their figures: the
 * Armory's source), from map 1's (made once, like any map). Unparsed: the tab's briefing keeps only what bots read.
 */
export async function catalogueBriefing(): Promise<unknown> {
  await keepSimulationCurrent();
  try {
    const map = await cliBackend().prepare({ map: { seed: "1" } }, { side: "blue" });
    return map.briefing;
  } catch (error) {
    if (error instanceof SimFailedError) throw new UnavailableError(`The server could not make the map: ${error.message}`);
    throw error;
  }
}

/**
 * `difficulty`: the built-in AI's level, part of the battle (absent: easy, a battle's own). `duel` (#416): no built-in
 * AI, both sides played in the tab: blue's seat, and red's as `rival`. `army` (#945): blue's faction (absent: US,
 * Armata's default; "eastern": the engine's Russia since its api 3 build, #967); red keeps its own (Russia).
 */
export async function getLabMap(
  seed: string,
  { side = "blue", difficulty, duel = false, size, army }: { side?: string; difficulty?: string; duel?: boolean; size?: string; army?: string } = {},
): Promise<WasmMapSource> {
  await keepSimulationCurrent();
  try {
    // #733: a size (small: Armata's default, the caches' maps until then: left out); #945: an army (US: left out)
    const map = await cliBackend().prepare(
      { map: { seed, ...(size && size !== "small" ? { size } : {}) }, difficulty, ...(army && army !== "us" ? { factions: { blue: engineFaction(army) } } : {}) },
      { side, duel },
    );
    const state = StateFileSchema.parse(JSON.parse(await readFile(map.state, "utf8")));
    return {
      key: map.key,
      side: map.side,
      player: map.player,
      scenario: state.battle.scenario,
      replay: state.replay,
      tick: state.tick,
      briefing: tabBriefing(map.briefing),
      ...(map.rival ? { rival: { ...map.rival, briefing: tabBriefing(map.rival.briefing) } } : {}),
    };
  } catch (error) {
    if (error instanceof SimFailedError) throw new UnavailableError(`The server could not make the map: ${error.message}`);
    throw error;
  }
}
