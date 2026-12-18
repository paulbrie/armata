/**
 * #930, Training (/training) run on this machine rather than in a tab: the tab's own lead (`src/lib/lite/lead.ts`: the
 * evolution, the focus, the evaluation, the best networks kept) with Armata's engine in Node worker threads in place
 * of the page's battle workers, on the maps the server makes for the tab (`getLabMap`). The save goes to `--out` after
 * every generation (and at once on a better evaluation), in the file Training's Import reads.
 *
 *   npm run lite:train -- --from save.json --out run.json [--set '{"config":{"train":["artillery"]}}']
 *     [--seed-links context] (once for a pre-links save, with filtered links enabled)
 *     [--pool <uuid>=<save.json>,…] [--generations 100] [--workers 3] [--finalists 5]
 *
 * `--set`: settings and rewards over the save's (as the bridge's `lite set`). `--pool`: the files of the pool's
 * `save:<uuid>` entries (the tab loads them from the server; here they're files). Each game thread holds ~300–600 MB:
 * on a shared server, run it in a memory-capped scope (`systemd-run --user --scope -p MemoryMax=5G`) with few workers.
 * SIGINT / SIGTERM: pauses once the generation under way is in, writes the save, and exits. A game thread that dies
 * stops the run at once (the generation under way lost), writes the save and exits 1 (#946).
 */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { isMainThread, MessageChannel, Worker, workerData, type MessagePort } from "node:worker_threads";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import type { FromArmataWorker, ToArmataWorker } from "@/lib/lite/armata/protocol";
import { expertsFrom } from "@/lib/lite/armata/experts";
import type { FromLead, PortLike } from "@/lib/lite/protocol";
import type { GenerationStats, PoolSave, SavedBest, SavedSlot } from "@/lib/lite/trainer";
import type { LiteSave } from "@/schemas/entities/lite";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");

// ---------------------------------------------------------------- the main thread: the lead

const THREAD_MB = 700;
const SPARE_MB = 4000;

function options(argv: string[]) {
  const named: Record<string, string> = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!;
    if (arg.startsWith("--")) named[arg.slice(2)] = argv[++index] ?? "";
  }
  return named;
}

/** Threads that fit in the memory free now (less a spare), at most `wanted`. */
async function threadsThatFit(wanted: number): Promise<number> {
  const available = (await readFile("/proc/meminfo", "utf8").catch(() => "")).match(/MemAvailable:\s+(\d+) kB/);
  if (!available) return wanted;
  const fits = Math.floor((Number(available[1]) / 1024 - SPARE_MB) / THREAD_MB);
  if (fits < 1) throw new Error(`not enough free memory for a game thread (${Math.round(Number(available[1]) / 1024)} MB available)`);
  return Math.min(wanted, fits);
}

async function cli() {
  const named = options(process.argv.slice(2));
  if (!named.from || !named.out) {
    console.log(
      "npm run lite:train -- --from <save.json> --out <run.json> [--set '{\"config\":{…},\"rewards\":{…}}'] [--pool <uuid>=<save.json>,…] [--generations N] [--workers 3] [--finalists N]",
    );
    return;
  }
  const limit = named.finalists === undefined ? undefined : Number(named.finalists);
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) throw new Error("--finalists must be a positive integer");
  const { keepFinalist, readFinalists, writeRun } = await import("./lite-finalists");
  let archive = limit === undefined ? undefined : await readFinalists(named.from);
  if (archive && limit !== undefined) archive.finalists = archive.finalists.slice(0, limit);
  const { LiteSaveSchema, LiteConfigSchema, RewardWeightsSchema, LITE_SAVE_VERSION, LITE_HISTORY } = await import("@/schemas/entities/lite");
  const { createLead } = await import("@/lib/lite/lead");
  const { STANDOFF_KINDS, tallyText } = await import("@/lib/lite/armata/standoff");
  const { ARMATA_LAYOUT, seedLinks } = await import("@/lib/lite/armata/trainer");
  const { getLabMap, keepSimulationCurrent, pinSimulation } = await import("@/services/server/labMapsService");
  // #945: armata.game's current simulation, as its engine (fetched below) is; then this run keeps it (its engine is
  // loaded once: a build changed under it would make maps the engine refuses)
  await keepSimulationCurrent(true);
  await pinSimulation();
  const { threadPort } = await import("@/lib/lite/armata/thread-port");
  const { engineFiles } = await import("./tnn-node-sim");

  const read = async (path: string) => LiteSaveSchema.parse(JSON.parse(await readFile(path, "utf8")));
  const save = await read(named.from);
  const set = (named.set ? JSON.parse(named.set) : {}) as { config?: Record<string, unknown>; rewards?: Record<string, unknown> };
  const config = LiteConfigSchema.parse({ ...save.config, ...set.config, sim: "armata" });
  if (named["seed-links"] !== undefined) {
    if (named["seed-links"] !== "context" || config.links === "off" || !config.filterRequests || config.hidden !== save.config.hidden)
      throw new Error("--seed-links context needs filtered links and the original hidden size");
    const { createSlots, saveSlots } = await import("@/lib/lite/trainer");
    const { seededRandom } = await import("@/lib/lite/map");
    const slots = createSlots(config, seededRandom(1), save.slots, ARMATA_LAYOUT);
    for (const slot of slots) if (slot.kind === "reserve") seedLinks(slot.params, config.hidden);
    save.slots = saveSlots(slots);
    delete save.best;
  }
  const rewards = RewardWeightsSchema.parse({ ...save.rewards, ...set.rewards });

  // the pool's saves, from files (the tab reads them from the server)
  const poolSaves: (PoolSave & { entry: string })[] = [];
  for (const pair of (named.pool ?? "").split(",").filter(Boolean)) {
    const [id, path] = pair.split("=");
    if (!id || !path) throw new Error(`--pool takes <uuid>=<save.json>, not “${pair}”`);
    const rival = await read(path);
    poolSaves.push({ entry: `save:${id}`, slots: rival.slots, settings: { links: rival.config.links, filterRequests: rival.config.filterRequests } });
  }
  const missing = config.pool.filter((entry) => entry.startsWith("save:") && !poolSaves.some((each) => each.entry === entry));
  if (config.opponent === "pool" && missing.length) throw new Error(`the pool's saves need a file each (--pool <uuid>=<file>): ${missing.join(", ")}`);

  const names = ARMATA_LAYOUT.slotNames(config);
  const generations = named.generations ? Number(named.generations) : null;
  const threads = await threadsThatFit(Number(named.workers ?? 3));
  const out = resolve(named.out);

  let generation = save.generation;
  let slots: SavedSlot[] = save.slots;
  let best: SavedBest | null = save.best ?? null;
  const history: GenerationStats[] = [...save.history];
  let writing = Promise.resolve();
  let writtenArchive: typeof archive;
  /** the save as Export writes it, replaced whole (a crash mid-write leaves the one before) */
  const write = () => {
    const file: LiteSave = { version: LITE_SAVE_VERSION, config, rewards, generation, slots, history: history.slice(-LITE_HISTORY), ...(best ? { best } : {}) };
    const finalists = archive;
    writing = writing.then(async () => {
      await writeRun(out, file, finalists === writtenArchive ? undefined : finalists);
      writtenArchive = finalists;
    });
    return writing;
  };

  // each generation's purchases (the battles' results, read on their way to the lead): does the commander field the kinds that learn?
  const bought: Record<string, number> = {};
  let battlesWith: Record<string, number> = {};
  let battles = 0;
  const tally = (data: FromArmataWorker) => {
    if (data.type !== "played") return;
    for (const result of data.results) {
      battles += 1;
      for (const [kind, count] of Object.entries(result.bought)) {
        if (count <= 0) continue;
        bought[kind] = (bought[kind] ?? 0) + count;
        battlesWith[kind] = (battlesWith[kind] ?? 0) + 1;
      }
    }
  };

  const started = Date.now();
  let finish: (code: number) => void = () => {};
  const finished = new Promise<number>((done) => (finish = done));

  const lead = createLead(
    (message: FromLead) => {
      switch (message.type) {
        case "generation": {
          const stats = message.stats;
          generation = stats.generation;
          history.push(stats);
          const against = stats.against ? Object.entries(stats.against).map(([entry, { wins, maps }]) => `${entry.replace(/^save:(.{8}).*/, "save:$1")} ${wins}/${maps}`) : [];
          const learning = config.train.length ? config.train : ["all"];
          // (a slot's kind is "reserve": its name is the layout's, a kind or the commander)
          const rewardsOf = stats.slots
            .map((slot, index) => ({ name: names[index] ?? slot.kind, reward: slot.reward }))
            .filter(({ name }) => config.train.length === 0 || config.train.includes(name as never))
            .map(({ name, reward }) => `${name} ${reward.toFixed(1)}`);
          const purchases = Object.entries(bought)
            .map(([kind, count]) => `${count} ${kind} (in ${battlesWith[kind]})`)
            .join(", ");
          // #930: the evaluation's support kinds as the standoff judges them (a battle's mean)
          const standoff = Object.entries(stats.conduct ?? {})
            .filter(([kind]) => STANDOFF_KINDS.has(kind as never))
            .map(([kind, tally]) => `${kind} ${tallyText(tally)}`);
          console.log(
            `gen ${stats.generation}: won ${stats.wins}/${stats.maps}${stats.judged !== undefined ? ` (judged at ${stats.judged})` : ""}${against.length ? ` [${against.join(", ")}]` : ""}` +
              `${stats.best ? `, best ${stats.best.wins}/${stats.best.maps} at ${stats.best.generation}` : ""}${stats.reverted !== undefined ? `, back to ${stats.reverted}` : ""}` +
              `, mean reward ${stats.meanReward.toFixed(1)}; learning ${learning.join(", ")}: ${rewardsOf.join(", ") || "-"}` +
              `; ${battles} battles bought ${purchases || "nothing"}; ${(stats.ms / 1000).toFixed(0)} s`,
          );
          if (standoff.length && stats.judged === undefined) console.log(`  evaluation's standoff, a battle's mean: ${standoff.join("; ")}`);
          for (const key of Object.keys(bought)) delete bought[key];
          battlesWith = {};
          battles = 0;
          // once the networks that follow it are in (#946: the save had the generation before's)
          queueMicrotask(() => void write());
          break;
        }
        case "networks":
          slots = message.slots;
          generation = message.generation;
          break;
        case "best":
          best = message.best;
          console.log(`  best now: generation ${best.generation}, ${best.wins}/${best.maps}`);
          void write();
          break;
        case "paused":
          slots = message.slots;
          generation = message.generation;
          console.log(`paused at generation ${generation}${message.finished ? ", as asked" : ""} (${((Date.now() - started) / 60_000).toFixed(1)} min)`);
          void write().then(() => finish(0));
          break;
        case "error":
          console.error(`training stopped: ${message.message}`);
          void write().then(() => finish(1));
          break;
        case "progress":
          break;
      }
    },
    () => Date.now(),
    (map) => getLabMap(String(map.seed), { difficulty: map.difficulty, duel: map.duel, size: map.size, army: map.army }) as Promise<WasmMapSource>,
    limit === undefined ? undefined : (candidate) => {
      const finalists = keepFinalist(archive?.finalists ?? [], candidate, limit);
      if (finalists !== archive?.finalists) archive = { config, rewards, finalists };
    },
  );

  const files = await engineFiles();
  let quitting = false;
  const workers: Worker[] = [];
  const ports: PortLike[] = [];
  for (let index = 0; index < threads; index += 1) {
    const { port1, port2 } = new MessageChannel();
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { files, port: port2 }, transferList: [port2] });
    // #946: a thread that dies fails its battle (and any it's handed after): the lead stops, the save is written, exit 1
    const thread = threadPort(
      (message) => port1.postMessage(message),
      () => port1.close(),
    );
    worker.on("error", (error) => {
      console.error(`a game thread failed: ${error.stack ?? error.message}`);
      thread.died(error.message);
    });
    worker.on("exit", (code) => {
      if (!quitting) thread.died(`it exited (code ${code})`);
    });
    workers.push(worker);
    port1.on("message", (data: FromArmataWorker) => {
      tally(data);
      thread.receive(data);
    });
    ports.push(thread.port);
  }

  let stops = 0;
  const stop = () => {
    stops += 1;
    if (stops > 1) process.exit(130);
    console.log("pausing once the generation under way is in (again: quit now)");
    lead.receive({ type: "pause" });
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  console.log(
    `${named.from}: generation ${save.generation}, hidden ${config.hidden}, population ${config.population}, learning ${config.train.length ? config.train.join(", ") : "all"}; ` +
      `opponent ${config.opponent}${config.opponent === "pool" ? ` (${config.pool.join(", ")})` : ""}; ${threads} game threads; ${generations ?? "until stopped"} generations → ${out}`,
  );
  // who red is first: a new one starts the best over (as the page does)
  lead.receive({ type: "against", against: config.opponent === "sentinel" ? "sentinel" : config.opponent === "pool" ? "pool" : null });
  lead.receive({ type: "init", epoch: 1, config, rewards, slots: save.slots, keep: false, generation: save.generation, seed: Date.now() % 1_000_000_000, best });
  lead.receive({ type: "pool", saves: poolSaves });
  lead.receive({ type: "helpers", ports });
  lead.receive({ type: "run", generations });

  const code = await finished;
  await writing;
  quitting = true;
  await Promise.all(workers.map((worker) => worker.terminate()));
  process.exit(code);
}

// ---------------------------------------------------------------- a game thread: the battles the lead hands it

async function workerMain({ files, port }: { files: { glue: string; wasm: string; client?: string }; port: MessagePort }) {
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
  const { scriptOf } = await import("@/lib/lite/armata/script");

  const wasmBytes = await readFile(files.wasm);
  const fileFetch = (async () => new Response(wasmBytes)) as unknown as typeof fetch;
  const engine = await loadEngine({ glue: pathToFileURL(files.glue).href, wasm: files.wasm }, fileFetch);
  const decoderBytes = await readFile(join(clientDir, "frame_reader_bg.wasm"));
  const { memory } = (frames as unknown as { initSync: (input: { module: WebAssembly.Module }) => { memory: WebAssembly.Memory } }).initSync({
    module: new WebAssembly.Module(decoderBytes),
  });
  const decoders = decoderFactory(frames as never, views as never, memory);

  // the maps the lead sent (it sends each once, and says which to forget), and their cover read once
  const maps = new Map<string, WasmMapSource>();
  const covers = new Map<string, ReturnType<typeof coverOf>>();

  async function play(message: Extract<ToArmataWorker, { type: "play" }>): Promise<FromArmataWorker> {
    for (const key of message.drop ?? []) {
      maps.delete(key);
      covers.delete(key);
    }
    if (message.map) maps.set(message.mapKey, message.map);
    const played = maps.get(message.mapKey);
    if (!played) throw new Error(`The lead did not send the map ${message.mapKey}`);
    const source = fundedSource(message.config, played);
    let cover = covers.get(message.mapKey);
    if (!cover) covers.set(message.mapKey, (cover = coverOf(source.scenario)));
    const results = [];
    for (const job of message.jobs) {
      const backend = new WasmBackend(engine, decoders, async () => source);
      const settings = { map: { seed: String(job.mapSeed) } };
      const blue = await backend.prepare(settings, { side: "blue" });
      const rivals = job.rivals ?? null;
      let red = null;
      if (rivals || job.rivalScript) {
        const seat = await backend.prepare(settings, { side: blue.context.enemySide });
        if (seat.side === blue.side) throw new Error(`The map ${source.key} has no seat for ${blue.context.enemySide}: not a duel's map`);
        red = job.rivalScript
          ? { context: seat.context, player: seat.player, brains: [], splitZones: false, script: scriptOf(job.rivalScript, seat.context) }
          : { context: seat.context, player: seat.player, brains: rivals!, links: job.rivalLinks ?? message.config.links, filterRequests: job.rivalFilterRequests ?? message.config.filterRequests, splitZones: job.rivalSplit };
      }
      const game = await backend.open(blue);
      try {
        results.push(
          await playArmataMatch({
            game: game as never,
            blue: { context: blue.context, player: blue.player, brains: job.brains, links: message.config.links, filterRequests: message.config.filterRequests, drill: message.config.drill, experts: expertsFrom(message.config.experts, message.config.ruleSets) },
            red,
            hidden: message.config.hidden,
            rewards: message.rewards,
            duration: message.config.duration,
            cover,
            splitZones: message.config.zones === "split",
          }),
        );
      } finally {
        game.free();
      }
    }
    return { type: "played", id: message.id, results };
  }

  // one battle at a time, answered on the same port
  let queue = Promise.resolve();
  port.on("message", (message: ToArmataWorker) => {
    if (message.type !== "play") return;
    queue = queue.then(() =>
      play(message).then(
        (answer) => port.postMessage(answer),
        (error: unknown) => port.postMessage({ type: "error", id: message.id, message: error instanceof Error ? (error.stack ?? error.message) : String(error) } satisfies FromArmataWorker),
      ),
    );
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
  workerMain(workerData as { files: { glue: string; wasm: string; client?: string }; port: MessagePort }).catch((error) => {
    console.error(`a game thread couldn't start: ${error?.stack ?? error}`);
    process.exit(1);
  });
}
