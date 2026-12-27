/**
 * #772, /training's Armata battles played on this machine, side against side: a save of Training's networks, the
 * scripted East (`src/lib/lite/armata/script.ts`), or Armata's built-in AI (East only), on the maps the command line
 * makes, in Node worker threads with Armata's engine (as `tnn-node-sim.ts`). The battles are the tab's, move for move.
 *
 *   npm run lite:duel -- --west save:<name|id> --east script [--maps 101,102,103] [--duration 1800] [--workers 3]
 *   npm run lite:duel -- --west file:<save.json> --east ai --difficulty hard
 *   npm run lite:duel -- --west script --east ai --difficulty hard
 *   npm run lite:duel -- --west script:battery --east script:phalanx --army europe   (#945: West's army; East's: Eastern)
 *   npm run lite:duel -- --west file:<save.json> --east script:phalanx --funding equal --maps 101,102 --losses --trace 60
 *   npm run lite:duel -- --west save:<name> --east script --east-doctrine '{"mix":{"infantry":1},"oneZone":true}'
 *
 * #945: `--record <file>` (West a script): what West's script saw and said, as a network's inputs and outputs, one JSON
 * line a battle (its commander's every decision, a unit's one in `--record-rate`, 0.1), to clone it into the networks
 * (`npm run lite:clone`).
 *
 * #945, mixed experts: `--west-units script:<name> [--west-units-doctrine '<json>'] --west-units-kinds infantry,tank|all`
 * (and `--east-units…`) on a save's side: those kinds' units play by the script's rules, the commander and the other
 * kinds by the save's networks.
 *
 * #945, deterministic experts: `--west-experts apache` (and `--east-experts`) on a script's or a save's side: its
 * helicopters by the Apache's rule (close to the front line, pulling back from missiles), the rest as they were.
 *
 * #931: `--west-doctrine` / `--east-doctrine '<json>'` change a script's doctrine (`doctrineWith`: a kind's mix or
 * stance one by one); `--losses` prints each side's units gone, by kind and by the kind that last aimed at each;
 * `--trace [s]`, every s of fighting (120), the zones' holders (W, E, ·), the score and each side's units by kind.
 *
 * #930: each battle also says West's standoff (its artillery, air defence and supply: rounds fired, of them at a target in
 * reach on its order, seconds within an enemy ground unit's reach, units lost), and the battles' mean at the end.
 *
 * A side: `script` (the Sentinel) or `script:<name>` (#931: one of `SCRIPTS`, the Phalanx; #945 the Battery, the Column), `save:<name or id>` (a save kept on the server, `lite_networks`), `file:<path>`
 * (a save exported from the page), `ai` (East: Armata's built-in AI at `--difficulty`). Both sides ours: a duel's map
 * (no built-in AI, no income bonus). Each game thread holds ~300–600 MB: keep `--workers` small on a shared server.
 */
import { appendFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import type { RuleSet } from "@/lib/lite/armata/rules";
import { shouldReportDuelProgress } from "@/lib/lite/duel-progress";
import type { LiteSave } from "@/schemas/entities/lite";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const SIM_BIN = join(ROOT, "vendor/armata-sim/armata");
/** #945: the build this duel makes its maps with (its own copy, taken at its start), and that build's maps */
let simBin = SIM_BIN;
let simMapsDir: string | null = null;
const TNN_DIR = join(ROOT, ".tnn");

/** A side as the threads get it: a save's networks (its settings with them), or the script. */
type SideSpec =
  | { kind: "script"; name: string; patch?: unknown; experts?: string[] }
  | {
      kind: "save";
      name: string;
      hidden: number;
      brains: number[][];
      duration: number;
      split: boolean;
      links: LiteSave["config"]["links"];
      filterRequests: boolean;
      rewards: unknown;
      /** #945, mixed experts: these kinds' units by a script's rules (`script:<name>`, its doctrine patched), the rest by the save's networks */
      units?: { name: string; patch?: unknown; kinds: string[] };
      /** #945: deterministic experts by name (`experts.ts`: apache) */
      experts?: string[];
      /** #945: the save's rule sets (`rules.ts`: built on Training's settings card) */
      ruleSets?: unknown[];
    }
  | { kind: "ai" };

interface DuelJob {
  seed: string;
  /** a line every this many seconds of fighting (0: none) */
  traceS: number;
  west: SideSpec;
  east: SideSpec;
  duration: number;
  funding: "armata" | "equal";
  /** #945: record West's script (a unit's decisions: this share of them; the commander's: all) */
  record?: number;
}

/** #945: what a script saw and said (each row: the inputs, then the outputs), the commander's and by kind */
export interface DuelSamples {
  commander: number[][];
  units: Record<string, number[][]>;
}

export interface DuelResult {
  seed: string;
  outcome: "won" | "lost" | "draw";
  decided: boolean;
  /** West's and East's score, zones held, units on the field at the end and fielded in all */
  score: { west: number; east: number };
  zones: { west: number; east: number };
  alive: { west: number; east: number };
  start: { west: number; east: number };
  time: number;
  bought: { west: Record<string, number>; east: Record<string, number> | null };
  refused: { west: number; east: number };
  /** each side's units gone, by kind, and by the kind that last aimed at each (the battle's frames) */
  losses: { west: Record<string, Record<string, number>>; east: Record<string, Record<string, number>> };
  /** every `traceS` of fighting: the time, the score, the zones' holders, each side's units by kind */
  trace: string[];
  ms: number;
  samples?: DuelSamples;
  /** #930: West's units by kind as the standoff judges them (rounds fired, seconds exposed, units lost: `standoff.ts`) */
  tally: Record<string, { fired: number; aimed: number; exposedS: number; lost: number }> | null;
}

interface MapSource {
  key: string;
  side: string;
  player: string;
  scenario: string;
  replay: string;
  tick: number;
  briefing: unknown;
  rival?: { side: string; player: string; briefing: unknown };
}

// ---------------------------------------------------------------- the main thread

const maps = new Map<string, Promise<MapSource>>();

export function mapSource(seed: string, duel: boolean, difficulty: string, army: string, size: string, cache = maps): Promise<MapSource> {
  const key = `${seed}-${duel ? "duel" : difficulty}-${army}-${size}`;
  let map = cache.get(key);
  if (!map) {
    map = (async () => {
      const { ArmataSim, CliBackend, mapsDirFor } = await import("@/lib/armata/sim/cli");
      const { z } = await import("zod");
      const { engineFaction } = await import("@/lib/lite/armata/kinds");
      const cli = new CliBackend(ArmataSim.fromBinary(simBin), { mapsDir: simMapsDir ?? mapsDirFor(TNN_DIR, simBin), workDir: join(TNN_DIR, "lab") });
      // #945: West's army (US: Armata's own, left out)
      const factions = army !== "us" ? { factions: { blue: engineFaction(army) } } : {};
      // #945: its size (small: Armata's default, left out)
      const prepared = await cli.prepare({ map: { seed, ...(size !== "small" ? { size } : {}) }, ...(duel ? {} : { difficulty: difficulty as never }), ...factions }, { side: "blue", duel });
      const state = z
        .object({ battle: z.object({ scenario: z.string() }), replay: z.string(), tick: z.number().int() })
        .parse(JSON.parse(await readFile(prepared.state, "utf8")));
      return {
        key: prepared.key,
        side: prepared.side,
        player: prepared.player,
        scenario: state.battle.scenario,
        replay: state.replay,
        tick: state.tick,
        briefing: prepared.briefing,
        ...(prepared.rival ? { rival: prepared.rival } : {}),
      };
    })();
    cache.set(key, map);
  }
  return map;
}

/** A side from the command line: `script`, `ai`, `save:<name|id>`, `file:<path>`. */
export async function sideOf(spec: string, patch?: unknown): Promise<SideSpec> {
  if (spec === "script" || spec === "sentinel") return { kind: "script", name: "sentinel", ...(patch ? { patch } : {}) };
  if (spec.startsWith("script:")) {
    const { SCRIPTS } = await import("@/lib/lite/armata/script");
    const name = spec.slice(7);
    if (!(name in SCRIPTS)) throw new Error(`no script “${name}”: ${Object.keys(SCRIPTS).join(", ")}`);
    return { kind: "script", name, ...(patch ? { patch } : {}) };
  }
  if (spec === "ai") return { kind: "ai" };
  const { LiteSaveSchema, playsOnArmata } = await import("@/schemas/entities/lite");
  let name: string;
  let raw: unknown;
  if (spec.startsWith("file:")) {
    name = spec.slice(5);
    raw = JSON.parse(await readFile(spec.slice(5), "utf8"));
  } else if (spec.startsWith("save:")) {
    const wanted = spec.slice(5);
    const { env } = await import("@/lib/env");
    const { Client } = await import("pg");
    const client = new Client({ connectionString: env.DATABASE_URL });
    await client.connect();
    try {
      const byId = /^[0-9a-f-]{36}$/i.test(wanted);
      const { rows } = await client.query<{ name: string; generation: number; save: unknown }>(
        `select name, generation, save from lite_networks where ${byId ? "id = $1::uuid" : "name = $1"} order by created_at desc limit 1`,
        [wanted],
      );
      if (!rows[0]) throw new Error(`no save “${wanted}” on this server`);
      name = `${rows[0].name} (gen ${rows[0].generation})`;
      raw = rows[0].save;
    } finally {
      await client.end();
    }
  } else throw new Error(`a side is script, ai, save:<name|id> or file:<path>, not “${spec}”`);
  const save = LiteSaveSchema.parse(raw);
  if (!playsOnArmata(save)) throw new Error(`“${name}” is a save of lite's own simulator (version ${save.version}): it can't play Armata`);
  console.error(`${spec}: ${name}, hidden ${save.config.hidden}, trained ${save.config.duration} s battles, zones ${save.config.zones}`);
  return sideFromSave(save, name);
}

export async function sideFromSave(save: Pick<LiteSave, "config" | "rewards" | "slots">, name: string): Promise<SideSpec> {
  const { createSlots } = await import("@/lib/lite/trainer");
  const { ARMATA_LAYOUT } = await import("@/lib/lite/armata/trainer");
  const { seededRandom } = await import("@/lib/lite/map");
  // slots the save lacks get fresh networks (as a live agent's: `live.ts`)
  const brains = createSlots(save.config, seededRandom(1), save.slots, ARMATA_LAYOUT).map((slot) => Array.from(slot.params));
  // #945: the save's own experts (as its training and live play honour them); --west-experts replaces them
  return { kind: "save", name, hidden: save.config.hidden, brains, duration: save.config.duration, split: save.config.zones === "split", links: save.config.links, filterRequests: save.config.filterRequests, rewards: save.rewards, experts: [...(save.config.experts ?? [])], ruleSets: [...(save.config.ruleSets ?? [])] };
}

const THREAD_MB = 700;
const SPARE_MB = 4000;

export async function pool(size: number) {
  const available = (await readFile("/proc/meminfo", "utf8").catch(() => "")).match(/MemAvailable:\s+(\d+) kB/);
  if (available) {
    const fits = Math.floor((Number(available[1]) / 1024 - SPARE_MB) / THREAD_MB);
    if (fits < 1) throw new Error(`not enough free memory for a game thread (${Math.round(Number(available[1]) / 1024)} MB available)`);
    size = Math.min(size, fits);
  }
  const { engineFiles } = await import("./tnn-node-sim");
  // #945: armata.game's current simulation, as its engine (fetched next) is: a map made by another build is refused
  const { pinnedCopy, updateSimulation } = await import("@/lib/armata/sim/updater");
  const sim = await updateSimulation({ bin: SIM_BIN, site: "https://www.armata.game" });
  if (sim.updated) console.error(`Armata's simulation: armata.game's new build in place (${sim.md5})`);
  else if (sim.skipped) console.error(`Armata's simulation couldn't be checked (${sim.skipped}): the build in place plays`);
  // its maps made with its own copy of that build (another duel or server following armata.game may rename the shared one)
  const { mapsDirOfBuild } = await import("@/lib/armata/sim/cli");
  // (the folder fixed only once the copy is made: a failed copy leaves the duel on the shared binary and its folder)
  const pinned = await pinnedCopy(SIM_BIN).catch(() => null);
  if (pinned) {
    simBin = pinned.copy;
    simMapsDir = mapsDirOfBuild(TNN_DIR, pinned.build);
  }
  const files = await engineFiles();
  const workers = Array.from({ length: size }, () => new Worker(fileURLToPath(import.meta.url), { workerData: files }));
  await Promise.all(
    workers.map(
      (worker) =>
        new Promise<void>((done, fail) => {
          worker.once("message", (message: { type: string; error?: string }) => (message.type === "ready" ? done() : fail(new Error(message.error ?? "the worker failed"))));
          worker.once("error", fail);
          worker.once("exit", (code) => fail(new Error(`a game thread exited (code ${code})`)));
        }),
    ),
  ).catch(async (error: unknown) => {
    await Promise.all(workers.map((worker) => worker.terminate()));
    throw error;
  });
  const idle = [...workers];
  const waiting: (() => void)[] = [];
  let next = 0;
  return {
    size,
    async play(job: DuelJob, map: MapSource): Promise<DuelResult> {
      while (!idle.length) await new Promise<void>((wake) => waiting.push(wake));
      const worker = idle.pop()!;
      const id = next++;
      try {
        return await new Promise<DuelResult>((done, fail) => {
          if (worker.threadId === -1) return fail(new Error("a game thread has exited"));
          const onExit = (code: number) => {
            worker.off("message", onMessage);
            fail(new Error(`a game thread exited (code ${code})`));
          };
          const onMessage = (message: { type: string; id: number; result?: DuelResult; error?: string }) => {
            if (message.id !== id) return;
            worker.off("message", onMessage);
            worker.off("exit", onExit);
            if (message.type === "result") done(message.result!);
            else fail(new Error(message.error));
          };
          worker.on("message", onMessage);
          worker.once("exit", onExit);
          worker.postMessage({ id, job, map });
        });
      } finally {
        idle.push(worker);
        waiting.shift()?.();
      }
    },
    close: () => Promise.all(workers.map((worker) => worker.terminate())),
  };
}

export function options(argv: string[]) {
  const named: Record<string, string> = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!;
    if (arg.startsWith("--")) named[arg.slice(2)] = argv[++index] ?? "";
  }
  return named;
}

const counts = (bought: Record<string, number> | null) =>
  bought
    ? Object.entries(bought)
        .filter(([, n]) => n > 0)
        .map(([kind, n]) => `${n} ${kind}`)
        .join(", ")
    : "(Armata's AI)";

const lossesOf = (losses: Record<string, Record<string, number>>) =>
  Object.entries(losses)
    .map(([kind, by]) => `${Object.values(by).reduce((sum, n) => sum + n, 0)} ${kind} (${Object.entries(by).map(([killer, n]) => `${n} by ${killer}`).join(", ")})`)
    .join("; ");

async function cli() {
  const named = options(process.argv.slice(2));
  if (!named.west || !named.east) {
    console.log("npm run lite:duel -- --west <script|save:<name|id>|file:<path>> --east <script|ai|save:…|file:…> [--maps 101,102,103] [--duration s] [--difficulty hard] [--funding armata|equal] [--army us|europe|eastern] [--workers 3] [--record <file> [--record-rate 0.1]]");
    return;
  }
  const { LINK_MODES } = await import("@/lib/lite/armata/links");
  const west = await sideOf(named.west, named["west-doctrine"] ? JSON.parse(named["west-doctrine"]) : undefined);
  const east = await sideOf(named.east, named["east-doctrine"] ? JSON.parse(named["east-doctrine"]) : undefined);
  for (const [key, side] of [["west", west], ["east", east]] as const) {
    const override = named[key + "-links"];
    if (override === undefined) continue;
    const mode = LINK_MODES.find((value) => value === override);
    if (side.kind !== "save" || !mode) throw new Error("--" + key + "-links requires a saved side and off, peers or specialists");
    side.links = mode;
    console.error(key + " links: " + mode);
  }
  // #945: a save's units of some kinds played by a script's rules
  const { ARMATA_KINDS } = await import("@/lib/lite/armata/kinds");
  const { EXPERTS } = await import("@/lib/lite/armata/experts");
  for (const [label, side] of [["west", west], ["east", east]] as const) {
    const experts = named[`${label}-experts`];
    if (experts) {
      if (side.kind === "ai") throw new Error(`--${label}-experts: Armata's AI plays by its own rules`);
      const names = experts.split(",");
      for (const name of names) if (!(name in EXPERTS)) throw new Error(`--${label}-experts: no expert “${name}” (${Object.keys(EXPERTS).join(", ")})`);
      side.experts = names;
    }
    const units = named[`${label}-units`];
    if (!units) continue;
    if (side.kind !== "save") throw new Error(`--${label}-units plays a save's units by a script: --${label} must be a save`);
    const script = units.replace(/^script:/, "");
    const { SCRIPTS } = await import("@/lib/lite/armata/script");
    if (!(script in SCRIPTS)) throw new Error(`no script “${script}”: ${Object.keys(SCRIPTS).join(", ")}`);
    const asked = (named[`${label}-units-kinds`] ?? "all").split(",");
    const kinds = asked.includes("all") ? [...ARMATA_KINDS] : asked;
    for (const kind of kinds) if (!(ARMATA_KINDS as readonly string[]).includes(kind)) throw new Error(`--${label}-units-kinds: no kind “${kind}” (${ARMATA_KINDS.join(", ")})`);
    side.units = { name: script, kinds, ...(named[`${label}-units-doctrine`] ? { patch: JSON.parse(named[`${label}-units-doctrine`]!) } : {}) };
  }
  if (west.kind === "ai") throw new Error("Armata's AI plays East only");
  const seeds = (named.maps ?? "101,102,103").split(",");
  const duel = east.kind !== "ai";
  const difficulty = named.difficulty ?? "hard";
  // #945: the army West plays (us, europe, eastern: the engine's Russia, #967); East keeps its own (Russia)
  const army = named.army ?? "us";
  if (!["us", "europe", "eastern"].includes(army)) throw new Error(`--army is us, europe or eastern, not “${army}”`);
  // #945: the maps' size (small, medium, large; mixed: each seed its own, as training's)
  const mapSize = named.size ?? "small";
  if (!["small", "medium", "large", "mixed"].includes(mapSize)) throw new Error(`--size is small, medium, large or mixed, not “${mapSize}”`);
  // the battle's length: as asked, else as the save trained, else Armata's own 1800 s
  const duration = Number(named.duration ?? (west.kind === "save" ? west.duration : east.kind === "save" ? east.duration : 1800));
  const funding = named.funding === "equal" ? "equal" : "armata";
  const sims = await pool(Number(named.workers ?? 3));
  const started = Date.now();
  try {
    const { sizeOf } = await import("@/lib/lite/armata/protocol");
    const sources = await Promise.all(seeds.map((seed) => mapSource(seed, duel, difficulty, army, sizeOf({ mapSize: mapSize as "small" }, Number(seed)))));
    const traceS = named.trace === undefined ? 0 : Number(named.trace || 120);
    const recordTo = named.record;
    if (recordTo && west.kind !== "script") throw new Error("--record records a script: West must be one");
    const record = recordTo ? Number(named["record-rate"] ?? 0.1) : undefined;
    let done = 0;
    let lastReportedDone = 0;
    let lastReportedAt = performance.now();
    const reportProgress = () => {
      const now = performance.now();
      if (!shouldReportDuelProgress(done, seeds.length, lastReportedDone, now - lastReportedAt)) return;
      console.error(`progress ${done}/${seeds.length} battles`);
      lastReportedDone = done;
      lastReportedAt = now;
    };
    reportProgress();
    const results = await Promise.all(
      seeds.map(async (seed, i) => {
        const result = await sims.play({ seed, west, east, duration, funding, traceS, ...(record ? { record } : {}) }, sources[i]!);
        done++;
        reportProgress();
        if (recordTo && result.samples) {
          const round = (rows: number[][]) => rows.map((row) => row.map((v) => Math.round(v * 1e4) / 1e4));
          const samples = { commander: round(result.samples.commander), units: Object.fromEntries(Object.entries(result.samples.units).map(([kind, rows]) => [kind, round(rows)])) };
          await appendFile(recordTo, JSON.stringify({ seed, army, east: named.east, outcome: result.outcome, ...samples }) + "\n");
          delete result.samples;
        }
        return result;
      }),
    );
    // #930: West's support kinds as the standoff judges them, each battle's and a battle's mean
    const { meanTally, STANDOFF_KINDS, tallyText } = await import("@/lib/lite/armata/standoff");
    const standoffOf = (tally: DuelResult["tally"], bought?: Record<string, number>) =>
      [...STANDOFF_KINDS]
        .filter((kind) => (bought?.[kind] ?? 0) > 0 || Object.values(tally?.[kind] ?? {}).some((value) => value > 0))
        .map((kind) => `${kind}${bought ? ` (${bought[kind] ?? 0} bought)` : ""} ${tally?.[kind] ? tallyText(tally[kind]) : "-"}`)
        .join("; ");
    let won = 0;
    for (const r of results) {
      if (r.outcome === "won") won += 1;
      console.log(
        `${r.seed}: West ${r.outcome} ${r.score.west}–${r.score.east}${r.decided ? "" : ` (cut at ${Math.round(r.time)} s)`}, zones ${r.zones.west}–${r.zones.east}, units ${r.alive.west}/${r.start.west} vs ${r.alive.east}/${r.start.east}, ${(r.ms / 1000).toFixed(0)} s`,
      );
      console.log(`    West bought ${counts(r.bought.west)}; East ${counts(r.bought.east)}; refused ${r.refused.west} / ${r.refused.east}`);
      const standoff = standoffOf(r.tally, r.bought.west);
      if (standoff) console.log(`    West's standoff: ${standoff}`);
      for (const line of r.trace) console.log(`    ${line}`);
      if (named.losses !== undefined) for (const side of ["west", "east"] as const) if (Object.keys(r.losses[side]).length) console.log(`    ${side === "west" ? "West" : "East"} lost ${lossesOf(r.losses[side])}`);
    }
    console.log(`West won ${won} of ${results.length}; East ${results.filter((r) => r.outcome === "lost").length} (${((Date.now() - started) / 1000).toFixed(0)} s on ${sims.size} threads, ${duration} s battles${duel ? ", a duel" : `, Armata's AI ${difficulty}`})`);
    const mean = standoffOf(meanTally(results.map((r) => r.tally ?? undefined)) as DuelResult["tally"]);
    if (mean) console.log(`West's standoff, a battle's mean: ${mean}`);
  } finally {
    await sims.close();
  }
}

// ---------------------------------------------------------------- a game thread: one battle at a time

async function workerMain(files: { glue: string; wasm: string; client?: string }) {
  // #945: armata.game's decoder as fetched beside its engine (`engineFiles`), else vendor's
  const clientDir = files.client ?? join(ROOT, "vendor/armata-client");
  const vendor = (file: string) => import(pathToFileURL(join(clientDir, file)).href);
  const frames = await vendor("frame_reader.js");
  const views = await vendor("observation.ts");
  const { decoderFactory } = await import("@/lib/armata/view-decoder");
  const { loadEngine } = await import("@/lib/armata/lab/engine");
  const { WasmBackend } = await import("@/lib/armata/sim/wasm");
  const { playArmataMatch } = await import("@/lib/lite/armata/match");
  const { coverOf } = await import("@/lib/lite/armata/cover");
  const { fundedSource } = await import("@/lib/lite/armata/funding");
  const { doctrineWith, DoctrineScript, pricesOf, SCRIPTS, scriptOf } = await import("@/lib/lite/armata/script");
  const { RuleExpert } = await import("@/lib/lite/armata/rules");
  const { EXPERTS } = await import("@/lib/lite/armata/experts");
  const { kindOfKey } = await import("@/lib/lite/armata/kinds");
  const { DEFAULT_REWARDS } = await import("@/lib/lite/defaults");

  const wasmBytes = await readFile(files.wasm);
  const fileFetch = (async () => new Response(wasmBytes)) as unknown as typeof fetch;
  const engine = await loadEngine({ glue: pathToFileURL(files.glue).href, wasm: files.wasm }, fileFetch);
  const decoderBytes = await readFile(join(clientDir, "frame_reader_bg.wasm"));
  const { memory } = (frames as unknown as { initSync: (input: { module: WebAssembly.Module }) => { memory: WebAssembly.Memory } }).initSync({
    module: new WebAssembly.Module(decoderBytes),
  });
  const decoders = decoderFactory(frames as never, views as never, memory);

  parentPort!.postMessage({ type: "ready" });
  parentPort!.on("message", async ({ id, job, map }: { id: number; job: DuelJob; map: MapSource }) => {
    const started = performance.now();
    try {
      const source = fundedSource({ funding: job.funding }, map);
      const backend = new WasmBackend(engine, decoders, async () => source);
      const settings = { map: { seed: job.seed } };
      const blueInfo = await backend.prepare(settings, { side: "blue" });
      // #945: a side's deterministic experts (each battle its own: an expert remembers its units)
      const expertsOf = (side: SideSpec) => {
        if (side.kind === "ai") return {};
        const ruleSets = side.kind === "save" ? ((side.ruleSets ?? []) as RuleSet[]) : [];
        const experts = [...ruleSets.map((set) => new RuleExpert(set)), ...(side.experts ?? []).map((name) => EXPERTS[name as keyof typeof EXPERTS]())];
        return experts.length ? { experts } : {};
      };
      const seatOf = (side: SideSpec, info: { context: typeof blueInfo.context; player: string }) => ({ ...seatBase(side, info), ...expertsOf(side) });
      const seatBase = (side: SideSpec, info: { context: typeof blueInfo.context; player: string }) =>
        side.kind === "save"
          ? {
              context: info.context,
              player: info.player,
              brains: side.brains.map((params) => Float32Array.from(params)),
              hidden: side.hidden,
              links: side.links,
              filterRequests: side.filterRequests,
              splitZones: side.split,
              // #945: some kinds by a script's rules
              ...(side.units
                ? {
                    scriptedUnits: {
                      script: new DoctrineScript(`${side.units.name}*`, doctrineWith(SCRIPTS[side.units.name as keyof typeof SCRIPTS].doctrine, (side.units.patch ?? {}) as never), pricesOf(info.context)),
                      kinds: side.units.kinds as never,
                    },
                  }
                : {}),
            }
          : {
              context: info.context,
              player: info.player,
              brains: [],
              splitZones: false,
              script:
                side.kind === "script" && side.patch
                  ? new DoctrineScript(`${side.name}*`, doctrineWith(SCRIPTS[side.name as keyof typeof SCRIPTS].doctrine, side.patch as never), pricesOf(info.context))
                  : scriptOf((side as { name: string }).name as keyof typeof SCRIPTS, info.context),
            };
      const blue = seatOf(job.west, blueInfo);
      // #945: West's script recorded (`--record`): every commander decision, a unit's in `job.record`, by a random of
      // the battle's own (the script plays as ever)
      let samples: DuelSamples | undefined;
      if (job.record && blue.script) {
        const inner = blue.script;
        const sampled = { commander: [] as number[][], units: {} as Record<string, number[][]> };
        let state = [...job.seed].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
        const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
        const rate = job.record;
        blue.script = {
          name: inner.name,
          commander(input, out) {
            inner.commander(input, out);
            sampled.commander.push([...input, ...out]);
          },
          unit(kind, input, out) {
            inner.unit(kind, input, out);
            if (random() < rate) (sampled.units[kind] ??= []).push([...input, ...out]);
          },
        };
        samples = sampled;
      }
      let red = null;
      if (job.east.kind !== "ai") {
        const redInfo = await backend.prepare(settings, { side: blueInfo.context.enemySide });
        red = seatOf(job.east, redInfo);
      }
      const game = await backend.open(blueInfo);
      try {
        const save = job.west.kind === "save" ? job.west : job.east.kind === "save" ? job.east : null;
        let eastBought: Record<string, number> | null = null;
        let eastRefused = 0;
        const losses = { west: {} as Record<string, Record<string, number>>, east: {} as Record<string, Record<string, number>> };
        const present = new Map<number, { side: string; kind: string }>();
        const aimed = new Map<number, { kind: string; timeS: number }>();
        const trace: string[] = [];
        let nextTraceS = job.traceS;
        const result = await playArmataMatch({
          game: game as never,
          blue,
          red,
          hidden: save?.hidden ?? 16,
          rewards: (save?.rewards as never) ?? DEFAULT_REWARDS,
          duration: job.duration,
          cover: coverOf(source.scenario),
          onLook: (look) => {
            if (job.traceS > 0 && look.fightingS >= nextTraceS) {
              nextTraceS += job.traceS;
              const me = blueInfo.context.me.side;
              const army = (mine: boolean) => {
                const by: Record<string, number> = {};
                for (const unit of look.frame.units) if ((unit.side === me) === mine) by[kindOfKey(blueInfo.context.units, unit.kind)] = (by[kindOfKey(blueInfo.context.units, unit.kind)] ?? 0) + 1;
                return Object.entries(by).map(([kind, n]) => `${n}${kind.slice(0, 3)}`).join(" ");
              };
              const zones = Object.keys(look.frame.holders).sort().map((id) => (look.frame.holders[id] === null ? "·" : look.frame.holders[id] === me ? "W" : "E")).join("");
              const score = `${Math.round(look.frame.scores[me] ?? 0)}–${Math.round(Object.entries(look.frame.scores).find(([side]) => side !== me)?.[1] ?? 0)}`;
              trace.push(`${String(Math.round(look.fightingS)).padStart(4)} s ${zones} ${score.padEnd(9)} W: ${army(true)} | E: ${army(false)}`);
            }
            // the units gone since the last look, each put down to the last kind that aimed at it within 10 s
            // (the match report's kills come only when Armata ends the match: a battle cut has none)
            const here = new Set<number>();
            for (const unit of look.frame.units) {
              here.add(unit.id);
              if (!present.has(unit.id)) present.set(unit.id, { side: unit.side, kind: kindOfKey(blueInfo.context.units, unit.kind) });
              for (const target of unit.targets ?? []) if (target.kind === "unit") aimed.set(target.id, { kind: kindOfKey(blueInfo.context.units, unit.kind), timeS: look.timeS });
            }
            for (const [id, unit] of present) {
              if (here.has(id)) continue;
              present.delete(id);
              const aim = aimed.get(id);
              const killer = aim && look.timeS - aim.timeS <= 10 ? aim.kind : "none (resold?)";
              const by = (losses[unit.side === blueInfo.context.me.side ? "west" : "east"][unit.kind] ??= {});
              by[killer] = (by[killer] ?? 0) + 1;
            }
            if (look.seats.red) {
              eastBought = { ...look.seats.red.bought };
              eastRefused = look.seats.red.refused;
            }
          },
        });
        parentPort!.postMessage({
          type: "result",
          id,
          result: {
            seed: job.seed,
            outcome: result.outcome,
            decided: result.decided,
            score: { west: result.score.blue, east: result.score.red },
            zones: { west: result.zones.blue, east: result.zones.red },
            alive: { west: result.alive.blue, east: result.alive.red },
            start: { west: result.start.blue, east: result.start.red },
            time: result.time,
            bought: { west: result.bought, east: eastBought },
            refused: { west: result.refused, east: eastRefused },
            losses,
            trace,
            ms: Math.round(performance.now() - started),
            ...(samples ? { samples } : {}),
            tally: result.tally ?? null,
          } satisfies DuelResult,
        });
      } finally {
        game.free();
      }
    } catch (error) {
      parentPort!.postMessage({ type: "error", id, error: error instanceof Error ? (error.stack ?? error.message) : String(error) });
    }
  });
}

if (isMainThread) {
  if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    cli().catch((error) => {
      console.error(error);
      process.exit(1);
    });
  }
} else {
  workerMain(workerData as { glue: string; wasm: string; client?: string }).catch((error) => {
    parentPort!.postMessage({ type: "error", id: -1, error: String(error?.stack ?? error) });
  });
}
