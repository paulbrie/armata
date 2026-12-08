import { $lite } from "@/store/subjects";
import {
  handleLiteCores,
  handleLiteFailed,
  handleLiteGeneration,
  handleLiteNotice,
  handleLiteReset,
  handleLiteRestored,
  handleLiteRunFor,
  handleLiteSaved,
  handleLiteSelected,
  handleLiteSettings,
  handleLiteTraining,
  handleLiteWatch,
} from "@/store/handlers/lite";
import { tellAgent } from "@/store/actions/lab-bridge";
import { LITE_SAVE_VERSION, LiteConfigSchema, LiteSaveSchema, RewardWeightsSchema, type LiteSave } from "@/schemas/entities/lite";
import { features, forward, INPUTS, OUTPUTS } from "@/lib/lite/brain";
import type { FromBattleWorker, ToBattleWorker } from "@/lib/lite/protocol";
import { DT, type BattleResult, type RewardWeights, type Shot, type World } from "@/lib/lite/sim";
import {
  applyGeneration,
  createMatch,
  createPopulation,
  evaluationJobs,
  planGeneration,
  saveSlots,
  summarizeEvaluation,
  type BattleJob,
  type GenerationStats,
  type LiteConfig,
  type Population,
} from "@/lib/lite/trainer";
import { KINDS, type UnitKind } from "@/lib/lite/units";

/**
 * #469, the /lite page: a toy battle simulator whose blue units each learn their own network, all in this browser.
 * The training runs here (the networks, their noise, the update: little work); each generation's battles are shared
 * between battle workers (`battle.worker.ts`), one per core it's given, which play them and send back their results.
 * The networks are kept in this browser's storage every few generations, and in a file on Export. The battle on
 * screen ("watch") is played here, step by step, by the networks as they were when it began. The lab's bridge drives
 * it too (`liteCommand`, #469): an agent reads, sets, trains and pauses it.
 */

export interface LiteWorker {
  postMessage(message: ToBattleWorker): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<FromBattleWorker>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

type SaveStorage = Pick<Storage, "getItem" | "setItem">;

export interface LiteDeps {
  spawn: () => LiteWorker;
  storage: () => SaveStorage | null;
  /** a seed for fresh networks */
  seed: () => number;
  download: (name: string, text: string) => void;
  /** this computer's cores */
  hardware: () => number;
  now: () => number;
  /** lets the page breathe between two generations */
  yieldToPage: () => Promise<void>;
}

const browserDeps: LiteDeps = {
  spawn: () => new Worker(new URL("../../lib/lite/battle.worker.ts", import.meta.url), { type: "module", name: "armata-lite" }) as unknown as LiteWorker,
  storage: () => {
    try {
      return typeof localStorage === "undefined" ? null : localStorage;
    } catch {
      return null; // storage blocked: the networks last as long as the page
    }
  },
  seed: () => Math.floor(Math.random() * 1_000_000_000),
  download: (name, text) => {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  hardware: () => (typeof navigator === "undefined" ? 1 : navigator.hardwareConcurrency || 2),
  now: () => (typeof performance === "undefined" ? Date.now() : performance.now()),
  yieldToPage: () => new Promise((resolve) => setTimeout(resolve, 0)),
};

let deps: LiteDeps = browserDeps;
/** Tests: fake workers, storage… (null: the browser's). */
export function setLiteDeps(next: Partial<LiteDeps> | null): void {
  deps = next ? { ...browserDeps, ...next } : browserDeps;
}

/** This browser's copy of the networks. */
export const LITE_STORAGE_KEY = "armata_lite";
/** The cores this browser trains on (its own key: a choice for this computer, not part of a save). */
export const LITE_CORES_KEY = "armata_lite_cores";
/** generations between two copies in this browser's storage */
const SAVE_EVERY = 10;
/** seconds the end of a battle stays on screen before the next one */
const WATCH_PAUSE_S = 3;
/** battle seconds a shot stays drawn */
const SHOT_S = 0.6;

interface WatchRun {
  match: ReturnType<typeof createMatch>;
  /** battle time not yet stepped */
  carry: number;
  /** real seconds since it ended */
  endedFor: number;
  shots: { shot: Shot; time: number }[];
  publishedAt: number;
  /** the networks playing it (blue's, by slot) and their hidden size */
  brains: Float32Array[];
  hidden: number;
}

/** A battle worker and the batch it's playing. */
interface Lane {
  worker: LiteWorker;
  pending: { id: number; done: (results: BattleResult[]) => void; fail: (error: Error) => void } | null;
}

/**
 * This tab's training, workers and battle on screen. Kept on the window, not in module variables: the dev server's
 * hot reload re-runs this file in an open tab, and a trainer held only by the old copy went on training out of reach
 * of Pause (#469). Every copy of the module shares this one.
 */
interface LiteTab {
  open: boolean;
  /** the networks being trained (and their optimiser's state) */
  population: Population | null;
  lanes: Lane[];
  /** the run under way: `stop` ends it once its generation is in; `remaining` generations to play (null: until Pause) */
  run: { stop: boolean; remaining: number | null } | null;
  /** generations since the last copy in this browser's storage */
  unsaved: number;
  watch: WatchRun | null;
  messages: number;
}
const tab: LiteTab = ((globalThis as typeof globalThis & { __armataLiteTab?: LiteTab }).__armataLiteTab ??= {
  open: false,
  population: null,
  lanes: [],
  run: null,
  unsaved: 0,
  watch: null,
  messages: 0,
});

/** $lite's settings are proxies: the workers (and the battles) take plain copies. */
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const networks = () => (tab.population ? saveSlots(tab.population.slots) : []);

function snapshot(): LiteSave {
  const { config, rewards, generation, history } = $lite.getValue();
  return { version: LITE_SAVE_VERSION, config, rewards, generation, slots: networks(), history };
}

/** New networks for these settings: from `saved` where they fit (the n-th tank keeps the n-th tank's), else fresh. */
function populate(saved?: LiteSave["slots"]) {
  const { config, rewards, generation } = $lite.getValue();
  tab.population = createPopulation(plain(config), plain(rewards), { seed: deps.seed(), saved, generation });
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const coresAllowed = () => Math.max(1, Math.min(64, Math.floor(deps.hardware())));

/** The page opens: picks up this browser's networks (or fresh ones) and its cores, and starts a battle to watch. */
export function openLite(): void {
  if (tab.open) return; // a copy of this module reloaded in the tab: the same training goes on
  const raw = (() => {
    try {
      return deps.storage()?.getItem(LITE_STORAGE_KEY) ?? null;
    } catch {
      return null;
    }
  })();
  const saved = raw ? safeJson(raw) : null;
  const parsed = saved === null ? null : LiteSaveSchema.safeParse(saved);
  if (parsed?.success) {
    handleLiteRestored(parsed.data, parsed.data.generation > 0 ? `Picked up at generation ${parsed.data.generation}, as this browser kept it.` : null);
    populate(parsed.data.slots);
  } else {
    populate();
    if (parsed) handleLiteNotice("This browser's copy couldn't be read: fresh networks.");
  }
  const kept = Number((() => {
    try {
      return deps.storage()?.getItem(LITE_CORES_KEY) ?? "";
    } catch {
      return "";
    }
  })());
  const max = coresAllowed();
  // all but one by default (the page and the 3D view keep one), at most 16
  handleLiteCores(Number.isInteger(kept) && kept >= 1 ? Math.min(kept, max) : Math.max(1, Math.min(16, max - 1)), max);
  tab.open = true;
  handleLiteTraining("idle");
  newLiteWatchBattle(false);
}

/** The page closes: keeps the networks in this browser, stops the training and its workers. */
export function closeLite(): void {
  if (!tab.open) return;
  saveLite();
  if (tab.run) tab.run.stop = true;
  tab.run = null;
  resizeLanes(0);
  tab.open = false;
  tab.population = null;
  tab.watch = null;
  handleLiteTraining("idle");
}

// —— the workers ——

function resizeLanes(count: number) {
  while (tab.lanes.length > count) {
    const lane = tab.lanes.pop()!;
    lane.pending?.fail(new Error("Stopped"));
    lane.worker.terminate();
  }
  while (tab.lanes.length < count) {
    const lane: Lane = { worker: deps.spawn(), pending: null };
    lane.worker.onmessage = (event) => {
      const pending = lane.pending;
      if (!pending || event.data.id !== pending.id) return;
      lane.pending = null;
      if (event.data.type === "played") pending.done(event.data.results);
      else pending.fail(new Error(event.data.message));
    };
    lane.worker.onerror = (event) => {
      const pending = lane.pending;
      lane.pending = null;
      pending?.fail(new Error(event.message || "a battle worker failed"));
    };
    tab.lanes.push(lane);
  }
}

/** Plays the battles on the workers, each taking the next one as it's free; their results in the jobs' order. */
function playAll(config: LiteConfig, rewards: RewardWeights, jobs: BattleJob[]): Promise<BattleResult[]> {
  const results = new Array<BattleResult>(jobs.length);
  if (jobs.length === 0) return Promise.resolve(results);
  return new Promise((resolve, reject) => {
    let next = 0;
    let done = 0;
    let failed = false;
    const feed = (lane: Lane) => {
      if (failed || next >= jobs.length) return;
      const index = next;
      next += 1;
      tab.messages += 1;
      const id = tab.messages;
      lane.pending = {
        id,
        done: ([result]) => {
          results[index] = result!;
          done += 1;
          if (done === jobs.length) resolve(results);
          else feed(lane);
        },
        fail: (error) => {
          failed = true;
          reject(error);
        },
      };
      lane.worker.postMessage({ type: "play", id, config, rewards, jobs: [jobs[index]!] });
    };
    for (const lane of tab.lanes) feed(lane);
  });
}

// —— training ——

/** One generation on the workers: its battles, the update, the evaluation. Null when the networks changed meanwhile. */
async function generationOnWorkers(population: Population): Promise<GenerationStats | null> {
  const started = deps.now();
  const plan = planGeneration(population);
  const results = await playAll(plan.config, plan.rewards, plan.jobs);
  if (tab.population !== population) return null;
  const meanReward = applyGeneration(population, plan, results);
  const evaluation = await playAll(plan.config, plan.rewards, evaluationJobs(population));
  if (tab.population !== population) return null;
  return { generation: population.generation, meanReward, ...summarizeEvaluation(population, evaluation), ms: Math.round(deps.now() - started) };
}

async function train(run: NonNullable<LiteTab["run"]>): Promise<void> {
  try {
    while (!run.stop) {
      const population = tab.population;
      if (!population) return;
      resizeLanes($lite.getValue().cores);
      const stats = await generationOnWorkers(population);
      if (!stats) continue;
      handleLiteGeneration(stats);
      tab.unsaved += 1;
      if (tab.unsaved >= SAVE_EVERY) saveLite();
      if (run.remaining !== null) {
        run.remaining -= 1;
        if (run.remaining <= 0) {
          if (tab.run === run) tab.run = null;
          handleLiteTraining("paused");
          handleLiteNotice(`Paused at generation ${stats.generation}, as asked.`);
          saveLite();
          void tellAgent({
            kind: "lite",
            text: `Lite: paused at generation ${stats.generation}, as asked (evaluation ${stats.evalReward.toFixed(1)}, won ${stats.wins}/${stats.maps})`,
            data: { finished: true, generation: stats.generation, last: stats },
          });
          return;
        }
      }
      await deps.yieldToPage();
    }
  } catch (error) {
    if (run.stop) return; // stopped (the page closed): its workers went with it
    if (tab.run === run) tab.run = null;
    const message = error instanceof Error ? error.message : String(error);
    handleLiteFailed(`Training stopped: ${message}`);
    void tellAgent({ kind: "lite", text: `Lite: training stopped (${message})`, data: { finished: false, error: message } });
  }
}

/** Trains: `runFor` generations more, then pauses by itself (0: until Pause). */
export function startLiteTraining(): void {
  if (!tab.open || !tab.population) return;
  if (tab.run && !tab.run.stop) return;
  const { runFor, generation } = $lite.getValue();
  // a run still finishing its last generation after a Pause ends there; this one starts afresh
  if (tab.run) tab.run.stop = true;
  const run = { stop: false, remaining: runFor > 0 ? runFor : null };
  tab.run = run;
  handleLiteTraining("running", runFor > 0 ? generation + runFor : null);
  handleLiteNotice(null);
  void train(run);
}

/** How many generations "Train" / "Go on" plays (0: until Pause); from the next start. */
export function setLiteRunFor(generations: number): void {
  if (Number.isInteger(generations) && generations >= 0 && generations <= 100_000) handleLiteRunFor(generations);
  else handleLiteNotice("A whole number of generations, 0 for until Pause");
}

/** Stops once the generation under way is in (a fraction of a second). */
export function pauseLiteTraining(): void {
  if (tab.run) tab.run.stop = true;
  tab.run = null;
  handleLiteTraining("paused");
  saveLite();
}

/** The cores the battles are shared over (one worker each), from the next generation. */
export function setLiteCores(count: number): string | null {
  const max = coresAllowed();
  if (!Number.isInteger(count) || count < 1 || count > max) {
    const problem = `Between 1 and ${max} cores (this computer's)`;
    handleLiteNotice(problem);
    return problem;
  }
  handleLiteCores(count, max);
  try {
    deps.storage()?.setItem(LITE_CORES_KEY, String(count));
  } catch {
    // storage blocked: the choice lasts as long as the page
  }
  if (!tab.run) resizeLanes(0); // idle: none kept; a run takes as many as it needs at its next generation
  return null;
}

/** New networks for every unit; the chart starts again. */
export function resetLiteTraining(): void {
  handleLiteReset("Fresh networks: generation 0.");
  populate();
  saveLite();
  newLiteWatchBattle(false);
}

const sameShape = (a: LiteConfig, b: LiteConfig) => a.hidden === b.hidden && KINDS.every((kind) => a.blue[kind] === b.blue[kind]);

/**
 * New settings (null, or what's wrong with them). Population, σ, learning rate, battle length, opponent and map apply
 * from the next generation; a new roster keeps each unit's network that still has a place (the n-th tank keeps the
 * n-th tank's), a new hidden size starts every network afresh.
 */
export function updateLiteConfig(patch: Partial<Omit<LiteConfig, "blue">> & { blue?: Partial<LiteConfig["blue"]> }): string | null {
  const { config, rewards } = $lite.getValue();
  const parsed = LiteConfigSchema.safeParse({ ...config, ...patch, blue: { ...config.blue, ...patch.blue } });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const problem = issue ? `${issue.path.join(".") || "settings"}: ${issue.message}` : "Not a setting the trainer takes";
    handleLiteNotice(problem);
    return problem;
  }
  const next = parsed.data;
  handleLiteSettings(next, rewards);
  handleLiteNotice(null);
  if (sameShape(config, next)) {
    if (tab.population) tab.population.config = plain(next);
    if (next.duration !== config.duration || next.opponent !== config.opponent || next.fog !== config.fog) newLiteWatchBattle(false);
    return null;
  }
  if (next.hidden !== config.hidden) {
    handleLiteReset(`A hidden layer of ${next.hidden}: fresh networks.`);
    populate();
  } else populate(networks());
  saveLite();
  newLiteWatchBattle(false);
  return null;
}

/** New reward weights, from the next generation on (null, or what's wrong with them). */
export function updateLiteRewards(patch: Partial<RewardWeights>): string | null {
  const { config, rewards } = $lite.getValue();
  const parsed = RewardWeightsSchema.safeParse({ ...rewards, ...patch });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const problem = issue ? `${issue.path.join(".") || "rewards"}: ${issue.message}` : "Not a weight the trainer takes";
    handleLiteNotice(problem);
    return problem;
  }
  handleLiteSettings(config, parsed.data);
  if (tab.population) tab.population.rewards = plain(parsed.data);
  return null;
}

/** Keeps the networks, the settings and the chart in this browser's storage. */
export function saveLite(): void {
  tab.unsaved = 0;
  if (!tab.population) return;
  const storage = deps.storage();
  if (!storage) return;
  try {
    storage.setItem(LITE_STORAGE_KEY, JSON.stringify(snapshot()));
    handleLiteSaved(Date.now());
  } catch {
    handleLiteNotice("This browser wouldn't keep the networks (storage full or blocked): Export them to a file.");
  }
}

/** Downloads the networks, settings and chart as a file. */
export function exportLite(): void {
  const save = snapshot();
  deps.download(`armata-lite-gen${save.generation}.json`, JSON.stringify(save));
}

/** Reads a file Export wrote: its networks, settings and chart replace these. */
export async function importLite(file: Pick<File, "text" | "name">): Promise<void> {
  const parsed = LiteSaveSchema.safeParse(safeJson(await file.text()));
  if (!parsed.success) {
    handleLiteNotice(`${file.name} isn't a lite save (${parsed.error.issues[0]?.path.join(".") || "its shape"}).`);
    return;
  }
  handleLiteRestored(parsed.data, `Loaded ${file.name}: generation ${parsed.data.generation}.`);
  populate(parsed.data.slots);
  saveLite();
  newLiteWatchBattle(false);
}

// —— the bridge (#469): an agent drives this page ——

/** What the agent reads of this page: the training, its settings, the last generations (`history` of them). */
export function liteBridgeState(history = 5) {
  const state = $lite.getValue();
  return {
    open: tab.open,
    training: state.training,
    generation: state.generation,
    runFor: state.runFor,
    runUntil: state.runUntil,
    cores: state.cores,
    coresMax: state.coresMax,
    config: plain(state.config),
    rewards: plain(state.rewards),
    last: plain(state.history.slice(-Math.max(0, history))),
    watch: plain(state.watch),
  };
}

export type LiteBridgeCommand =
  | { do: "state"; history?: number }
  | { do: "train"; generations?: number }
  | { do: "pause" }
  | { do: "reset" }
  | { do: "set"; config?: Record<string, unknown>; rewards?: Record<string, unknown>; cores?: number; runFor?: number };

/** An agent's command for this page (the bridge's `lite`): its answer, or an error to send back. */
export function liteCommand(command: LiteBridgeCommand): unknown {
  if (!tab.open) throw new Error("/lite isn't open in this tab: its training runs only there");
  switch (command.do) {
    case "state":
      return liteBridgeState(command.history);
    case "train": {
      if (command.generations !== undefined) setLiteRunFor(command.generations);
      startLiteTraining();
      const { generation, runUntil, training } = $lite.getValue();
      return { training, generation, runUntil };
    }
    case "pause":
      pauseLiteTraining();
      return { training: "paused", generation: $lite.getValue().generation };
    case "reset":
      resetLiteTraining();
      return { generation: 0 };
    case "set": {
      const problems = [
        command.config ? updateLiteConfig(command.config as Parameters<typeof updateLiteConfig>[0]) : null,
        command.rewards ? updateLiteRewards(command.rewards as Partial<RewardWeights>) : null,
        command.cores !== undefined ? setLiteCores(command.cores) : null,
      ].filter(Boolean);
      if (command.runFor !== undefined) setLiteRunFor(command.runFor);
      if (problems.length) throw new Error(problems.join("; "));
      return liteBridgeState(0);
    }
  }
}

// —— the battle on screen ——

/** The battle on screen, for the view (null before the page opens). */
export const liteWatchWorld = (): World | null => tab.watch?.match.world ?? null;
/** How far between the last step and the next one the view is (0…1): positions are drawn in between. */
export const liteWatchAlpha = (): number => (tab.watch ? Math.min(1, tab.watch.carry / DT) : 0);
/** The recent shots, with how old each is (0 new … 1 gone). */
export function liteWatchShots(): { shot: Shot; age: number }[] {
  if (!tab.watch) return [];
  const now = tab.watch.match.world.time;
  return tab.watch.shots.map(({ shot, time }) => ({ shot, age: Math.min(1, (now - time) / SHOT_S) }));
}

function publishWatch(force = false) {
  if (!tab.watch) return;
  const now = Date.now();
  if (!force && now - tab.watch.publishedAt < 200) return;
  tab.watch.publishedAt = now;
  const world = tab.watch.match.world;
  handleLiteWatch({
    time: world.time,
    duration: world.duration,
    score: { ...world.score },
    zones: world.zones.map((zone) => zone.owner),
    alive: {
      blue: world.units.filter((unit) => unit.side === "blue" && unit.alive).length,
      red: world.units.filter((unit) => unit.side === "red" && unit.alive).length,
    },
    over: world.over,
  });
}

/** A battle with the networks as they are now: the next map (`nextMap`), or this one again. */
export function newLiteWatchBattle(nextMap = true): void {
  const { config, rewards, watch: state } = $lite.getValue();
  const mapSeed = config.sameMap ? config.mapSeed : nextMap ? state.mapSeed + 1 : state.mapSeed;
  const brains = (tab.population?.slots ?? []).map((slot) => Float32Array.from(slot.params));
  // plain copies: the battle reads them every step, $lite's proxies are slower
  const plainConfig = JSON.parse(JSON.stringify(config)) as LiteConfig;
  tab.watch = { match: createMatch(plainConfig, { ...rewards }, brains, mapSeed), carry: 0, endedFor: 0, shots: [], publishedAt: 0, brains, hidden: plainConfig.hidden };
  handleLiteWatch({ mapSeed });
  publishWatch(true);
}

/** The view's clock: `realSeconds` went by since the last frame. Steps the battle as far as the speed says. */
export function advanceLiteWatch(realSeconds: number): void {
  if (!tab.watch) return;
  const { playing, speed } = $lite.getValue().watch;
  if (!playing) return;
  const world = tab.watch.match.world;
  if (world.over) {
    tab.watch.endedFor += realSeconds;
    if (tab.watch.endedFor >= WATCH_PAUSE_S) newLiteWatchBattle(true);
    return;
  }
  // a frame that took long (a hidden tab) doesn't fast-forward the battle
  tab.watch.carry += Math.min(realSeconds, 0.25) * speed;
  let steps = 0;
  while (tab.watch.carry >= DT && !world.over && steps < 400) {
    tab.watch.match.advance();
    for (const shot of world.shots) tab.watch.shots.push({ shot, time: world.time });
    tab.watch.carry -= DT;
    steps += 1;
  }
  if (world.over) tab.watch.carry = 0;
  tab.watch.shots = tab.watch.shots.filter(({ time }) => world.time - time < SHOT_S);
  publishWatch(world.over);
}

export function setLiteWatchPlaying(playing: boolean): void {
  handleLiteWatch({ playing });
}

export function setLiteWatchSpeed(speed: number): void {
  if (!Number.isFinite(speed) || speed <= 0 || speed > 64) return;
  handleLiteWatch({ speed });
}

// —— one unit's network ——

/** Shows this blue unit's network (and rings it on the field). */
export function selectLiteUnit(slot: number): void {
  const units = Object.values($lite.getValue().config.blue).reduce((sum, count) => sum + count, 0);
  if (Number.isInteger(slot) && slot >= 0 && slot < units) handleLiteSelected(slot);
}

export interface LiteNetworkView {
  kind: UnitKind;
  hidden: number;
  /** its weights, as in `brain.ts` (input → hidden, then hidden + bias → output) */
  params: Float32Array;
  alive: boolean;
  aboard: boolean;
  /** what it sees now in the battle on screen, its hidden layer and what it decides (null once it's dead) */
  activity: { input: Float32Array; hidden: Float32Array; output: Float32Array } | null;
}

/** A blue unit's network as it plays the battle on screen, with its activity now. */
export function liteNetwork(slot: number): LiteNetworkView | null {
  if (!tab.watch) return null;
  const params = tab.watch.brains[slot];
  const world = tab.watch.match.world;
  const unit = world.units.find((each) => each.side === "blue" && each.slot === slot);
  if (!params || !unit) return null;
  let activity: LiteNetworkView["activity"] = null;
  if (unit.alive) {
    const input = new Float32Array(INPUTS);
    const hidden = new Float32Array(tab.watch.hidden);
    const output = new Float32Array(OUTPUTS);
    features(world, unit, input);
    forward(params, tab.watch.hidden, input, hidden, output);
    activity = { input, hidden, output };
  }
  return { kind: unit.kind, hidden: tab.watch.hidden, params, alive: unit.alive, aboard: unit.aboard >= 0, activity };
}

/** Under fog of war: the battle drawn as blue sees it, or everything. */
export function setLiteBlueView(blueView: boolean): void {
  handleLiteWatch({ blueView });
}
