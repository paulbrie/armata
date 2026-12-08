import { $lite } from "@/store/subjects";
import {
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
import { LITE_SAVE_VERSION, LiteConfigSchema, LiteSaveSchema, RewardWeightsSchema, type LiteSave } from "@/schemas/entities/lite";
import { features, forward, INPUTS, OUTPUTS } from "@/lib/lite/brain";
import { seededRandom } from "@/lib/lite/map";
import type { FromTrainer, ToTrainer } from "@/lib/lite/protocol";
import { DT, type RewardWeights, type Shot, type World } from "@/lib/lite/sim";
import { createMatch, createSlots, saveSlots, type LiteConfig, type SavedSlot } from "@/lib/lite/trainer";
import { KINDS, type UnitKind } from "@/lib/lite/units";

/**
 * #469, the /lite page: a toy battle simulator whose blue units each learn their own network, all in this browser.
 * Training runs in a Web Worker (`trainer.worker.ts`); the networks it sends back after each generation are kept
 * here (not in $lite: thousands of numbers), in this browser's storage every few generations, and in a file on
 * Export. The battle on screen ("watch") is played here, step by step, by the networks as they were when it began.
 */

export interface LiteWorker {
  postMessage(message: ToTrainer): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<FromTrainer>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

type SaveStorage = Pick<Storage, "getItem" | "setItem">;

export interface LiteDeps {
  spawn: () => LiteWorker;
  storage: () => SaveStorage | null;
  /** a seed for fresh networks */
  seed: () => number;
  download: (name: string, text: string) => void;
}

const browserDeps: LiteDeps = {
  spawn: () => new Worker(new URL("../../lib/lite/trainer.worker.ts", import.meta.url), { type: "module", name: "armata-lite" }) as unknown as LiteWorker,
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
};

let deps: LiteDeps = browserDeps;
/** Tests: a fake worker, storage… (null: the browser's). */
export function setLiteDeps(next: Partial<LiteDeps> | null): void {
  deps = next ? { ...browserDeps, ...next } : browserDeps;
}

/** This browser's copy of the networks. */
export const LITE_STORAGE_KEY = "armata_lite";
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
/**
 * This tab's trainer, networks and battle on screen. Kept on the window, not in module variables: the dev server's
 * hot reload re-runs this file in an open tab, and a worker held only by the old copy went on training out of reach
 * of Pause (#469). Every copy of the module shares this one.
 */
interface LiteTab {
  worker: LiteWorker | null;
  networks: SavedSlot[];
  /** generations since the last copy in this browser's storage */
  unsaved: number;
  watch: WatchRun | null;
}
const tab: LiteTab = ((globalThis as typeof globalThis & { __armataLite?: LiteTab }).__armataLite ??= {
  worker: null,
  networks: [],
  unsaved: 0,
  watch: null,
});


const freshNetworks = (config: LiteConfig, previous?: SavedSlot[]) => saveSlots(createSlots(config, seededRandom(deps.seed()), previous));

function snapshot(): LiteSave {
  const { config, rewards, generation, history } = $lite.getValue();
  return { version: LITE_SAVE_VERSION, config, rewards, generation, slots: tab.networks, history };
}

function post(message: ToTrainer) {
  // the settings come from $lite, whose objects are proxies: a worker only takes plain data
  tab.worker?.postMessage(JSON.parse(JSON.stringify(message)) as ToTrainer);
}

function initWorker() {
  const { config, rewards, generation } = $lite.getValue();
  post({ type: "init", config, rewards, slots: tab.networks, generation, seed: deps.seed() });
}

function onTrainerMessage(message: FromTrainer) {
  switch (message.type) {
    case "generation":
      tab.networks = message.slots;
      handleLiteGeneration(message.stats);
      tab.unsaved += 1;
      if (tab.unsaved >= SAVE_EVERY) saveLite();
      break;
    case "paused":
      // asked to pause (it already shows), or done with the generations it was given
      if (message.finished) {
        handleLiteTraining("paused");
        handleLiteNotice(`Paused at generation ${$lite.getValue().generation}, as asked.`);
        saveLite();
      }
      break;
    case "error":
      handleLiteFailed(`Training stopped: ${message.message}`);
      break;
  }
}

/** The page opens: picks up this browser's networks (or fresh ones), starts the trainer (paused) and a battle to watch. */
export function openLite(): void {
  if (tab.worker) {
    // a copy of this module reloaded in the tab (hot reload): the same trainer, its news comes here now
    listen(tab.worker);
    return;
  }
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
    tab.networks = parsed.data.slots;
    handleLiteRestored(parsed.data, parsed.data.generation > 0 ? `Picked up at generation ${parsed.data.generation}, as this browser kept it.` : null);
  } else {
    tab.networks = freshNetworks($lite.getValue().config);
    if (parsed) handleLiteNotice("This browser's copy couldn't be read: fresh networks.");
  }
  // the kept networks' shape may not be the settings' (an older copy): make them fit
  tab.networks = freshNetworks($lite.getValue().config, tab.networks);
  try {
    tab.worker = deps.spawn();
  } catch (error) {
    handleLiteFailed(`The trainer couldn't start here: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  listen(tab.worker);
  handleLiteTraining("idle");
  initWorker();
  newLiteWatchBattle(false);
}

function listen(worker: LiteWorker) {
  worker.onmessage = (event) => onTrainerMessage(event.data);
  worker.onerror = (event) => handleLiteFailed(`The trainer failed: ${event.message || "it could not start"}`);
}

/** The page closes: keeps the networks in this browser and stops the trainer. */
export function closeLite(): void {
  if (!tab.worker) return;
  saveLite();
  tab.worker.terminate();
  tab.worker = null;
  tab.watch = null;
  handleLiteTraining("idle");
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Trains: `runFor` generations more, then pauses by itself (0: until Pause). */
export function startLiteTraining(): void {
  if (!tab.worker) return;
  const { runFor, generation } = $lite.getValue();
  post({ type: "run", generations: runFor > 0 ? runFor : null });
  handleLiteTraining("running", runFor > 0 ? generation + runFor : null);
  handleLiteNotice(null);
}

/** How many generations "Train" / "Go on" plays (0: until Pause); from the next start. */
export function setLiteRunFor(generations: number): void {
  if (Number.isInteger(generations) && generations >= 0 && generations <= 100_000) handleLiteRunFor(generations);
  else handleLiteNotice("A whole number of generations, 0 for until Pause");
}

export function pauseLiteTraining(): void {
  if (!tab.worker) return;
  post({ type: "pause" });
  handleLiteTraining("paused");
  saveLite();
}

/** New networks for every unit; the chart starts again. */
export function resetLiteTraining(): void {
  tab.networks = freshNetworks($lite.getValue().config);
  handleLiteReset("Fresh networks: generation 0.");
  initWorker();
  saveLite();
  newLiteWatchBattle(false);
}

const sameShape = (a: LiteConfig, b: LiteConfig) => a.hidden === b.hidden && KINDS.every((kind) => a.blue[kind] === b.blue[kind]);

/**
 * New settings. Population, σ, learning rate, battle length, opponent and map apply from the next generation; a new
 * roster keeps each unit's network that still has a place (the n-th tank keeps the n-th tank's), a new hidden size
 * starts every network afresh.
 */
export function updateLiteConfig(patch: Partial<Omit<LiteConfig, "blue">> & { blue?: Partial<LiteConfig["blue"]> }): void {
  const { config, rewards } = $lite.getValue();
  const parsed = LiteConfigSchema.safeParse({ ...config, ...patch, blue: { ...config.blue, ...patch.blue } });
  if (!parsed.success) {
    handleLiteNotice(parsed.error.issues[0]?.message ?? "Not a setting the trainer takes");
    return;
  }
  const next = parsed.data;
  handleLiteSettings(next, rewards);
  handleLiteNotice(null);
  if (sameShape(config, next)) {
    post({ type: "tune", config: next, rewards });
    if (next.duration !== config.duration || next.opponent !== config.opponent) newLiteWatchBattle(false);
    return;
  }
  if (next.hidden !== config.hidden) {
    tab.networks = freshNetworks(next);
    handleLiteReset(`A hidden layer of ${next.hidden}: fresh networks.`);
  } else tab.networks = freshNetworks(next, tab.networks);
  initWorker();
  saveLite();
  newLiteWatchBattle(false);
}

/** New reward weights, from the next generation on. */
export function updateLiteRewards(patch: Partial<RewardWeights>): void {
  const { config, rewards } = $lite.getValue();
  const parsed = RewardWeightsSchema.safeParse({ ...rewards, ...patch });
  if (!parsed.success) {
    handleLiteNotice(parsed.error.issues[0]?.message ?? "Not a weight the trainer takes");
    return;
  }
  handleLiteSettings(config, parsed.data);
  post({ type: "tune", config, rewards: parsed.data });
}

/** Keeps the networks, the settings and the chart in this browser's storage. */
export function saveLite(): void {
  tab.unsaved = 0;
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
  tab.networks = freshNetworks(parsed.data.config, parsed.data.slots);
  initWorker();
  saveLite();
  newLiteWatchBattle(false);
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
  const brains = tab.networks.map((slot) => Float32Array.from(slot.params));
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
