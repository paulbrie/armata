/**
 * #772, /training's Armata battles played on this machine, side against side: a save of Training's networks, the
 * scripted East (`src/lib/lite/armata/script.ts`), or Armata's built-in AI (East only), on the maps the command line
 * makes, in Node worker threads with Armata's engine (as `tnn-node-sim.ts`). The battles are the tab's, move for move.
 *
 *   npm run lite:duel -- --west save:<name|id> --east script [--maps 101,102,103] [--duration 1800] [--workers 3]
 *   npm run lite:duel -- --west file:<save.json> --east ai --difficulty hard
 *   npm run lite:duel -- --west script --east ai --difficulty hard
 *
 * A side: `script` (the Sentinel), `save:<name or id>` (a save kept on the server, `lite_networks`), `file:<path>`
 * (a save exported from the page), `ai` (East: Armata's built-in AI at `--difficulty`). Both sides ours: a duel's map
 * (no built-in AI, no income bonus). Each game thread holds ~300–600 MB: keep `--workers` small on a shared server.
 */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const SIM_BIN = join(ROOT, "vendor/armata-sim/armata");
const TNN_DIR = join(ROOT, ".tnn");

/** A side as the threads get it: a save's networks (its settings with them), or the script. */
type SideSpec = { kind: "script"; name: "sentinel" } | { kind: "save"; name: string; hidden: number; brains: number[][]; duration: number; split: boolean; rewards: unknown } | { kind: "ai" };

interface DuelJob {
  seed: string;
  west: SideSpec;
  east: SideSpec;
  duration: number;
  funding: "armata" | "equal";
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
  ms: number;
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

function mapSource(seed: string, duel: boolean, difficulty: string): Promise<MapSource> {
  const key = `${seed}-${duel ? "duel" : difficulty}`;
  let map = maps.get(key);
  if (!map) {
    map = (async () => {
      const { ArmataSim, CliBackend, mapsDirFor } = await import("@/lib/armata/sim/cli");
      const { z } = await import("zod");
      const cli = new CliBackend(ArmataSim.fromBinary(SIM_BIN), { mapsDir: mapsDirFor(TNN_DIR, SIM_BIN), workDir: join(TNN_DIR, "lab") });
      const prepared = await cli.prepare({ map: { seed }, ...(duel ? {} : { difficulty: difficulty as never }) }, { side: "blue", duel });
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
    maps.set(key, map);
  }
  return map;
}

/** A side from the command line: `script`, `ai`, `save:<name|id>`, `file:<path>`. */
async function sideOf(spec: string): Promise<SideSpec> {
  if (spec === "script" || spec === "sentinel") return { kind: "script", name: "sentinel" };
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
  const { createSlots } = await import("@/lib/lite/trainer");
  const { ARMATA_LAYOUT } = await import("@/lib/lite/armata/trainer");
  const { seededRandom } = await import("@/lib/lite/map");
  // slots the save lacks get fresh networks (as a live agent's: `live.ts`)
  const brains = createSlots(save.config, seededRandom(1), save.slots, ARMATA_LAYOUT).map((slot) => Array.from(slot.params));
  console.error(`${spec}: ${name}, hidden ${save.config.hidden}, trained ${save.config.duration} s battles, zones ${save.config.zones}`);
  return { kind: "save", name, hidden: save.config.hidden, brains, duration: save.config.duration, split: save.config.zones === "split", rewards: save.rewards };
}

const THREAD_MB = 700;
const SPARE_MB = 4000;

async function pool(size: number) {
  const available = (await readFile("/proc/meminfo", "utf8").catch(() => "")).match(/MemAvailable:\s+(\d+) kB/);
  if (available) {
    const fits = Math.floor((Number(available[1]) / 1024 - SPARE_MB) / THREAD_MB);
    if (fits < 1) throw new Error(`not enough free memory for a game thread (${Math.round(Number(available[1]) / 1024)} MB available)`);
    size = Math.min(size, fits);
  }
  const { engineFiles } = await import("./tnn-node-sim");
  const files = await engineFiles();
  const workers = Array.from({ length: size }, () => new Worker(fileURLToPath(import.meta.url), { workerData: files }));
  await Promise.all(
    workers.map(
      (worker) =>
        new Promise<void>((done, fail) => {
          worker.once("message", (message: { type: string; error?: string }) => (message.type === "ready" ? done() : fail(new Error(message.error ?? "the worker failed"))));
          worker.once("error", fail);
        }),
    ),
  );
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
          const onMessage = (message: { type: string; id: number; result?: DuelResult; error?: string }) => {
            if (message.id !== id) return;
            worker.off("message", onMessage);
            if (message.type === "result") done(message.result!);
            else fail(new Error(message.error));
          };
          worker.on("message", onMessage);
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

function options(argv: string[]) {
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

async function cli() {
  const named = options(process.argv.slice(2));
  if (!named.west || !named.east) {
    console.log("npm run lite:duel -- --west <script|save:<name|id>|file:<path>> --east <script|ai|save:…|file:…> [--maps 101,102,103] [--duration s] [--difficulty hard] [--funding armata|equal] [--workers 3]");
    return;
  }
  const west = await sideOf(named.west);
  const east = await sideOf(named.east);
  if (west.kind === "ai") throw new Error("Armata's AI plays East only");
  const seeds = (named.maps ?? "101,102,103").split(",");
  const duel = east.kind !== "ai";
  const difficulty = named.difficulty ?? "hard";
  // the battle's length: as asked, else as the save trained, else Armata's own 1800 s
  const duration = Number(named.duration ?? (west.kind === "save" ? west.duration : east.kind === "save" ? east.duration : 1800));
  const funding = named.funding === "equal" ? "equal" : "armata";
  const sims = await pool(Number(named.workers ?? 3));
  const started = Date.now();
  try {
    const sources = await Promise.all(seeds.map((seed) => mapSource(seed, duel, difficulty)));
    const results = await Promise.all(seeds.map((seed, i) => sims.play({ seed, west, east, duration, funding }, sources[i]!)));
    let won = 0;
    for (const r of results) {
      if (r.outcome === "won") won += 1;
      console.log(
        `${r.seed}: West ${r.outcome} ${r.score.west}–${r.score.east}${r.decided ? "" : ` (cut at ${Math.round(r.time)} s)`}, zones ${r.zones.west}–${r.zones.east}, units ${r.alive.west}/${r.start.west} vs ${r.alive.east}/${r.start.east}, ${(r.ms / 1000).toFixed(0)} s`,
      );
      console.log(`    West bought ${counts(r.bought.west)}; East ${counts(r.bought.east)}; refused ${r.refused.west} / ${r.refused.east}`);
    }
    console.log(`West won ${won} of ${results.length}; East ${results.filter((r) => r.outcome === "lost").length} (${((Date.now() - started) / 1000).toFixed(0)} s on ${sims.size} threads, ${duration} s battles${duel ? ", a duel" : `, Armata's AI ${difficulty}`})`);
  } finally {
    await sims.close();
  }
}

// ---------------------------------------------------------------- a game thread: one battle at a time

async function workerMain(files: { glue: string; wasm: string }) {
  const vendor = (file: string) => import(pathToFileURL(join(ROOT, "vendor/armata-client", file)).href);
  const frames = await vendor("frame_reader.js");
  const views = await vendor("observation.ts");
  const { decoderFactory } = await import("@/lib/armata/view-decoder");
  const { loadEngine } = await import("@/lib/armata/lab/engine");
  const { WasmBackend } = await import("@/lib/armata/sim/wasm");
  const { playArmataMatch } = await import("@/lib/lite/armata/match");
  const { coverOf } = await import("@/lib/lite/armata/cover");
  const { fundedSource } = await import("@/lib/lite/armata/funding");
  const { scriptOf } = await import("@/lib/lite/armata/script");
  const { DEFAULT_REWARDS } = await import("@/lib/lite/defaults");

  const wasmBytes = await readFile(files.wasm);
  const fileFetch = (async () => new Response(wasmBytes)) as unknown as typeof fetch;
  const engine = await loadEngine({ glue: pathToFileURL(files.glue).href, wasm: files.wasm }, fileFetch);
  const decoderBytes = await readFile(join(ROOT, "vendor/armata-client/frame_reader_bg.wasm"));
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
      const seatOf = (side: SideSpec, info: { context: typeof blueInfo.context; player: string }) =>
        side.kind === "save"
          ? { context: info.context, player: info.player, brains: side.brains.map((params) => Float32Array.from(params)), splitZones: side.split }
          : { context: info.context, player: info.player, brains: [], splitZones: false, script: scriptOf("sentinel", info.context) };
      const blue = seatOf(job.west, blueInfo);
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
        const result = await playArmataMatch({
          game: game as never,
          blue,
          red,
          // the networks' width (a script has none); both saves share it or the second is refitted by its own
          hidden: save?.hidden ?? 16,
          rewards: (save?.rewards as never) ?? DEFAULT_REWARDS,
          duration: job.duration,
          cover: coverOf(source.scenario),
          onLook: (look) => {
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
            ms: Math.round(performance.now() - started),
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
  workerMain(workerData as { glue: string; wasm: string }).catch((error) => {
    parentPort!.postMessage({ type: "error", id: -1, error: String(error?.stack ?? error) });
  });
}
