import { $lite } from "@/store/subjects";
import {
  handleLiteAgainst,
  handleLiteBest,
  handleLiteWest,
  handleLiteCores,
  handleLiteFailed,
  handleLiteGenerations,
  handleLiteNotice,
  handleLiteServerSaves,
  handleLiteProgress,
  handleLiteReset,
  handleLiteRestored,
  handleLiteRunFor,
  handleLiteSaved,
  handleLiteSelected,
  handleLiteSettings,
  handleLiteTraining,
  handleLiteWatch,
} from "@/store/handlers/lite";
import { liteNetworksApiClient, trainingBattlesApiClient, type LiteNetworksApiClient } from "@/services/client/lite-networks-api-client";
import { TRAINING_BATTLES_REPORT_MAX } from "@/schemas/api/lite";
import { tellAgent } from "@/store/actions/lab-bridge";
import { LITE_SAVE_VERSION, LiteConfigSchema, LiteSaveSchema, RewardWeightsSchema, type LiteSave } from "@/schemas/entities/lite";
import { labMapsApiClient } from "@/services/client/tnn-api-client";
import { withBasePath } from "@/lib/base-path";
import type { BattleKill, BattleScene } from "@/lib/armata/sim/frames";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import { forward, paramCount } from "@/lib/lite/brain";
import { ARMATA_COMMANDER_NET, COMMAND_EVERY_S, COMMANDER_FEATURES, COMMANDER_OUTPUT_NAMES, purchaseOf, SPEND_OUT, type KindOrder } from "@/lib/lite/armata/commander-net";
import { armyOf, mapKeyOf, type FromArmataWorker, type MapRef, type ToArmataWorker } from "@/lib/lite/armata/protocol";
import { ARMATA_LAYOUT } from "@/lib/lite/armata/trainer";
import { ARMATA_UNIT_NET, UNIT_FEATURES, UNIT_OUTPUTS } from "@/lib/lite/armata/unit-net";
import type { WatchFrame, WatchSide } from "@/lib/lite/armata/watch";
import type { CommanderNote } from "@/lib/lite/armata/explain";
import { withOverride, type UnitRewardKey } from "@/lib/lite/armata/kind-rewards";
import { seededRandom } from "@/lib/lite/map";
import type { FromLead, PortLike, ToLead } from "@/lib/lite/protocol";
import type { LiteOrderEntry } from "@/store/types";
import type { RewardWeights } from "@/lib/lite/sim";
import { createSlots, poolJob, poolOf, rivalsFrom, saveSlots, type GenerationStats, type LiteConfig, type SavedBest, type SavedSlot, type SlotKind } from "@/lib/lite/trainer";
import { isLiteScript } from "@/lib/lite/armata/script-names";
import type { Side } from "@/lib/lite/units";
import { ARMATA_KINDS as KINDS, type ArmataKind as UnitKind } from "@/lib/lite/armata/kinds";

/**
 * #469, the /lite page: West's networks (a commander's and one per kind of unit) learn to play Armata's battles (#733:
 * its engine, its maps, its built-in AI as East), all in this browser. Nothing of the training runs on the page's
 * thread: a lead worker (`lead.worker.ts`) holds the networks and updates them, battle workers (Armata's engine,
 * public/lab/lite-worker.js, one per core it's given) play the battles it hands them straight, and the page only
 * connects them and hears the numbers (at most 4 times a second into $lite) and, now and then, the networks. Those
 * are kept in this browser's storage and in a file on Export. The battle on screen ("watch") is played by a worker
 * of its own with the networks as they were when it began, and shown as it comes. The lab's bridge drives it too
 * (`liteCommand`).
 */

/** A worker, as the page uses it (tests: an in-process stand-in). */
export interface LiteWorker<In, Out> {
  postMessage(message: In, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<Out>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}
export type LeadWorker = LiteWorker<ToLead, FromLead>;
export type BattleWorker = LiteWorker<ToArmataWorker, FromArmataWorker>;

type SaveStorage = Pick<Storage, "getItem" | "setItem">;

export interface LiteDeps {
  /** #474: the server's saves */
  api: () => Pick<LiteNetworksApiClient, "list" | "save" | "load" | "remove" | "setHome">;
  spawnLead: () => LeadWorker;
  /** a worker with Armata's engine: a battle worker for the lead, or the one that plays the battle shown */
  spawnBattle: () => BattleWorker;
  /** #733: a map's tick-0 state from the server (the battle shown's: the lead loads its own) */
  loadMap: (map: MapRef) => Promise<WasmMapSource>;
  /** a channel between the lead and a battle worker */
  channel: () => { port1: PortLike; port2: PortLike };
  storage: () => SaveStorage | null;
  /** a seed for fresh networks */
  seed: () => number;
  download: (name: string, text: string) => void;
  /** this computer's cores */
  hardware: () => number;
  now: () => number;
  /** this tab's latest battles, added to its person's count (the home page's total) */
  reportBattles: (battles: number) => Promise<unknown>;
}

const browserDeps: LiteDeps = {
  spawnLead: () => new Worker(new URL("../../lib/lite/lead.worker.ts", import.meta.url), { type: "module", name: "armata-lite-lead" }) as unknown as LeadWorker,
  spawnBattle: () => new Worker(withBasePath("/lab/lite-worker.js"), { type: "module", name: "armata-lite-battles" }) as unknown as BattleWorker,
  loadMap: async (map) => (await labMapsApiClient.map(String(map.seed), map.duel ? undefined : map.difficulty, map.duel, map.size)).map,
  channel: () => new MessageChannel() as unknown as { port1: PortLike; port2: PortLike },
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
  now: () => Date.now(),
  api: () => liteNetworksApiClient,
  reportBattles: (battles) => trainingBattlesApiClient.add(battles),
};

let deps: LiteDeps = browserDeps;
/** Tests: fake workers, storage… (null: the browser's). */
export function setLiteDeps(next: Partial<LiteDeps> | null): void {
  deps = next ? { ...browserDeps, ...next } : browserDeps;
}

/** This browser's copy of the networks (Armata Sim's; Lite Sim keeps its own). */
export const LITE_STORAGE_KEY = "armata_lite";
export const LITE_SIM_STORAGE_KEY = "armata_lite_sim";
export type LiteSim = LiteConfig["sim"];
const storageKeyOf = (sim: LiteSim) => (sim === "lite" ? LITE_SIM_STORAGE_KEY : LITE_STORAGE_KEY);
/** A save as this tab plays it: on its own simulator, whichever the save was made on (the networks are the same). */
const onSim = <T extends { config: LiteConfig },>(save: T): T => ({ ...save, config: { ...save.config, sim: tab.sim } });
/** The cores this browser trains on (its own key: a choice for this computer, not part of a save). */
export const LITE_CORES_KEY = "armata_lite_cores";
/** How often the generations that came in reach $lite (the page redraws then: not at every one) */
export const LITE_FLUSH_MS = 250;
/** How often a running training's networks go to this browser's storage */
const SAVE_EVERY_MS = 30_000;
/** The battle on screen (#733: played by a worker of its own, its frames shown as they come). */
interface WatchRun {
  /** its id with the watching worker (a new battle: a new id; news of another is dropped) */
  id: number;
  mapSeed: number;
  scene: BattleScene | null;
  frames: WatchFrame[];
  kills: BattleKill[];
  /** played to its end */
  done: boolean;
  /** #770: cut at the battle's length (its seconds of fighting) rather than ended by Armata; null: not (yet) */
  cut?: number | null;
  /** blue's commander's orders so far (published to $lite.watch.orders) */
  orders: LiteOrderEntry[];
  /** #733: blue's commander's decisions in words so far (published to $lite.watch.notes) */
  notes: CommanderNote[];
  /** the frame of the Orders log's last entry (what changed since is the next entry's) */
  entryFrame?: WatchFrame;
  /** every purchase so far, oldest first (from the frames' counts) */
  purchases: { side: Side; kind: UnitKind; time: number }[];
  publishedAt: number;
  /** the networks playing it (blue's, by slot) and their hidden size */
  brains: Float32Array[];
  hidden: number;
  /** a pool's training: the opponent East is (its entry) */
  opponent?: string | null;
}

/**
 * This tab's workers, the networks they last sent and the battle on screen. Kept on the window, not in module
 * variables: the dev server's hot reload re-runs this file in an open tab, and a trainer held only by the old copy went
 * on training out of reach of Pause (#469). Every copy of the module shares this one.
 */
interface LiteTab {
  open: boolean;
  lead: LeadWorker | null;
  battles: BattleWorker[];
  /** the networks as the lead last sent them (or as the page gave them to it) */
  networks: SavedSlot[];
  /** the best networks so far (the lead says so as an evaluation beats them; kept in the save at once) */
  best: SavedBest | null;
  /** generations heard and not yet in $lite */
  heard: GenerationStats[];
  flushTimer: ReturnType<typeof setTimeout> | null;
  savedAt: number;
  /** Export waiting for the lead's networks, by request */
  waiting: Map<number, (slots: SavedSlot[]) => void>;
  requests: number;
  /** the lead's starts (`init`): what it says about an earlier one is dropped */
  epoch: number;
  watch: WatchRun | null;
  /** the worker that plays the battle on screen, and the last battle's id */
  watcher: BattleWorker | null;
  watches: number;
  /** the save red plays in the battle shown (its networks as kept), when one is chosen */
  against: SavedSlot[] | null;
  /** #733: the save blue (West) plays in the battle shown, when one is chosen (else the training's networks) */
  west: SavedSlot[] | null;
  /** a pool's networks kept on the server, as loaded, by entry (`save:<id>`) */
  pool: Map<string, SavedSlot[]>;
  /** #733: the simulator this tab trains on (its own copy in this browser: two tabs can train on both) */
  sim: LiteSim;
  /** battles played and not reported yet (the home page's count), and when they last were */
  unreported: number;
  reportedAt: number;
}
const tab: LiteTab = ((globalThis as typeof globalThis & { __armataLiteTab2?: LiteTab }).__armataLiteTab2 ??= {
  open: false,
  lead: null,
  battles: [],
  networks: [],
  best: null,
  heard: [],
  flushTimer: null,
  savedAt: 0,
  waiting: new Map(),
  requests: 0,
  epoch: 0,
  watch: null,
  watcher: null,
  watches: 0,
  against: null,
  west: null,
  pool: new Map(),
  sim: "armata",
  unreported: 0,
  reportedAt: 0,
});
// (a tab kept from before the pool: it has none yet; from before the count: nothing to report)
tab.pool ??= new Map();
tab.unreported ??= 0;
tab.reportedAt ??= 0;
tab.best ??= null;

/** How often a training tab reports its battles to the home page's count (and when it pauses or closes). */
export const REPORT_BATTLES_EVERY_MS = 60_000;

/** A generation's battles counted: its training's (the population) and its evaluation's, when it was judged. */
function countBattles(stats: GenerationStats) {
  tab.unreported += $lite.getValue().config.population + (stats.judged === undefined ? stats.maps : 0);
  if (deps.now() - tab.reportedAt >= REPORT_BATTLES_EVERY_MS) reportBattles();
}

/** The battles counted since the last report, to the server (one that fails is kept for the next). */
function reportBattles() {
  const battles = Math.min(tab.unreported, TRAINING_BATTLES_REPORT_MAX);
  if (battles <= 0) return;
  tab.unreported -= battles;
  tab.reportedAt = deps.now();
  void deps.reportBattles(battles).catch(() => {
    tab.unreported += battles;
  });
}

/** $lite's settings are proxies: the workers (and the battles) take plain copies. */
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Networks that fit these settings: the n-th of each kind kept from `saved` where its size fits, fresh otherwise. */
const fitted = (config: LiteConfig, saved?: SavedSlot[]) => saveSlots(createSlots(config, seededRandom(deps.seed()), saved, ARMATA_LAYOUT));

const fits = (config: LiteConfig, slots: SavedSlot[]) => {
  const kinds = ARMATA_LAYOUT.slotKinds(config);
  return slots.length === kinds.length && slots.every((slot, index) => slot.kind === kinds[index] && slot.params.length === paramCount(config.hidden, ARMATA_LAYOUT.shapeOf(slot.kind)));
};

function snapshot(): LiteSave {
  const { config, rewards, generation, history } = $lite.getValue();
  return { version: LITE_SAVE_VERSION, config, rewards, generation, slots: tab.networks, history, ...(tab.best ? { best: tab.best } : {}) };
}

/** The best networks kept (null: none, or none that fit). */
function setBest(best: SavedBest | null) {
  tab.best = best;
  handleLiteBest(best ? { generation: best.generation, wins: best.wins, maps: best.maps } : null);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const coresAllowed = () => Math.max(1, Math.min(64, Math.floor(deps.hardware())));

function toLead(message: ToLead, transfer?: Transferable[]) {
  tab.lead?.postMessage(message, transfer);
}

/** The lead starts again from `slots` (null and `keep`: its own, reshaped to the settings). */
function initLead(slots: SavedSlot[] | null, keep = false) {
  const { config, rewards, generation } = $lite.getValue();
  tab.epoch += 1;
  // generations heard of the networks before, not yet shown: gone with them
  tab.heard = [];
  // who red is first: a new one starts the best over, which would drop the best the networks come with
  sendAgainst();
  toLead({ type: "init", epoch: tab.epoch, config: plain(config), rewards: plain(rewards), slots, keep, generation, seed: deps.seed(), best: tab.best });
  void loadPool();
}

/** A pool's networks kept on the server, loaded (each once) and handed to the lead; one that can't be loaded is said. */
async function loadPool(): Promise<void> {
  const entries = $lite.getValue().config.pool.filter((entry) => entry.startsWith("save:"));
  const missing: string[] = [];
  for (const entry of entries) {
    if (tab.pool.has(entry)) continue;
    try {
      const { save } = await deps.api().load(entry.slice("save:".length));
      tab.pool.set(entry, save.slots);
    } catch (error) {
      missing.push(`${entry.slice("save:".length, "save:".length + 8)}… (${problemOf(error)})`);
    }
  }
  const wanted = new Set($lite.getValue().config.pool);
  toLead({ type: "pool", saves: [...tab.pool].filter(([entry]) => wanted.has(entry)).map(([entry, slots]) => ({ entry, slots })) });
  if (missing.length) handleLiteNotice(`The pool plays without the saves it couldn't load: ${missing.join(", ")}`);
}

/** The pool's networks fitted to the settings, by entry (the battle shown's). */
const poolRivalsOf = (config: LiteConfig) =>
  new Map([...tab.pool].filter(([entry]) => config.pool.includes(entry)).map(([entry, slots]) => [entry, rivalsFrom(config, slots, ARMATA_LAYOUT).rivals] as const));

/**
 * Tells the lead who red is in the evaluation: as in training, whatever East plays in the battle shown (a battle
 * watched against another opponent changed the evaluation, its line and its best before: 2026-12-10, the M5 judged
 * on 10 maps against one opponent): #772 the Sentinel under its training, a pool's opponents under a pool's, else
 * East's rules (self-play too: a yardstick that doesn't move).
 */
function sendAgainst() {
  const { opponent } = $lite.getValue().config;
  toLead({ type: "against", against: opponent === "sentinel" ? "sentinel" : opponent === "pool" ? "pool" : null });
}

// —— the workers ——

/** `count` battle workers, each connected to the lead by a channel of its own (those before go). */
function connectBattles(count: number) {
  for (const worker of tab.battles) worker.terminate();
  tab.battles = [];
  const ports: PortLike[] = [];
  for (let index = 0; index < count; index += 1) {
    const worker = deps.spawnBattle();
    const { port1, port2 } = deps.channel();
    // Armata's engine loaded at once (Lite Sim needs none; a battle on Armata loads it anyway when it comes)
    if ($lite.getValue().config.sim !== "lite") worker.postMessage({ type: "init" });
    worker.postMessage({ type: "port", port: port1 as unknown as MessagePort }, [port1 as unknown as Transferable]);
    worker.onmessage = (event) => {
      // Armata's engine couldn't load here (the site changed, or this browser refused it): say why, once
      if (event.data.type === "error" && event.data.id === null) handleLiteNotice(`Armata's engine couldn't start: ${event.data.message}`);
    };
    worker.onerror = (event) => {
      // a battle worker died (the browser took its memory back…): new ones take its battles over
      handleLiteNotice(`A battle worker failed (${event.message || "no reason given"}): starting them again`);
      if ($lite.getValue().training === "running") connectBattles($lite.getValue().cores);
    };
    tab.battles.push(worker);
    ports.push(port2);
  }
  toLead({ type: "helpers", ports }, ports as unknown as Transferable[]);
}

function flush() {
  if (tab.flushTimer) clearTimeout(tab.flushTimer);
  tab.flushTimer = null;
  if (tab.heard.length === 0) return;
  handleLiteGenerations(tab.heard);
  tab.heard = [];
}

function heard(message: FromLead) {
  if (message.epoch !== tab.epoch) return; // about networks the page has replaced since
  switch (message.type) {
    case "progress":
      // (a pause asked for: the generation under way still plays out, and says so)
      if ($lite.getValue().training !== "idle") handleLiteProgress(message.progress);
      break;
    case "generation":
      countBattles(message.stats);
      tab.heard.push(message.stats);
      tab.flushTimer ??= setTimeout(flush, LITE_FLUSH_MS);
      break;
    case "networks": {
      tab.networks = message.slots;
      if (message.request !== undefined) {
        tab.waiting.get(message.request)?.(message.slots);
        tab.waiting.delete(message.request);
      }
      if ($lite.getValue().training === "running" && deps.now() - tab.savedAt >= SAVE_EVERY_MS) saveLite();
      break;
    }
    case "best": {
      // a better one kept at once (a reload, a crash or a closed tab no longer loses it); a tie (the lead takes the
      // newer networks: at a plateau, every evaluation) waits for the next save, or the page would save at each one
      const before = tab.best;
      const better = !before || before.key !== message.best.key || message.best.wins / Math.max(1, message.best.maps) > before.wins / Math.max(1, before.maps);
      setBest(message.best);
      if (better) saveLite();
      break;
    }
    case "paused": {
      tab.networks = message.slots;
      flush();
      reportBattles();
      connectBattles(0); // the cores are free again
      handleLiteProgress(null);
      if (message.finished) {
        handleLiteTraining("paused");
        handleLiteNotice(`Paused at generation ${message.generation}, as asked.`);
        const last = $lite.getValue().history.at(-1);
        void tellAgent({
          kind: "lite",
          text: `Lite: paused at generation ${message.generation}, as asked${last ? ` (evaluation ${last.evalReward.toFixed(1)}, won ${last.wins}/${last.maps})` : ""}`,
          data: { finished: true, generation: message.generation, last },
        });
      }
      saveLite();
      break;
    }
    case "error":
      flush();
      connectBattles(0);
      handleLiteProgress(null);
      handleLiteFailed(`Training stopped: ${message.message}`);
      void tellAgent({ kind: "lite", text: `Lite: training stopped (${message.message})`, data: { finished: false, error: message.message } });
      break;
  }
}

function listen(lead: LeadWorker) {
  lead.onmessage = (event) => heard(event.data);
  lead.onerror = (event) => handleLiteFailed(`The training's worker failed: ${event.message || "it could not start"}`);
}

const readCopy = (sim: LiteSim) => {
  const raw = (() => {
    try {
      return deps.storage()?.getItem(storageKeyOf(sim)) ?? null;
    } catch {
      return null;
    }
  })();
  const saved = raw ? safeJson(raw) : null;
  return saved === null ? null : LiteSaveSchema.safeParse(saved);
};

/**
 * The page opens on a simulator (#733: Armata Sim or Lite Sim): picks up this browser's networks for it (or fresh
 * ones) and its cores, starts the lead, a battle to watch. Lite Sim, the first time, starts from Armata Sim's copy.
 */
export function openLite(sim: LiteSim = "armata"): void {
  if (tab.open) {
    // a copy of this module reloaded in the tab (hot reload): the same workers, their news comes here now
    if (tab.lead) listen(tab.lead);
    if (tab.sim !== sim) switchLiteSim(sim);
    return;
  }
  tab.sim = sim;
  let parsed = readCopy(sim);
  let from: string | null = null;
  if (sim === "lite" && parsed === null) {
    // Lite Sim's first time here: Armata Sim's networks and settings, to try them on the quick simulator
    const armata = readCopy("armata");
    if (armata?.success) {
      parsed = armata;
      from = `Lite Sim starts from Armata Sim's networks and settings (generation ${armata.data.generation}); it keeps its own copy from now on.`;
    }
  }
  if (parsed?.success) {
    const save = onSim(parsed.data);
    handleLiteRestored(save, from ?? (save.generation > 0 ? `Picked up at generation ${save.generation}, as this browser kept it.` : null));
    tab.networks = fitted(save.config, save.slots);
    // (Armata Sim's best, judged on Armata, isn't Lite Sim's)
    setBest(from === null ? keptBest(save) : null);
  } else {
    handleLiteReset("");
    handleLiteNotice(parsed ? "This browser's copy couldn't be read: fresh networks." : null);
    handleLiteSettings({ ...$lite.getValue().config, sim }, $lite.getValue().rewards);
    tab.networks = fitted($lite.getValue().config);
    setBest(null);
  }
  const kept = Number(
    (() => {
      try {
        return deps.storage()?.getItem(LITE_CORES_KEY) ?? "";
      } catch {
        return "";
      }
    })(),
  );
  const max = coresAllowed();
  // all but one by default (the page and the 3D view keep one), at most 16
  handleLiteCores(Number.isInteger(kept) && kept >= 1 ? Math.min(kept, max) : Math.max(1, Math.min(16, max - 1)), max);
  try {
    tab.lead = deps.spawnLead();
  } catch (error) {
    handleLiteFailed(`The training's worker couldn't start here: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  listen(tab.lead);
  tab.open = true;
  // the battles counted since the last report go as the page closes or reloads (no cleanup runs then)
  if (typeof window !== "undefined") window.addEventListener("pagehide", reportBattles);
  tab.savedAt = deps.now();
  handleLiteTraining("idle");
  initLead(tab.networks);
  // the battle's sounds, as this browser was told (on unless "off")
  const sound = (() => {
    try {
      return deps.storage()?.getItem(LITE_SOUND_KEY) ?? null;
    } catch {
      return null;
    }
  })();
  handleLiteWatch({ sound: sound !== "off" });
  // the battle on screen: a worker of its own, Armata's engine loaded once
  try {
    tab.watcher = deps.spawnBattle();
    tab.watcher.onmessage = (event) => watched(event.data);
    tab.watcher.onerror = (event) => handleLiteWatch({ problem: `The battle's worker failed: ${event.message || "no reason given"}`, loading: null });
    if ($lite.getValue().config.sim !== "lite") tab.watcher.postMessage({ type: "init" });
  } catch (error) {
    handleLiteWatch({ problem: `The battle's worker couldn't start: ${problemOf(error)}`, loading: null });
  }
  newLiteWatchBattle(false);
}

/**
 * The other simulator (#733): this one's networks kept in this browser, its training stopped; the other's copy picked
 * up (or, Lite Sim's first time, Armata Sim's networks) with a lead and workers of its own.
 */
export function switchLiteSim(sim: LiteSim): void {
  if (!tab.open) {
    tab.sim = sim;
    return;
  }
  if (tab.sim === sim) return;
  closeLite();
  openLite(sim);
}

/** The simulator this tab trains on. */
export const liteSim = (): LiteSim => tab.sim;

/** The page closes: keeps the networks in this browser, stops the training and its workers. */
export function closeLite(): void {
  if (!tab.open) return;
  flush();
  reportBattles();
  if (typeof window !== "undefined") window.removeEventListener("pagehide", reportBattles);
  saveLite();
  for (const worker of tab.battles) worker.terminate();
  tab.battles = [];
  tab.lead?.terminate();
  tab.lead = null;
  tab.watcher?.terminate();
  tab.watcher = null;
  tab.open = false;
  tab.watch = null;
  tab.against = null;
  handleLiteAgainst({ choice: "training", saveId: null, name: null, busy: false });
  tab.west = null;
  handleLiteWest({ saveId: null, name: null, generation: null, busy: false });
  for (const resolve of tab.waiting.values()) resolve(tab.networks);
  tab.waiting.clear();
  handleLiteTraining("idle");
}

// —— training ——

/** Trains: `runFor` generations more, then pauses by itself (0: until Pause). */
export function startLiteTraining(): void {
  if (!tab.open || $lite.getValue().training === "running") return;
  const { runFor, generation, cores } = $lite.getValue();
  connectBattles(cores);
  toLead({ type: "run", generations: runFor > 0 ? runFor : null });
  handleLiteTraining("running", runFor > 0 ? generation + runFor : null);
  handleLiteNotice(null);
}

/** How many generations "Train" / "Go on" plays (0: until Pause); from the next start. */
export function setLiteRunFor(generations: number): void {
  if (Number.isInteger(generations) && generations >= 0 && generations <= 100_000) handleLiteRunFor(generations);
  else handleLiteNotice("A whole number of generations, 0 for until Pause");
}

/** Stops once the generation under way is in (a fraction of a second); the lead then sends the networks. */
export function pauseLiteTraining(): void {
  toLead({ type: "pause" });
  handleLiteTraining("paused");
}

/** The cores the battles are shared over (one worker each), at once (a battle under way is handed over). */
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
  if ($lite.getValue().training === "running") connectBattles(count);
  return null;
}

/** New networks for every unit; the chart starts again. */
export function resetLiteTraining(): void {
  handleLiteReset("Fresh networks: generation 0.");
  tab.networks = fitted($lite.getValue().config);
  setBest(null);
  initLead(tab.networks);
  saveLite();
  newLiteWatchBattle(false);
}

const sameShape = (a: LiteConfig, b: LiteConfig) => a.hidden === b.hidden;

/**
 * New settings (null, or what's wrong with them). Population, σ, learning rate, battle length, opponent, East's level
 * and the maps apply from the next generation; a new hidden size starts every network afresh.
 */
export function updateLiteConfig(patch: Partial<Omit<LiteConfig, "blue">> & { blue?: Partial<LiteConfig["blue"]> }): string | null {
  const { config, rewards } = $lite.getValue();
  // (the simulator is the page's: Armata Sim or Lite Sim, not a setting)
  const parsed = LiteConfigSchema.safeParse({ ...config, ...patch, blue: { ...config.blue, ...patch.blue }, sim: tab.sim });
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
    toLead({ type: "tune", config: plain(next), rewards: plain(rewards) });
    // #772: the evaluation "as in training" follows the opponent (the Sentinel's training is evaluated against it)
    if (next.opponent !== config.opponent) sendAgainst();
    if (next.pool.join() !== config.pool.join() || next.opponent !== config.opponent) void loadPool();
    const battleChanged =
      (["duration", "opponent", "difficulty", "maps", "sameMap", "mapSeed", "funding", "mapSize", "zones"] as const).some((key) => next[key] !== config[key]) ||
      next.pool.join() !== config.pool.join() ||
      JSON.stringify(next.drill) !== JSON.stringify(config.drill) ||
      // #947: another army list, another army (and its map) on screen
      next.armies.join() !== config.armies.join();
    if (battleChanged) newLiteWatchBattle(false);
    return null;
  }
  if (next.hidden !== config.hidden) {
    handleLiteReset(`A hidden layer of ${next.hidden}: fresh networks.`);
    tab.networks = fitted(next);
    setBest(null);
    initLead(tab.networks);
  } else {
    // the lead reshapes its own (the latest) and sends them; meanwhile the page's copy, reshaped the same way
    tab.networks = fitted(next, tab.networks);
    if (tab.best && !fits(next, tab.best.slots)) setBest(null);
    initLead(null, true);
  }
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
  toLead({ type: "tune", config: plain(config), rewards: plain(parsed.data) });
  return null;
}

/**
 * #733, a kind's own unit reward (`null`, or the shared weight itself: back to the shared one): its units are paid by it
 * from the next generation on.
 */
export function setLiteKindReward(kind: UnitKind, key: UnitRewardKey, value: number | null): string | null {
  const { rewards } = $lite.getValue();
  return updateLiteRewards({ byKind: withOverride(rewards.byKind ? plain(rewards.byKind) : undefined, kind, key, value, rewards[key]) });
}

/** #733: a kind back to the shared unit rewards. */
export function clearLiteKindRewards(kind: UnitKind): string | null {
  const before = $lite.getValue().rewards.byKind;
  const byKind = before ? plain(before) : {};
  delete byKind[kind];
  return updateLiteRewards({ byKind });
}

/** Keeps the networks, the settings and the chart in this browser's storage. */
export function saveLite(): void {
  if (!tab.open) return;
  tab.savedAt = deps.now();
  const storage = deps.storage();
  if (!storage) return;
  try {
    storage.setItem(storageKeyOf(tab.sim), JSON.stringify(snapshot()));
    handleLiteSaved(Date.now());
  } catch {
    handleLiteNotice("This browser wouldn't keep the networks (storage full or blocked): Export them to a file.");
  }
}

/** The networks as the lead has them now (its last ones if it doesn't answer within 2 s). */
function latestNetworks(): Promise<SavedSlot[]> {
  if (!tab.lead) return Promise.resolve(tab.networks);
  tab.requests += 1;
  const request = tab.requests;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      tab.waiting.delete(request);
      resolve(tab.networks);
    }, 2000);
    tab.waiting.set(request, (slots) => {
      clearTimeout(timer);
      resolve(slots);
    });
    toLead({ type: "networks", request });
  });
}

/** Downloads the networks (as they are this moment), settings and chart as a file. */
export async function exportLite(): Promise<void> {
  await latestNetworks();
  flush();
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
  restoreLite(parsed.data, `Loaded ${file.name}: generation ${parsed.data.generation}.`);
}

function restoreLite(loaded: LiteSave, notice: string) {
  const save = onSim(loaded);
  handleLiteRestored(save, notice);
  tab.networks = fitted(save.config, save.slots);
  setBest(keptBest(save));
  initLead(tab.networks);
  saveLite();
  newLiteWatchBattle(false);
}

/** A save's best networks, when they fit its settings (else none: the next evaluation is the best). */
const keptBest = (save: LiteSave): SavedBest | null => (save.best && fits(save.config, save.best.slots) ? save.best : null);

/**
 * The best networks kept back in place of these (a training under way goes on from them); null, or why not. The
 * generations and the chart go on: the next evaluation judges them again.
 */
export function backToLiteBest(): string | null {
  const best = tab.best;
  const problem = !tab.open ? "/training isn't open" : !best ? "No best networks kept yet: an evaluation finds them" : !fits($lite.getValue().config, best.slots) ? "The best networks kept don't fit these settings" : null;
  if (problem || !best) {
    handleLiteNotice(problem);
    return problem;
  }
  tab.networks = best.slots.map((slot) => ({ kind: slot.kind, params: slot.params.slice() }));
  initLead(tab.networks);
  handleLiteNotice(`Back to generation ${best.generation}'s networks (${best.wins}/${best.maps} maps).`);
  saveLite();
  newLiteWatchBattle(false);
  return null;
}

// —— saved on the server (#474): the same save, kept under a name, for any computer of this person ——

const problemOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Reads this person's saves on the server (the list: names, generations, no networks). */
/** Reads the saves kept on the server again; resolves to what went wrong, or null. */
export async function refreshLiteServerSaves(): Promise<string | null> {
  handleLiteServerSaves({ serverBusy: "list" });
  try {
    const { networks } = await deps.api().list();
    handleLiteServerSaves({ serverSaves: networks, serverBusy: null });
    return null;
  } catch (error) {
    handleLiteServerSaves({ serverBusy: null });
    const problem = `The saved networks couldn't be read: ${problemOf(error)}`;
    handleLiteNotice(problem);
    return problem;
  }
}

/** Saves the networks as they are this moment (with the settings and the chart) on the server, under `name`. */
export async function saveLiteToServer(name: string): Promise<boolean> {
  const trimmed = name.trim();
  if (!trimmed) {
    handleLiteNotice("Give the save a name.");
    return false;
  }
  handleLiteServerSaves({ serverBusy: "save" });
  try {
    await latestNetworks();
    flush();
    const { network } = await deps.api().save(trimmed, plain(snapshot()));
    handleLiteServerSaves({ serverSaves: [network, ...($lite.getValue().serverSaves ?? [])], serverBusy: null });
    handleLiteNotice(`Saved “${network.name}” (generation ${network.generation}) on the server.`);
    return true;
  } catch (error) {
    handleLiteServerSaves({ serverBusy: null });
    handleLiteNotice(`Not saved: ${problemOf(error)}`);
    return false;
  }
}

/** Puts a save from the server in place of these networks, settings and chart (as Import does). */
export async function loadLiteFromServer(id: string): Promise<void> {
  handleLiteServerSaves({ serverBusy: "load" });
  try {
    const { network, save } = await deps.api().load(id);
    if ($lite.getValue().training === "running") pauseLiteTraining();
    handleLiteServerSaves({ serverBusy: null });
    restoreLite(save, `Loaded “${network.name}”: generation ${network.generation}.`);
  } catch (error) {
    handleLiteServerSaves({ serverBusy: null });
    handleLiteNotice(`Not loaded: ${problemOf(error)}`);
  }
}

export async function deleteLiteServerSave(id: string): Promise<void> {
  handleLiteServerSaves({ serverBusy: "delete" });
  try {
    await deps.api().remove(id);
    handleLiteServerSaves({ serverSaves: ($lite.getValue().serverSaves ?? []).filter((save) => save.id !== id), serverBusy: null });
  } catch (error) {
    handleLiteServerSaves({ serverBusy: null });
    handleLiteNotice(`Not deleted: ${problemOf(error)}`);
  }
}

/** #667 (admins): shows this save on the home page's battle (the one shown before stops), or stops showing it. */
export async function setLiteServerSaveHome(id: string, home: boolean): Promise<void> {
  handleLiteServerSaves({ serverBusy: "home" });
  try {
    const { network } = await deps.api().setHome(id, home);
    // #669: beside the others shown (the home page's battle picks two of them)
    const saves = ($lite.getValue().serverSaves ?? []).map((save) => (save.id === id ? network : save));
    handleLiteServerSaves({ serverSaves: saves, serverBusy: null });
    handleLiteNotice(home ? `“${network.name}” is on the home page now: its battle picks two of those shown.` : `“${network.name}” is off the home page.`);
  } catch (error) {
    handleLiteServerSaves({ serverBusy: null });
    handleLiteNotice(`Not changed: ${problemOf(error)}`);
  }
}

/**
 * Who red is in the battle shown (the evaluation stays as in training, `sendAgainst`): "training" (the training's
 * opponent), "rules", "mirror" (blue's networks as they are now), `script:<name>` (#931: one of our scripts; "script": the
 * Sentinel), or `save:<id>`
 * (networks saved on the server, fitted to these settings: the n-th of each kind, a fresh one where none fits).
 */
export async function setLiteAgainst(choice: string): Promise<void> {
  // #931: "script:<name>", one of our scripts ("script": the Sentinel)
  const script = choice === "script" ? "sentinel" : choice.startsWith("script:") ? choice.slice("script:".length) : null;
  if (script !== null && !isLiteScript(script)) {
    handleLiteNotice(`Not an opponent: ${choice}`);
    return;
  }
  if (choice === "training" || choice === "rules" || choice === "mirror" || script !== null) {
    tab.against = null;
    handleLiteAgainst(script !== null ? { choice: "script", script, saveId: null, name: null, busy: false } : { choice: choice as "training" | "rules" | "mirror", saveId: null, name: null, busy: false });
    handleLiteNotice(null);
    newLiteWatchBattle(false);
    return;
  }
  const id = choice.startsWith("save:") ? choice.slice("save:".length) : "";
  if (!id) {
    handleLiteNotice(`Not an opponent: ${choice}`);
    return;
  }
  handleLiteAgainst({ busy: true });
  try {
    const { network, save } = await deps.api().load(id);
    tab.against = save.slots;
    const { fitted, of } = rivalsFrom(plain($lite.getValue().config), save.slots, ARMATA_LAYOUT);
    handleLiteAgainst({ choice: "save", saveId: id, name: network.name, busy: false });
    handleLiteNotice(
      `East plays “${network.name}” (generation ${network.generation}) in the battle shown${fitted < of ? `: ${fitted} of the ${of} networks these settings need fit, the others start fresh` : ""}.`,
    );
    newLiteWatchBattle(false);
  } catch (error) {
    handleLiteAgainst({ busy: false });
    handleLiteNotice(`Not loaded: ${problemOf(error)}`);
  }
}

/**
 * #733, who West is in the battle on screen: "training" (the training's networks as they are) or `save:<id>` (networks
 * saved on the server, fitted to these settings as East's are). The training and its evaluation play their own.
 */
export async function setLiteWest(choice: string): Promise<void> {
  if (choice === "training") {
    tab.west = null;
    handleLiteWest({ saveId: null, name: null, generation: null, busy: false });
    handleLiteNotice(null);
    newLiteWatchBattle(false);
    return;
  }
  const id = choice.startsWith("save:") ? choice.slice("save:".length) : "";
  if (!id) {
    handleLiteNotice(`Not a network for West: ${choice}`);
    return;
  }
  handleLiteWest({ busy: true });
  try {
    const { network, save } = await deps.api().load(id);
    tab.west = save.slots;
    const { fitted, of } = rivalsFrom(plain($lite.getValue().config), save.slots, ARMATA_LAYOUT);
    handleLiteWest({ saveId: id, name: network.name, generation: network.generation, busy: false });
    handleLiteNotice(
      `West plays “${network.name}” (generation ${network.generation}) in the battle shown${fitted < of ? `: ${fitted} of the ${of} networks these settings need fit, the others start fresh` : ""}. The training goes on with its own.`,
    );
    newLiteWatchBattle(false);
  } catch (error) {
    handleLiteWest({ busy: false });
    handleLiteNotice(`Not loaded: ${problemOf(error)}`);
  }
}

// —— the bridge (#469): an agent drives this page ——

/** West in the battle on screen, as the bridge reports it: null for the training's networks, else the save's name. */
function westOf(): { saveId: string; name: string | null; generation: number | null } | null {
  const { west } = $lite.getValue();
  return west.saveId ? { saveId: west.saveId, name: west.name, generation: west.generation } : null;
}

/** What the agent reads of this page: the training, its settings, the last generations (`history` of them). */
export function liteBridgeState(history = 5) {
  flush();
  const state = $lite.getValue();
  return {
    open: tab.open,
    training: state.training,
    generation: state.generation,
    runFor: state.runFor,
    runUntil: state.runUntil,
    // the best networks kept (back to them: `best`)
    best: state.best,
    cores: state.cores,
    coresMax: state.coresMax,
    engine: state.config.sim,
    // West in the battle on screen (#733): null, the training's networks; else the save chosen on the battle card
    west: westOf(),
    config: plain(state.config),
    rewards: plain(state.rewards),
    last: plain(state.history.slice(-Math.max(0, history))),
    watch: plain(state.watch),
    // why a training stopped that wasn't asked to (the page's error), and what it last told the person
    error: state.error,
    notice: state.notice,
  };
}

export type LiteBridgeCommand =
  | { do: "state"; history?: number }
  | { do: "train"; generations?: number }
  | { do: "pause" }
  | { do: "reset" }
  /** #474: the save Export writes (networks, settings, chart), and one put back as Import does */
  | { do: "export" }
  | { do: "import"; save: unknown }
  /** the best networks kept, back in place of these */
  | { do: "best" }
  | { do: "set"; config?: Record<string, unknown>; rewards?: Record<string, unknown>; cores?: number; runFor?: number }
  /** #733: the battle on screen, every `every` seconds of it (`map`: a new battle on that map first, with the latest networks) */
  | { do: "watch"; map?: number; every?: number }
  /** #733: the networks saved on the server; who fights on each side of the battle on screen (the battle card's choices) */
  | { do: "saves" }
  | { do: "sides"; west?: string; east?: string };

/** An agent's command for this page (the bridge's `lite`): its answer, or an error to send back. */
export function liteCommand(command: LiteBridgeCommand): unknown {
  if (!tab.open) throw new Error("/training isn't open in this tab: its training runs only there");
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
    case "export":
      return latestNetworks().then(() => {
        flush();
        return plain(snapshot());
      });
    case "import": {
      const parsed = LiteSaveSchema.safeParse(command.save);
      if (!parsed.success) throw new Error(`Not a lite save (${parsed.error.issues[0]?.path.join(".") || "its shape"})`);
      restoreLite(parsed.data, `The agent put back generation ${parsed.data.generation}'s networks and settings.`);
      return liteBridgeState(0);
    }
    case "best": {
      const problem = backToLiteBest();
      if (problem) throw new Error(problem);
      return liteBridgeState(0);
    }
    case "saves":
      return refreshLiteServerSaves().then((problem) => {
        if (problem) throw new Error(problem);
        return { saves: ($lite.getValue().serverSaves ?? []).map((save) => ({ id: save.id, name: save.name, generation: save.generation })) };
      });
    case "sides":
      // each side's choice must take, or the agent hears why (a battle studied as a save's must be the save's)
      return (async () => {
        if (command.west !== undefined) {
          await setLiteWest(command.west);
          const { west, notice } = $lite.getValue();
          if ((west.saveId ? `save:${west.saveId}` : "training") !== command.west) throw new Error(`West not changed: ${notice ?? command.west}`);
        }
        if (command.east !== undefined) {
          await setLiteAgainst(command.east);
          const { against, notice } = $lite.getValue();
          const now = against.choice === "save" ? `save:${against.saveId}` : against.choice === "script" ? `script:${against.script}` : against.choice;
          if (now !== (command.east === "script" ? "script:sentinel" : command.east)) {
            throw new Error(`East not changed: ${notice ?? command.east}${command.west !== undefined ? ` (West was: ${command.west})` : ""}`);
          }
        }
        const { against, notice, watch } = $lite.getValue();
        return { west: westOf(), east: plain(against), notice, battle: watch.battle };
      })();
    case "watch":
      if (command.map !== undefined) {
        newLiteWatchBattle(false, command.map);
        return { battle: $lite.getValue().watch.battle, mapSeed: command.map, started: true };
      }
      return liteWatchReport(command.every ?? 10);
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

// —— the battle on screen (#733: Armata's, played by a worker of its own and shown as its frames come) ——

/** The battle on screen: its map (null until the worker has it), its frames so far and the kills. */
export const liteWatchScene = (): BattleScene | null => tab.watch?.scene ?? null;
export const liteWatchFrames = (): WatchFrame[] => tab.watch?.frames ?? [];
export const liteWatchKills = (): BattleKill[] => tab.watch?.kills ?? [];

function publishWatch(force = false) {
  const run = tab.watch;
  if (!run) return;
  const now = Date.now();
  if (!force && now - run.publishedAt < 200) return;
  run.publishedAt = now;
  const frame = run.frames.at(-1);
  const blue = frame?.sides.blue;
  const red = frame?.sides.red;
  const alive = (side: string) => frame?.units.filter((unit) => unit.side === side).length ?? 0;
  const zoneOwner = (id: string) => {
    const holder = frame?.holders[id] ?? null;
    return holder === "blue" || holder === "red" ? holder : null;
  };
  handleLiteWatch({
    time: frame?.fightingS ?? 0,
    duration: $lite.getValue().config.duration,
    score: { blue: frame?.scores.blue ?? 0, red: frame?.scores.red ?? 0 },
    zones: (blue?.zones ?? []).map((zone) => zoneOwner(zone.id)),
    alive: { blue: alive("blue"), red: alive("red") },
    over: run.done,
    cut: run.cut ?? null,
    credits: blue ? { blue: blue.credits, red: red?.credits ?? 0 } : null,
    bought: { blue: run.purchases.filter((each) => each.side === "blue").length, red: run.purchases.filter((each) => each.side === "red").length },
    frames: run.frames.length,
    ready: run.scene !== null,
    // loaded once its first second is played (the replay has something to show), or over without one
    ...(run.scene !== null && (run.frames.length > 0 || run.done) ? { loading: null } : {}),
    refused: blue?.refusals ?? {},
    // a new array only when the commander spoke (the card redraws then)
    ...(run.orders.length !== $lite.getValue().watch.orders.length ? { orders: run.orders.slice() } : {}),
    ...(run.notes.length !== $lite.getValue().watch.notes.length ? { notes: run.notes.slice() } : {}),
  });
}

/** The replay's frame on screen (#733: the Commander and Battle charts widgets follow it), in seconds of fighting. */
export function setLiteWatchShown(fightingS: number): void {
  if (Number.isFinite(fightingS) && fightingS !== $lite.getValue().watch.shown) handleLiteWatch({ shown: fightingS });
}

/** What came of the battle shown: its map, its frames (orders and purchases read from them), its end. */
function watched(message: FromArmataWorker) {
  const run = tab.watch;
  if (message.type === "error" && message.id === null) {
    handleLiteWatch({ problem: `Armata's engine couldn't start: ${message.message}`, loading: null });
    return;
  }
  if (message.type === "ready" || message.type === "played" || message.type === "progress" || !run || message.id !== run.id) return;
  switch (message.type) {
    case "scene":
      run.scene = message.scene;
      publishWatch(true);
      break;
    case "frames":
      for (const frame of message.frames) {
        const before = run.frames.at(-1);
        run.frames.push(frame);
        run.kills.push(...frame.kills);
        for (const [side, info] of Object.entries(frame.sides)) {
          if (side !== "blue" && side !== "red") continue;
          const was = before?.sides[side]?.bought;
          for (const kind of KINDS) for (let n = was?.[kind] ?? 0; n < info.bought[kind]; n += 1) run.purchases.push({ side, kind, time: frame.fightingS });
        }
        // the commander speaks every few seconds: its orders then (and what it bought), and why (#733)
        const blue = frame.sides.blue;
        if (blue?.notes?.length) run.notes.push(...blue.notes);
        const last = run.orders.at(-1);
        if (blue && frame.phase !== "preparation" && (!last || frame.fightingS - last.time >= COMMAND_EVERY_S - 0.01)) {
          // since the entry before: what took the field, what it resold, the counter it ordered
          const since = run.entryFrame?.sides.blue;
          const bought = KINDS.find((kind) => blue.bought[kind] > (since?.bought[kind] ?? 0)) ?? null;
          const resold = KINDS.find((kind) => (blue.resold?.[kind] ?? 0) > (since?.resold?.[kind] ?? 0)) ?? null;
          const counter = (blue.counters ?? []).slice(since?.counters?.length ?? 0).at(-1);
          run.orders.push({
            time: frame.fightingS,
            orders: blue.orders.map((order) => ({ zone: order.zone, stance: order.stance })),
            bought,
            credits: blue.credits,
            counters: counter ? `${counter.counters} (${counter.kind})` : null,
            resold,
          });
          run.entryFrame = frame;
        }
      }
      publishWatch();
      break;
    case "watched":
      run.done = true;
      run.cut = message.result.decided ? null : message.result.time;
      publishWatch(true);
      break;
    case "error":
      handleLiteWatch({ problem: `The battle shown stopped: ${message.message}`, loading: null });
      break;
  }
}

/** how long the end of a battle stays on screen before the next one (with the latest networks) */
export const LITE_NEXT_BATTLE_MS = 3000;

/**
 * The replay of battle `battle` reached its end: the next map, with the latest networks, a moment later, unless another
 * battle is on screen by then (Again, Next map, new settings).
 */
export function liteWatchEnded(battle: number): void {
  setTimeout(() => {
    if (tab.open && tab.watch?.id === battle) newLiteWatchBattle(true);
  }, LITE_NEXT_BATTLE_MS);
}

/** A battle with the networks as they are now: the next of the training's maps (`nextMap`), or this one again. */
export function newLiteWatchBattle(nextMap = true, seed?: number): void {
  const { config, rewards, watch: state } = $lite.getValue();
  const maps = Math.max(1, config.maps);
  // a map asked for (the bridge's `watch`: an evaluation map…), or the training's next, or this one again
  const mapSeed =
    seed !== undefined ? seed : config.sameMap ? config.mapSeed : nextMap ? (state.mapSeed % maps) + 1 : Math.min(Math.max(1, state.mapSeed), maps);
  // the networks as last heard (new settings not in yet: the page's copy reshaped)
  if (!fits(config, tab.networks)) tab.networks = fitted(config, tab.networks);
  const training = tab.networks.map((slot) => Float32Array.from(slot.params));
  const plainConfig = plain(config);
  // blue as chosen (#733): the training's networks, or a save's
  const brains = tab.west ? rivalsFrom(plainConfig, tab.west, ARMATA_LAYOUT).rivals : training;
  // red as chosen (as in training: the built-in AI, or blue's own networks under self-play)
  const { choice } = $lite.getValue().against;
  const next = tab.watches + 1;
  // a pool's training, as in training: its opponents in turn, a battle each
  const pooled =
    choice === "training" && plainConfig.opponent === "pool"
      ? (() => {
          const rivalsByEntry = poolRivalsOf(plainConfig);
          const opponents = poolOf(plainConfig, rivalsByEntry);
          return poolJob(opponents[next % opponents.length]!, { brains, mapSeed, seed: mapSeed }, rivalsByEntry);
        })()
      : null;
  // #772: a script's rules (chosen, #931 the Sentinel or the Phalanx; or the training's opponent, the Sentinel)
  const rivalScript = pooled ? pooled.rivalScript : choice === "script" ? $lite.getValue().against.script : choice === "training" && plainConfig.opponent === "sentinel" ? ("sentinel" as const) : undefined;
  const rivals = pooled
    ? (pooled.rivals ?? null)
    : choice === "rules" || rivalScript
      ? null
      : choice === "mirror"
        ? training
        : choice === "save" && tab.against
          ? rivalsFrom(plainConfig, tab.against, ARMATA_LAYOUT).rivals
          : plainConfig.opponent === "self"
            ? training
            : null;
  if (tab.watch && tab.watcher) tab.watcher.postMessage({ type: "unwatch", id: tab.watch.id });
  tab.watches += 1;
  const id = tab.watches;
  tab.watch = { id, mapSeed, scene: null, frames: [], kills: [], done: false, orders: [], notes: [], purchases: [], publishedAt: 0, brains, hidden: plainConfig.hidden, opponent: pooled?.opponent ?? null };
  handleLiteWatch({ mapSeed, orders: [], notes: [], shown: 0, problem: null, frames: 0, ready: false, over: false, cut: null, generation: $lite.getValue().generation, battle: id, loading: "map", loadingSince: Date.now() });
  publishWatch(true);
  const watcher = tab.watcher;
  if (!watcher) return;
  // #945: West's army on this map, as training plays it
  const army = armyOf(plainConfig, mapSeed);
  const ref: MapRef = { seed: mapSeed, difficulty: pooled?.difficulty ?? plainConfig.difficulty, duel: rivals !== null || !!rivalScript, size: plainConfig.mapSize, ...(army !== "us" ? { army } : {}) };
  deps.loadMap(ref).then(
    (map) => {
      if (tab.watch?.id !== id) return;
      handleLiteWatch({ loading: "engine", loadingSince: Date.now() });
      watcher.postMessage({ type: "watch", id, config: plainConfig, rewards: plain(rewards), job: { brains, mapSeed, seed: mapSeed, rivals, ...(rivalScript ? { rivalScript } : {}) }, map, mapKey: mapKeyOf(ref) });
    },
    (error: unknown) => {
      if (tab.watch?.id === id) handleLiteWatch({ problem: `The map ${mapSeed} couldn't be had: ${problemOf(error)}`, loading: null });
    },
  );
}

/**
 * #733, the battle on screen for an agent to study (the bridge's `lite watch`): a line every `every` seconds of it,
 * each unit where it stands (its side, kind, place, health, ammunition; West's: what its network chose, East's: what it
 * aims at), each side's money and fills, West's orders by kind; the kills, the purchases, the orders Armata refused.
 */
export function liteWatchReport(every = 10) {
  const run = tab.watch;
  const state = $lite.getValue().watch;
  if (!run) return { battle: null };
  const short = (kind: string) => kind.replace(/^(us|eastern|europe)_/, "").slice(0, 28);
  const timeline: unknown[] = [];
  let next = 0;
  for (const frame of run.frames) {
    if (frame.timeS < next && frame !== run.frames.at(-1)) continue;
    next = frame.timeS + Math.max(1, every);
    const blue = frame.sides.blue;
    timeline.push({
      t: frame.fightingS,
      phase: frame.phase,
      score: frame.scores,
      holders: frame.holders,
      ledgers: frame.ledgers,
      orders: blue ? Object.fromEntries(KINDS.map((kind, k) => [kind, { zone: blue.zones[blue.orders[k]!.zone]?.id ?? blue.orders[k]!.zone, stance: Math.round(blue.orders[k]!.stance * 100) / 100 }])) : null,
      units: frame.units.map((unit) => {
        const own = frame.sides[unit.side]?.units[unit.id];
        return [
          unit.side,
          unit.id,
          own?.kind ?? short(unit.kind),
          Math.round(unit.x),
          Math.round(unit.y),
          Math.round(unit.health),
          unit.ammo ?? null,
          own?.intent ?? null,
          (unit.targets ?? []).map((target) => (target.kind === "unit" ? `${target.side}:${target.id}` : target.kind)),
        ];
      }),
    });
  }
  return {
    battle: state.battle,
    mapSeed: run.mapSeed,
    generation: state.generation,
    // a pool's training: the opponent East was (its entry)
    opponent: run.opponent ?? null,
    // who played West (#733): null, the training's networks (of `generation`); else the save chosen on the battle card
    west: westOf(),
    over: run.done,
    ready: run.scene !== null,
    problem: state.problem,
    frames: run.frames.length,
    columns: ["side", "id", "kind", "x", "y", "health", "ammo", "chose", "aims at"],
    zones: run.scene?.objectives.map((objective) => ({ id: objective.id, at: objective.center })) ?? [],
    entries: run.scene?.entries ?? [],
    kills: run.kills.map((kill) => ({ t: kill.timeS, victim: `${kill.victim.side}:${kill.victim.id}:${short(kill.victim.kind)}`, killer: kill.killer ? `${kill.killer.side}:${kill.killer.id}:${short(kill.killer.kind)}` : null })),
    purchases: run.purchases,
    orders: run.orders,
    refused: state.refused,
    timeline,
  };
}

// —— one unit's network ——

/** Shows this blue kind's network (and rings its units on the field), or the commander's (the last slot). */
export function selectLiteUnit(slot: number): void {
  const slots = ARMATA_LAYOUT.slotKinds($lite.getValue().config).length;
  if (Number.isInteger(slot) && slot >= 0 && slot < slots) handleLiteSelected(slot);
}

export interface LiteNetworkView {
  kind: SlotKind | UnitKind;
  /** the kind whose network it is (null: the commander's) */
  unitKind: UnitKind | null;
  /** its inputs' and outputs' names */
  features: readonly string[];
  outputs: readonly string[];
  /** blue's orders now, by kind (`KINDS`' order) */
  orders: KindOrder[];
  /** the zones, left to right as blue faces East: their objectives' ids */
  zones: string[];
  hidden: number;
  /** its weights, as in `brain.ts` (input → hidden, then hidden + bias → output) */
  params: Float32Array;
  alive: boolean;
  aboard: boolean;
  /** the unit shown (its id in the battle), and how many of its kind are on the field */
  unitId: number | null;
  count: number;
  /** what the unit chose at its last decision (go, engage, hold, back, ride) */
  intent: string | null;
  /** what it saw at its last decision in the battle on screen, its hidden layer and what it decided (null: none of its kind on the field) */
  activity: { input: Float32Array; hidden: Float32Array; output: Float32Array } | null;
  /** #470: the credits and purchases in the battle on screen */
  economy: LiteEconomyView | null;
}

/** Each side's credits now, its income, its units on the field (of `cap`), what it bought (by kind, and in order). */
export interface LiteEconomyView {
  cap: number;
  /** red's (null: the built-in AI's, which this side doesn't see) */
  sides: { blue: LiteSideEconomy; red: LiteSideEconomy | null };
  /** every purchase so far, oldest first */
  bought: { side: Side; kind: UnitKind; time: number }[];
  /** the commander's view only: what it would buy now (null: it saves, or can't), and its "spend" output */
  wants: { kind: UnitKind | null; spend: number } | null;
}
export interface LiteSideEconomy {
  credits: number;
  /** credits a minute now */
  income: number;
  fielded: number;
  byKind: Record<UnitKind, number>;
}

const sideEconomy = (side: WatchSide): LiteSideEconomy => ({ credits: side.credits, income: side.incomePerMinute ?? 0, fielded: side.fielded, byKind: { ...side.bought } });

function economyOf(run: WatchRun, frame: WatchFrame, commanderOutput: Float32Array | null): LiteEconomyView | null {
  const blue = frame.sides.blue;
  if (!blue) return null;
  const red = frame.sides.red;
  return {
    cap: blue.cap ?? 30,
    sides: { blue: sideEconomy(blue), red: red ? sideEconomy(red) : null },
    bought: run.purchases.slice(),
    // what it would buy now: the answer to a threat when it counters, else the kind furthest below its share of the army
    // it wants, counting those on the field
    wants: commanderOutput
      ? {
          kind:
            purchaseOf(
              commanderOutput,
              () => true,
              KINDS.map((kind) => frame.units.filter((unit) => unit.side === "blue" && blue.units[unit.id]?.kind === kind).length),
              blue.threats,
            )?.kind ?? null,
          spend: commanderOutput[SPEND_OUT]!,
        }
      : null,
  };
}

/** A blue kind's network (or its commander's) as it plays the battle on screen, with its last decision there. */
export function liteNetwork(slot: number): LiteNetworkView | null {
  const run = tab.watch;
  if (!run) return null;
  const params = run.brains[slot];
  if (!params) return null;
  const frame = run.frames.at(-1);
  const blue = frame?.sides.blue;
  const orders = blue?.orders.map((order) => ({ ...order })) ?? KINDS.map(() => ({ zone: 1, stance: 0 }));
  const zones = blue?.zones.map((zone) => zone.id) ?? [];
  const hiddenSize = run.hidden;
  const activityOf = (input: number[], outputs: number): LiteNetworkView["activity"] => {
    const values = Float32Array.from(input);
    const hidden = new Float32Array(hiddenSize);
    const output = new Float32Array(outputs);
    forward(params, hiddenSize, values, hidden, output);
    return { input: values, hidden, output };
  };
  if (slot === KINDS.length) {
    const activity = blue && blue.commander.input.length === ARMATA_COMMANDER_NET.inputs ? activityOf(blue.commander.input, ARMATA_COMMANDER_NET.outputs) : null;
    return {
      kind: "commander",
      unitKind: null,
      features: COMMANDER_FEATURES,
      outputs: COMMANDER_OUTPUT_NAMES,
      orders,
      zones,
      hidden: hiddenSize,
      params,
      alive: true,
      aboard: false,
      unitId: null,
      count: 0,
      intent: null,
      activity,
      economy: frame ? economyOf(run, frame, activity?.output ?? null) : null,
    };
  }
  const kind = KINDS[slot]!;
  const onField = new Set(frame?.units.filter((unit) => unit.side === "blue").map((unit) => unit.id) ?? []);
  const units = Object.entries(blue?.units ?? {})
    .filter(([id, unit]) => unit.kind === kind && onField.has(Number(id)))
    .sort((a, b) => Number(a[0]) - Number(b[0]));
  const shown = units[0];
  const activity = shown && shown[1].input.length === ARMATA_UNIT_NET.inputs ? activityOf(shown[1].input, ARMATA_UNIT_NET.outputs) : null;
  return {
    kind,
    unitKind: kind,
    features: UNIT_FEATURES,
    outputs: UNIT_OUTPUTS,
    orders,
    zones,
    hidden: hiddenSize,
    params,
    alive: !!shown,
    aboard: shown ? shown[1].input[UNIT_FEATURES.indexOf("aboard")] === 1 : false,
    unitId: shown ? Number(shown[0]) : null,
    count: units.length,
    intent: shown?.[1].intent ?? null,
    activity,
    economy: frame ? economyOf(run, frame, null) : null,
  };
}

/** Under fog of war: the battle drawn as blue sees it, or everything. */
export function setLiteBlueView(blueView: boolean): void {
  handleLiteWatch({ blueView });
}

/** #474: each blue unit's order over it in the battle on screen, or not. */
export function setLiteShowOrders(showOrders: boolean): void {
  handleLiteWatch({ showOrders });
}

/** #470: where this browser keeps whether the battle on screen makes sounds ("on" / "off") */
export const LITE_SOUND_KEY = "armata_lite_sound";

/** The battle's sounds on or off (kept in this browser). */
export function setLiteSound(sound: boolean): void {
  handleLiteWatch({ sound });
  try {
    deps.storage()?.setItem(LITE_SOUND_KEY, sound ? "on" : "off");
  } catch {
    // storage blocked: the choice lasts as long as the page
  }
}
