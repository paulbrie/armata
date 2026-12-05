import "server-only";
import { readFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { z } from "zod";
import { env } from "@/lib/env";
import { UnavailableError } from "@/lib/errors";
import { ArmataSim, CliBackend, SimFailedError, SimMissingError } from "@/lib/armata/sim/cli";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";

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

let backend: CliBackend | null = null;

/**
 * A path from the environment, relative to the project. The standalone server (`npm start`) runs from
 * .next/standalone (its server.js changes directory there), so a relative path is taken from the project root.
 */
export function projectPath(path: string, cwd = process.cwd()): string {
  if (isAbsolute(path)) return path;
  const standalone = basename(cwd) === "standalone" && basename(dirname(cwd)) === ".next";
  return resolve(standalone ? resolve(cwd, "..", "..") : cwd, path);
}

function cliBackend(): CliBackend {
  if (!backend) {
    let sim: ArmataSim;
    try {
      sim = ArmataSim.fromBinary(projectPath(env.ARMATA_SIM_BIN));
    } catch (error) {
      if (error instanceof SimMissingError) throw new UnavailableError("The server has no Armata simulation to make maps with (npm run armata:fetch -- --sim)");
      throw error;
    }
    const root = projectPath(env.TNN_DIR);
    backend = new CliBackend(sim, { mapsDir: join(root, "maps"), workDir: join(root, "lab") });
  }
  return backend;
}

/** `difficulty`: the built-in AI's level, part of the battle (absent: easy, a battle's own). */
export async function getLabMap(seed: string, { side = "blue", difficulty }: { side?: string; difficulty?: string } = {}): Promise<WasmMapSource> {
  try {
    const map = await cliBackend().prepare({ map: { seed }, difficulty }, { side });
    const state = StateFileSchema.parse(JSON.parse(await readFile(map.state, "utf8")));
    return {
      key: map.key,
      side: map.side,
      player: map.player,
      scenario: state.battle.scenario,
      replay: state.replay,
      tick: state.tick,
      briefing: map.briefing,
    };
  } catch (error) {
    if (error instanceof SimFailedError) throw new UnavailableError(`The server could not make the map: ${error.message}`);
    throw error;
  }
}
