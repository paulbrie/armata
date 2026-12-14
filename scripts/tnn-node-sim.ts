/**
 * Tiny nets played on this machine (#416): Armata's engine (the same WebAssembly the /lab tab loads from
 * www.armata.game) in Node worker threads, on the maps the command line makes (the trainer's cache). For
 * experiments by script, without a /lab tab: the games are the tab's, move for move (they are deterministic).
 *
 *   npm run tnn:sim -- exam <networkId>[,<networkId>…] 101,102,103 [--difficulty hard] [--maxS 2400] [--workers 14]
 *
 * The library side (`playOn`, `simPool`) is used by the experiment scripts (scripts/tnn-experiment-*.ts).
 *
 * Plays real games (~300 MB per worker thread): run it on your own machine, not on the shared server.
 */
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { z } from "zod";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const SIM_BIN = join(ROOT, "vendor/armata-sim/armata");
const TNN_DIR = join(ROOT, ".tnn");

/** What plays our side: a kept network, or (experiments) another commander built in the worker by name. */
export type CommanderSpec =
  | { kind: "tnn"; name: string; hidden: number; weights: number[]; version: number; tweak?: Record<string, number> }
  | { kind: "module"; module: string; options: unknown };

export interface SimJob {
  seed: string;
  difficulty: string;
  commander: CommanderSpec;
  maxS: number;
  decideEveryS: number;
}

export interface SimGameResult {
  seed: string;
  result: string | null;
  us: number;
  them: number;
  finished: boolean;
  battleS: number;
  ms: number;
  /** objectives held at the end */
  held: { us: number; them: number };
  extra?: unknown;
}

interface MapSource {
  key: string;
  side: string;
  player: string;
  scenario: string;
  replay: string;
  tick: number;
  briefing: unknown;
}

// ---------------------------------------------------------------- the main thread: maps, engine files, pool

const maps = new Map<string, Promise<MapSource>>();

/** A map as the engine resumes it, made by the command line once per seed (cached in .tnn/maps/build-…). */
export function mapSource(seed: string, difficulty: string): Promise<MapSource> {
  const key = `${seed}-${difficulty}`;
  let map = maps.get(key);
  if (!map) {
    map = (async () => {
      const { ArmataSim, CliBackend, mapsDirFor } = await import("@/lib/armata/sim/cli");
      const cli = new CliBackend(ArmataSim.fromBinary(SIM_BIN), { mapsDir: mapsDirFor(TNN_DIR, SIM_BIN), workDir: join(TNN_DIR, "lab") });
      const prepared = await cli.prepare({ map: { seed }, difficulty: difficulty as never }, { side: "blue" });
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
      };
    })();
    maps.set(key, map);
  }
  return map;
}

/** The live site's engine, downloaded once into a fresh folder of its own (its glue imports nothing else). */
/** the decoder's files, as `npm run armata:fetch` takes them (`scripts/armata-fetch.mjs`) */
const CLIENT_FILES = ["frame_reader.js", "frame_reader_bg.wasm", "frame_reader.d.ts", "observation.ts", "observationTables.ts"];

/**
 * Armata's engine, fetched from armata.game as its page loads it, and (#945) its decoder fetched beside it: armata.game
 * changes how its battles are published now and then (2026-12-13, twice in an evening), and a decoder older than the
 * engine refuses them ("the publication layout is not this writer's"), so the decoder comes from where the engine
 * does. `client` is that folder (absent: the download failed: vendor's copy, `npm run armata:fetch`).
 */
export async function engineFiles(): Promise<{ glue: string; wasm: string; client?: string }> {
  const { findEngine } = await import("@/lib/armata/lab/engine");
  const files = await findEngine();
  const dir = await mkdtemp(join(tmpdir(), "armata-engine-"));
  const get = async (url: string) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  };
  // the glue and the chunks it imports (`./chunk-….js`), under their own names, as ES modules
  await writeFile(join(dir, "package.json"), JSON.stringify({ type: "module" }));
  const saved = new Set<string>();
  const save = async (url: string): Promise<string> => {
    const name = new URL(url).pathname.split("/").at(-1)!;
    const path = join(dir, name);
    if (saved.has(name)) return path;
    saved.add(name);
    const text = (await get(url)).toString("utf8");
    await writeFile(path, text);
    for (const match of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.\/[\w.-]+\.js)["']/g)) await save(new URL(match[1]!, url).href);
    return path;
  };
  const glue = await save(files.glue);
  const wasm = join(dir, "game.wasm");
  await writeFile(wasm, await get(files.wasm));
  const client = join(dir, "client");
  try {
    await mkdir(client, { recursive: true });
    const site = (process.env.ARMATA_SITE_URL || "https://www.armata.game").replace(/\/+$/, "");
    for (const name of CLIENT_FILES) await writeFile(join(client, name), await get(`${site}/developer/docs/files/${name}`));
    return { glue, wasm, client };
  } catch (error) {
    console.error(`Armata's decoder couldn't be fetched (${error instanceof Error ? error.message : String(error)}): vendor's copy plays`);
    return { glue, wasm };
  }
}

export interface SimPool {
  play(job: SimJob): Promise<SimGameResult>;
  close(): Promise<void>;
  size: number;
}

/** `size` worker threads, each with the engine loaded once; games go to the next free one. */
/** A game thread's memory at its peak (the engine, a map, a battle): ~300 MB measured on short games, ~560 MB on a training's long ones; kept with a margin. */
const THREAD_MB = 600;
/** What this box keeps for everything else (other projects' servers share it: #416 once pushed one out of memory). */
const SPARE_MB = 4000;

/** `size` worker threads, each with the engine loaded once; games go to the next free one. Fewer if memory is short. */
export async function simPool(size = 8): Promise<SimPool> {
  const available = (await readFile("/proc/meminfo", "utf8").catch(() => "")).match(/MemAvailable:\s+(\d+) kB/);
  if (available) {
    const fits = Math.floor((Number(available[1]) / 1024 - SPARE_MB) / THREAD_MB);
    if (fits < 1) throw new Error(`not enough free memory for a game thread (${Math.round(Number(available[1]) / 1024)} MB available)`);
    if (fits < size) {
      console.error(`(memory: ${fits} game threads, not ${size})`);
      size = fits;
    }
  }
  size = Math.min(size, Math.max(1, availableParallelism() - 2));
  const files = await engineFiles();
  const workers = Array.from({ length: size }, () => new Worker(fileURLToPath(import.meta.url), { workerData: files }));
  const idle: Worker[] = [];
  const waiting: (() => void)[] = [];
  const ready = workers.map(
    (worker) =>
      new Promise<void>((done, fail) => {
        worker.once("message", (message: { type: string; error?: string }) =>
          message.type === "ready" ? done() : fail(new Error(message.error ?? "the worker failed")),
        );
        worker.once("error", fail);
      }),
  );
  await Promise.all(ready);
  idle.push(...workers);
  let next = 0;
  return {
    size,
    async play(job) {
      while (!idle.length) await new Promise<void>((wake) => waiting.push(wake));
      const worker = idle.pop()!;
      const id = next++;
      try {
        const map = await mapSource(job.seed, job.difficulty);
        return await new Promise<SimGameResult>((done, fail) => {
          const onMessage = (message: { type: string; id: number; result?: SimGameResult; error?: string }) => {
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
    async close() {
      await Promise.all(workers.map((worker) => worker.terminate()));
    },
  };
}

/** Kept networks' weights, from the app's database. */
export async function loadNetworks(ids: string[]): Promise<(CommanderSpec & { kind: "tnn"; id: string })[]> {
  const { env } = await import("@/lib/env");
  const { Client } = await import("pg");
  const client = new Client({ connectionString: env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query<{ id: string; name: string; hidden: number; input_version: number; weights: number[] }>(
      "select id, name, hidden, input_version, weights from tnn_networks where id = any($1::uuid[])",
      [ids.filter((id) => !id.startsWith("training:"))],
    );
    // "training:<id>:best" / "training:<id>:now": a training's best generation so far / its current weights
    const trainings = ids.filter((id) => id.startsWith("training:")).map((id) => id.split(":")[1]!);
    const { rows: states } = trainings.length
      ? await client.query<{ id: string; name: string; config: { hidden: number }; state: { w: number[]; gen: number; best: { w: number[]; gen: number } | null } }>(
          "select id, name, config, state from tnn_trainings where id = any($1::uuid[])",
          [trainings],
        )
      : { rows: [] };
    const { INPUT_VERSION } = await import("@/lib/armata/tnn/features");
    return ids.map((id) => {
      if (id.startsWith("training:")) {
        const [, trainingId, which = "best"] = id.split(":");
        const training = states.find((candidate) => candidate.id === trainingId);
        if (!training?.state) throw new Error(`no training state ${trainingId}`);
        const pick = which === "now" || !training.state.best ? { w: training.state.w, gen: training.state.gen } : training.state.best;
        return { kind: "tnn" as const, id, name: `${training.name}.${pick.gen}`, hidden: training.config.hidden, weights: pick.w, version: INPUT_VERSION };
      }
      const row = rows.find((candidate) => candidate.id === id);
      if (!row) throw new Error(`no network ${id}`);
      return { kind: "tnn", id, name: row.name, hidden: row.hidden, weights: row.weights, version: row.input_version };
    });
  } finally {
    await client.end();
  }
}

/** Plays these maps with the pool, all at once (the pool queues them). */
export function playOn(pool: SimPool, seeds: string[], base: Omit<SimJob, "seed">): Promise<SimGameResult[]> {
  return Promise.all(seeds.map((seed) => pool.play({ ...base, seed })));
}

export const tally = (games: SimGameResult[]) => ({
  won: games.filter((game) => game.result === "won").length,
  lost: games.filter((game) => game.result === "lost").length,
  open: games.filter((game) => game.result !== "won" && game.result !== "lost").length,
  lead: games.reduce((sum, game) => sum + game.us - game.them, 0) / Math.max(1, games.length),
});

export const line = (game: SimGameResult) =>
  `${game.seed}:${game.result === "won" ? "w" : game.result === "lost" ? "L" : "-"} ${game.us}-${game.them} @${game.battleS}s`;

// ---------------------------------------------------------------- a worker thread: one game at a time

async function workerMain(files: { glue: string; wasm: string; client?: string }) {
  // by path (not a literal): the vendor files are fetched, not ours, and kept out of the typecheck
  const clientDir = files.client ?? join(ROOT, "vendor/armata-client");
  const vendor = (file: string) => import(pathToFileURL(join(clientDir, file)).href);
  const frames = await vendor("frame_reader.js");
  const views = await vendor("observation.ts");
  const { decoderFactory } = await import("@/lib/armata/view-decoder");
  const { loadEngine } = await import("@/lib/armata/lab/engine");
  const { WasmBackend } = await import("@/lib/armata/sim/wasm");
  const { playEpisode } = await import("@/lib/armata/sim/episode");
  const { TnnCommander, tweakWeights } = await import("@/lib/armata/tnn/commander");

  const wasmBytes = await readFile(files.wasm);
  const fileFetch = (async () => new Response(wasmBytes)) as unknown as typeof fetch;
  const engine = await loadEngine({ glue: pathToFileURL(files.glue).href, wasm: files.wasm }, fileFetch);
  const decoderBytes = await readFile(join(clientDir, "frame_reader_bg.wasm"));
  const { memory } = (frames as unknown as { initSync: (input: { module: WebAssembly.Module }) => { memory: WebAssembly.Memory } }).initSync({
    module: new WebAssembly.Module(decoderBytes),
  });
  const decoders = decoderFactory(frames as never, views as never, memory);
  const sources = new Map<string, MapSource>();
  const backend = new WasmBackend(engine, decoders, async (settings) => {
    const source = sources.get(String(settings.map?.seed));
    if (!source) throw new Error(`no map ${settings.map?.seed}`);
    return source;
  });

  const commanderFor = async (spec: CommanderSpec) => {
    if (spec.kind === "tnn") {
      const weights = spec.tweak ? tweakWeights({ hidden: spec.hidden, weights: spec.weights, inputVersion: spec.version }, spec.tweak).weights : spec.weights;
      return new TnnCommander({ name: spec.name, hidden: spec.hidden, weights, inputVersion: spec.version });
    }
    const made = (await import(pathToFileURL(resolve(ROOT, spec.module)).href)) as { makeCommander: (options: unknown) => import("@/lib/armata/commanders/types").Commander };
    return made.makeCommander(spec.options);
  };

  parentPort!.postMessage({ type: "ready" });
  parentPort!.on("message", async ({ id, job, map }: { id: number; job: SimJob; map: MapSource }) => {
    try {
      sources.set(job.seed, map);
      const info = await backend.prepare({ map: { seed: job.seed }, difficulty: job.difficulty as never });
      const game = await backend.open(info);
      try {
        const commander = await commanderFor(job.commander);
        const result = await playEpisode({ game, map: info, commander, decideEveryS: job.decideEveryS, maxS: job.maxS });
        const extra = (commander as { report?: () => unknown }).report?.();
        parentPort!.postMessage({
          type: "result",
          id,
          result: {
            seed: job.seed,
            result: result.result ?? null,
            us: Math.round(result.scores.us),
            them: Math.round(result.scores.them),
            finished: result.finished,
            battleS: Math.round(result.timeS),
            ms: result.ms,
            held: result.held,
            extra,
          },
        });
      } finally {
        game.free();
      }
    } catch (error) {
      parentPort!.postMessage({ type: "error", id, error: error instanceof Error ? (error.stack ?? error.message) : String(error) });
    }
  });
}

// ---------------------------------------------------------------- the command line

function options(argv: string[]) {
  const named: Record<string, string> = {};
  const rest: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!;
    if (arg.startsWith("--")) named[arg.slice(2)] = argv[++index] ?? "";
    else rest.push(arg);
  }
  return { named, rest };
}

async function cli() {
  const { named, rest } = options(process.argv.slice(2));
  if (rest[0] !== "exam") {
    console.log("npm run tnn:sim -- exam <networkId>[,…] <seed,seed,…> [--difficulty hard] [--maxS 2400] [--workers n]");
    return;
  }
  const nets = await loadNetworks(rest[1]!.split(","));
  const seeds = rest[2]!.split(",");
  const pool = await simPool(named.workers ? Number(named.workers) : undefined);
  const started = Date.now();
  try {
    for (const net of nets) {
      // --version 4: the same weights read as another version (what-ifs)
      if (named.version) net.version = Number(named.version);
      const games = await playOn(pool, seeds, {
        difficulty: named.difficulty ?? "hard",
        commander: named.tweak ? { ...net, tweak: Object.fromEntries(named.tweak.split(",").map((pair) => [pair.split("=")[0]!, Number(pair.split("=")[1])])) } : net,
        maxS: Number(named.maxS ?? 2400),
        decideEveryS: Number(named.decideEveryS ?? 20),
      });
      const score = tally(games);
      console.log(`${net.name}: ${score.won} won, ${score.lost} lost, ${score.open} open of ${games.length}, lead ${score.lead.toFixed(1)}`);
      console.log("  " + games.map(line).join("  "));
    }
  } finally {
    await pool.close();
  }
  console.log(`(${((Date.now() - started) / 1000).toFixed(0)} s on ${pool.size} threads)`);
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
