import { $lite } from "@/store/subjects";
import {
  handleLiteAgainst,
  handleLiteCores,
  handleLiteEngine,
  handleLiteFailed,
  handleLiteGenerations,
  handleLiteNotice,
  handleLiteServerSaves,
  handleLiteReset,
  handleLiteRestored,
  handleLiteRunFor,
  handleLiteSaved,
  handleLiteSelected,
  handleLiteSettings,
  handleLiteTraining,
  handleLiteWatch,
} from "@/store/handlers/lite";
import { liteNetworksApiClient, type LiteNetworksApiClient } from "@/services/client/lite-networks-api-client";
import { tellAgent } from "@/store/actions/lab-bridge";
import { LITE_SAVE_VERSION, LiteConfigSchema, LiteSaveSchema, RewardWeightsSchema, type LiteSave } from "@/schemas/entities/lite";
import { FEATURES, features, forward, INPUTS, OUTPUT_NAMES, OUTPUTS, paramCount } from "@/lib/lite/brain";
import { BUY_OUTPUTS, COMMANDER_FEATURES, COMMANDER_NET, COMMANDER_OUTPUT_NAMES, commanderFeatures, commandsNow, purchaseOf } from "@/lib/lite/commander";
import { ECONOMY, incomePerMinute } from "@/lib/lite/economy";
import { seededRandom } from "@/lib/lite/map";
import type { FromLead, PortLike, ToBattleWorker, ToLead } from "@/lib/lite/protocol";
import type { LiteOrderEntry } from "@/store/types";
import { DT, fieldedCount, fieldedValue, type Order, type RewardWeights, type Shot, type World } from "@/lib/lite/sim";
import { createMatch, createSlots, rivalsFrom, saveSlots, shapeOf, slotKinds, type GenerationStats, type LiteConfig, type SavedSlot, type SlotKind } from "@/lib/lite/trainer";
import { changeAbilities, KINDS, type Abilities, type Side, type UnitKind } from "@/lib/lite/units";

/**
 * #469, the /lite page: a toy battle simulator whose blue units each learn their own network, all in this browser.
 * Nothing of the training runs on the page's thread: a lead worker (`lead.worker.ts`) holds the networks and updates
 * them, battle workers (`battle.worker.ts`, one per core it's given) play the battles it hands them straight, and the
 * page only connects them and hears the numbers (at most 4 times a second into $lite) and, now and then, the networks.
 * Those are kept in this browser's storage and in a file on Export. The battle on screen ("watch") is played here,
 * step by step, by the networks as they were when it began. The lab's bridge drives it too (`liteCommand`).
 */

/** A worker, as the page uses it (tests: an in-process stand-in). */
export interface LiteWorker<In, Out> {
  postMessage(message: In, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<Out>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}
export type LeadWorker = LiteWorker<ToLead, FromLead>;
export type BattleWorker = LiteWorker<ToBattleWorker, unknown>;

type SaveStorage = Pick<Storage, "getItem" | "setItem">;

export interface LiteDeps {
  /** #474: the server's saves */
  api: () => Pick<LiteNetworksApiClient, "list" | "save" | "load" | "remove" | "setHome">;
  spawnLead: () => LeadWorker;
  spawnBattle: () => BattleWorker;
  /** a channel between the lead and a battle worker */
  channel: () => { port1: PortLike; port2: PortLike };
  storage: () => SaveStorage | null;
  /** a seed for fresh networks */
  seed: () => number;
  download: (name: string, text: string) => void;
  /** this computer's cores */
  hardware: () => number;
  /** #470: whether this browser has WebGPU (the lead's worker plays the battles on the GPU then) */
  webgpu: () => boolean;
  now: () => number;
}

const browserDeps: LiteDeps = {
  spawnLead: () => new Worker(new URL("../../lib/lite/lead.worker.ts", import.meta.url), { type: "module", name: "armata-lite-lead" }) as unknown as LeadWorker,
  spawnBattle: () => new Worker(new URL("../../lib/lite/battle.worker.ts", import.meta.url), { type: "module", name: "armata-lite-battles" }) as unknown as BattleWorker,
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
  webgpu: () => typeof navigator !== "undefined" && "gpu" in navigator && Boolean((navigator as unknown as { gpu?: unknown }).gpu),
  now: () => Date.now(),
  api: () => liteNetworksApiClient,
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
/** #470: where this browser plays the battles ("gpu" or "cpu"; a choice for this computer, not part of a save) */
export const LITE_ENGINE_KEY = "armata_lite_engine";
/** How often the generations that came in reach $lite (the page redraws then: not at every one) */
export const LITE_FLUSH_MS = 250;
/** How often a running training's networks go to this browser's storage */
const SAVE_EVERY_MS = 30_000;
/** seconds the end of a battle stays on screen before the next one */
const WATCH_PAUSE_S = 3;
/** battle seconds a shot stays drawn */
const SHOT_S = 2;

interface WatchRun {
  match: ReturnType<typeof createMatch>;
  /** battle time not yet stepped */
  carry: number;
  /** real seconds since it ended */
  endedFor: number;
  shots: { shot: Shot; time: number }[];
  /** blue's commander's orders so far (published to $lite.watch.orders) */
  orders: LiteOrderEntry[];
  publishedAt: number;
  /** the networks playing it (blue's, by slot) and their hidden size */
  brains: Float32Array[];
  hidden: number;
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
  /** the save red plays in the evaluation and the battle shown (its networks as kept), when one is chosen */
  against: SavedSlot[] | null;
}
const tab: LiteTab = ((globalThis as typeof globalThis & { __armataLiteTab2?: LiteTab }).__armataLiteTab2 ??= {
  open: false,
  lead: null,
  battles: [],
  networks: [],
  heard: [],
  flushTimer: null,
  savedAt: 0,
  waiting: new Map(),
  requests: 0,
  epoch: 0,
  watch: null,
  against: null,
});

/** $lite's settings are proxies: the workers (and the battles) take plain copies. */
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Networks that fit these settings: the n-th of each kind kept from `saved` where its size fits, fresh otherwise. */
const fitted = (config: LiteConfig, saved?: SavedSlot[]) => saveSlots(createSlots(config, seededRandom(deps.seed()), saved));

const fits = (config: LiteConfig, slots: SavedSlot[]) => {
  const kinds = slotKinds(config);
  return slots.length === kinds.length && slots.every((slot, index) => slot.kind === kinds[index] && slot.params.length === paramCount(config.hidden, shapeOf(slot.kind)));
};

function snapshot(): LiteSave {
  const { config, rewards, generation, history } = $lite.getValue();
  return { version: LITE_SAVE_VERSION, config, rewards, generation, slots: tab.networks, history };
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
  toLead({ type: "init", epoch: tab.epoch, config: plain(config), rewards: plain(rewards), slots, keep, generation, seed: deps.seed() });
  sendAgainst();
}

/** Tells the lead who red is in the evaluation (the lead fits a save's networks to the settings itself). */
function sendAgainst() {
  const { choice } = $lite.getValue().against;
  toLead({ type: "against", against: choice === "mirror" ? "mirror" : choice === "save" && tab.against ? tab.against : null });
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
    worker.postMessage({ type: "port", port: port1 }, [port1 as unknown as Transferable]);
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
  if (message.type === "engine") {
    // where the battles are played (whatever the networks): the GPU's name, or why not there
    // (the choice stays: a GPU that couldn't start is tried again by the lead)
    handleLiteEngine({ engineActive: message.engine, engineLabel: message.label, engineNote: message.problem });
    if (message.problem) void tellAgent({ kind: "lite", text: `Lite: ${message.problem}`, data: { engine: message.engine, problem: message.problem } });
    return;
  }
  if (message.epoch !== tab.epoch) return; // about networks the page has replaced since
  switch (message.type) {
    case "generation":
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
    case "paused": {
      tab.networks = message.slots;
      flush();
      connectBattles(0); // the cores are free again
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
      handleLiteFailed(`Training stopped: ${message.message}`);
      void tellAgent({ kind: "lite", text: `Lite: training stopped (${message.message})`, data: { finished: false, error: message.message } });
      break;
  }
}

function listen(lead: LeadWorker) {
  lead.onmessage = (event) => heard(event.data);
  lead.onerror = (event) => handleLiteFailed(`The training's worker failed: ${event.message || "it could not start"}`);
}

/** The page opens: picks up this browser's networks (or fresh ones) and its cores, starts the lead, a battle to watch. */
export function openLite(): void {
  if (tab.open) {
    // a copy of this module reloaded in the tab (hot reload): the same workers, their news comes here now
    if (tab.lead) listen(tab.lead);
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
    handleLiteRestored(parsed.data, parsed.data.generation > 0 ? `Picked up at generation ${parsed.data.generation}, as this browser kept it.` : null);
    tab.networks = fitted(parsed.data.config, parsed.data.slots);
  } else {
    tab.networks = fitted($lite.getValue().config);
    if (parsed) handleLiteNotice("This browser's copy couldn't be read: fresh networks.");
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
  // the GPU when this browser has one, unless this browser was told otherwise
  const gpuAvailable = deps.webgpu();
  const chosen = (() => {
    try {
      return deps.storage()?.getItem(LITE_ENGINE_KEY) ?? null;
    } catch {
      return null;
    }
  })();
  const engine = gpuAvailable && chosen !== "cpu" ? "gpu" : "cpu";
  handleLiteEngine({ engine, engineActive: engine === "cpu" ? "cpu" : null, engineLabel: null, engineNote: gpuAvailable ? null : "This browser has no WebGPU: the battles are played on the CPU.", gpuAvailable });
  toLead({ type: "engine", engine });
  newLiteWatchBattle(false);
}

/** The page closes: keeps the networks in this browser, stops the training and its workers. */
export function closeLite(): void {
  if (!tab.open) return;
  flush();
  saveLite();
  for (const worker of tab.battles) worker.terminate();
  tab.battles = [];
  tab.lead?.terminate();
  tab.lead = null;
  tab.open = false;
  tab.watch = null;
  tab.against = null;
  handleLiteAgainst({ choice: "training", saveId: null, name: null, busy: false });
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
/** #470: the battles on the GPU (WebGPU) or on the CPU's cores, from the next batch (null, or why not). */
export function setLiteEngine(engine: "gpu" | "cpu"): string | null {
  if (engine === "gpu" && !$lite.getValue().gpuAvailable) {
    const problem = "This browser has no WebGPU: the battles stay on the CPU";
    handleLiteNotice(problem);
    return problem;
  }
  handleLiteEngine({ engine, engineActive: engine === "cpu" ? "cpu" : $lite.getValue().engineActive, engineNote: null });
  try {
    deps.storage()?.setItem(LITE_ENGINE_KEY, engine);
  } catch {
    // storage blocked: the choice lasts as long as the page
  }
  toLead({ type: "engine", engine });
  return null;
}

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
  initLead(tab.networks);
  saveLite();
  newLiteWatchBattle(false);
}

const sameShape = (a: LiteConfig, b: LiteConfig) => a.hidden === b.hidden && KINDS.every((kind) => a.blue[kind] === b.blue[kind]);

/**
 * New settings (null, or what's wrong with them). Population, σ, learning rate, battle length, opponent, map and fog
 * apply from the next generation; a new roster keeps each unit's network that still has a place (the n-th tank keeps
 * the n-th tank's), a new hidden size starts every network afresh.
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
    toLead({ type: "tune", config: plain(next), rewards: plain(rewards) });
    const unitsChanged = JSON.stringify(next.units) !== JSON.stringify(config.units);
    if (unitsChanged) saveLite();
    if (unitsChanged || next.duration !== config.duration || next.opponent !== config.opponent || next.fog !== config.fog) newLiteWatchBattle(false);
    return null;
  }
  if (next.hidden !== config.hidden) {
    handleLiteReset(`A hidden layer of ${next.hidden}: fresh networks.`);
    tab.networks = fitted(next);
    initLead(tab.networks);
  } else {
    // the lead reshapes its own (the latest) and sends them; meanwhile the page's copy, reshaped the same way
    tab.networks = fitted(next, tab.networks);
    initLead(null, true);
  }
  saveLite();
  newLiteWatchBattle(false);
  return null;
}

/**
 * #473: one kind's abilities in one army changed (`null`: back to its machine's), from the next generation on and in
 * the battle watched (null, or what's wrong with them).
 */
export function updateLiteUnits(army: Side, kind: UnitKind, change: Partial<Abilities> | null): string | null {
  return updateLiteConfig({ units: changeAbilities($lite.getValue().config.units, army, kind, change) });
}

/** #473: every machine as it was. */
export const resetLiteUnits = (): string | null => updateLiteConfig({ units: {} });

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

/** Keeps the networks, the settings and the chart in this browser's storage. */
export function saveLite(): void {
  if (!tab.open) return;
  tab.savedAt = deps.now();
  const storage = deps.storage();
  if (!storage) return;
  try {
    storage.setItem(LITE_STORAGE_KEY, JSON.stringify(snapshot()));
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

function restoreLite(save: LiteSave, notice: string) {
  handleLiteRestored(save, notice);
  tab.networks = fitted(save.config, save.slots);
  initLead(tab.networks);
  saveLite();
  newLiteWatchBattle(false);
}

// —— saved on the server (#474): the same save, kept under a name, for any computer of this person ——

const problemOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Reads this person's saves on the server (the list: names, generations, no networks). */
export async function refreshLiteServerSaves(): Promise<void> {
  handleLiteServerSaves({ serverBusy: "list" });
  try {
    const { networks } = await deps.api().list();
    handleLiteServerSaves({ serverSaves: networks, serverBusy: null });
  } catch (error) {
    handleLiteServerSaves({ serverBusy: null });
    handleLiteNotice(`The saved networks couldn't be read: ${problemOf(error)}`);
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
 * Who red is in the evaluation and the battle shown: "training" (the evaluation against East's rules, the battle
 * shown against the training's opponent), "rules", "mirror" (blue's networks as they are now), or `save:<id>`
 * (networks saved on the server, fitted to these settings: the n-th of each kind, a fresh one where none fits).
 */
export async function setLiteAgainst(choice: string): Promise<void> {
  if (choice === "training" || choice === "rules" || choice === "mirror") {
    tab.against = null;
    handleLiteAgainst({ choice, saveId: null, name: null, busy: false });
    handleLiteNotice(null);
    sendAgainst();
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
    const { fitted, of } = rivalsFrom(plain($lite.getValue().config), save.slots);
    handleLiteAgainst({ choice: "save", saveId: id, name: network.name, busy: false });
    handleLiteNotice(
      `Red plays “${network.name}” (generation ${network.generation}) in the evaluation and the battle shown${fitted < of ? `: ${fitted} of the ${of} networks these settings need fit, the others start fresh` : ""}.`,
    );
    sendAgainst();
    newLiteWatchBattle(false);
  } catch (error) {
    handleLiteAgainst({ busy: false });
    handleLiteNotice(`Not loaded: ${problemOf(error)}`);
  }
}

// —— the bridge (#469): an agent drives this page ——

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
    cores: state.cores,
    coresMax: state.coresMax,
    engine: { chosen: state.engine, active: state.engineActive, gpu: state.engineLabel, note: state.engineNote },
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
  /** #474: the save Export writes (networks, settings, chart), and one put back as Import does */
  | { do: "export" }
  | { do: "import"; save: unknown }
  | { do: "set"; config?: Record<string, unknown>; rewards?: Record<string, unknown>; cores?: number; runFor?: number; engine?: "gpu" | "cpu" };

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
    case "set": {
      const problems = [
        command.config ? updateLiteConfig(command.config as Parameters<typeof updateLiteConfig>[0]) : null,
        command.rewards ? updateLiteRewards(command.rewards as Partial<RewardWeights>) : null,
        command.cores !== undefined ? setLiteCores(command.cores) : null,
        command.engine !== undefined ? setLiteEngine(command.engine) : null,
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
    credits: world.economy ? { blue: Math.floor(world.credits.blue), red: Math.floor(world.credits.red) } : null,
    bought: { blue: world.bought.filter((each) => each.side === "blue").length, red: world.bought.filter((each) => each.side === "red").length },
    // a new array only when the commander spoke (the card redraws then)
    ...(tab.watch.orders.length !== $lite.getValue().watch.orders.length ? { orders: tab.watch.orders.slice() } : {}),
  });
}

/** A battle with the networks as they are now: the next map (`nextMap`), or this one again. */
export function newLiteWatchBattle(nextMap = true): void {
  const { config, rewards, watch: state } = $lite.getValue();
  const mapSeed = config.sameMap ? config.mapSeed : nextMap ? state.mapSeed + 1 : state.mapSeed;
  // the networks as last heard (a new roster's not in yet: the page's copy reshaped)
  if (!fits(config, tab.networks)) tab.networks = fitted(config, tab.networks);
  const brains = tab.networks.map((slot) => Float32Array.from(slot.params));
  // plain copies: the battle reads them every step, $lite's proxies are slower
  const plainConfig = JSON.parse(JSON.stringify(config)) as LiteConfig;
  // red as chosen (as in training: its rules, or blue's own networks under self-play)
  const { choice } = $lite.getValue().against;
  const rivals = choice === "rules" ? null : choice === "mirror" ? brains : choice === "save" && tab.against ? rivalsFrom(plainConfig, tab.against).rivals : undefined;
  tab.watch = { match: createMatch(plainConfig, { ...rewards }, brains, mapSeed, mapSeed, rivals), carry: 0, endedFor: 0, shots: [], orders: [], publishedAt: 0, brains, hidden: plainConfig.hidden };
  handleLiteWatch({ mapSeed, orders: [] });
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
    const time = world.time;
    const ordering = commandsNow(world);
    tab.watch.match.advance();
    if (ordering) {
      const bought = world.bought.find((each) => each.side === "blue" && each.time === time)?.kind ?? null;
      tab.watch.orders.push({ time, orders: world.orders.blue.map((order) => ({ zone: order.zone, stance: order.stance })), bought, credits: world.economy ? Math.floor(world.credits.blue) : undefined });
    }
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

/** Shows this blue unit's network (and rings it on the field), or the commander's (the slot after the units'). */
export function selectLiteUnit(slot: number): void {
  const slots = slotKinds($lite.getValue().config).length;
  if (Number.isInteger(slot) && slot >= 0 && slot < slots) handleLiteSelected(slot);
}

export interface LiteNetworkView {
  kind: SlotKind;
  /** its inputs' and outputs' names */
  features: readonly string[];
  outputs: readonly string[];
  /** blue's orders now, by kind (`KINDS`' order) */
  orders: Order[];
  hidden: number;
  /** its weights, as in `brain.ts` (input → hidden, then hidden + bias → output) */
  params: Float32Array;
  alive: boolean;
  aboard: boolean;
  /** what it sees now in the battle on screen, its hidden layer and what it decides (null once it's dead) */
  activity: { input: Float32Array; hidden: Float32Array; output: Float32Array } | null;
  /** #470: the credits and purchases in the battle on screen (null: no economy) */
  economy: LiteEconomyView | null;
}

/** Each side's credits now, its income, its units on the field (of `cap`), what it bought (by kind, and in order). */
export interface LiteEconomyView {
  cap: number;
  /** red's (null: no red in this battle) */
  sides: { blue: LiteSideEconomy; red: LiteSideEconomy | null };
  /** every purchase so far, oldest first */
  bought: { side: Side; kind: UnitKind; time: number }[];
  /** the commander's view only: what it would buy now (null: it saves, or can't), and its "spend" output */
  wants: { kind: UnitKind | null; spend: number } | null;
}
export interface LiteSideEconomy {
  credits: number;
  /** credits a minute now (upkeep and catch-up applied) */
  income: number;
  fielded: number;
  byKind: Record<UnitKind, number>;
}

function economyOf(world: World, commanderOutput: Float32Array | null): LiteEconomyView | null {
  if (!world.economy) return null;
  const side = (each: Side): LiteSideEconomy => {
    const own = fieldedValue(world, each);
    const enemy = fieldedValue(world, each === "blue" ? "red" : "blue");
    const byKind = Object.fromEntries(KINDS.map((kind) => [kind, 0])) as Record<UnitKind, number>;
    for (const bought of world.bought) if (bought.side === each) byKind[bought.kind] += 1;
    return { credits: Math.floor(world.credits[each]), income: Math.round(incomePerMinute(own, enemy)), fielded: fieldedCount(world, each), byKind };
  };
  const red = world.units.some((unit) => unit.side === "red");
  return {
    cap: ECONOMY.maxUnits,
    sides: { blue: side("blue"), red: red ? side("red") : null },
    bought: world.bought.map((each) => ({ ...each })),
    wants: commanderOutput ? { kind: purchaseOf(world, "blue", commanderOutput), spend: commanderOutput[BUY_OUTPUTS + KINDS.length]! } : null,
  };
}

/** A blue unit's network (or its commander's) as it plays the battle on screen, with its activity now. */
export function liteNetwork(slot: number): LiteNetworkView | null {
  if (!tab.watch) return null;
  const params = tab.watch.brains[slot];
  const world = tab.watch.match.world;
  const orders = world.orders.blue.map((order) => ({ ...order }));
  const hiddenSize = tab.watch.hidden;
  if (!params) return null;
  const blue = world.units.filter((each) => each.side === "blue");
  if (slot === world.roster.blue + KINDS.length) {
    // the commander: as it sees the battle now (it decides every few seconds; its orders are those it gave last)
    const input = new Float32Array(COMMANDER_NET.inputs);
    const hidden = new Float32Array(hiddenSize);
    const output = new Float32Array(COMMANDER_NET.outputs);
    commanderFeatures(world, "blue", input);
    forward(params, hiddenSize, input, hidden, output);
    const alive = blue.some((each) => each.alive) || world.economy;
    return {
      kind: "commander",
      features: COMMANDER_FEATURES,
      outputs: COMMANDER_OUTPUT_NAMES,
      orders,
      hidden: hiddenSize,
      params,
      alive,
      aboard: false,
      activity: alive ? { input, hidden, output } : null,
      economy: economyOf(world, alive ? output : null),
    };
  }
  // a reinforcement network (#470): the first of its kind bought that's alive, or the first bought; none yet: its weights alone
  const unit = blue.find((each) => each.slot === slot && each.alive) ?? blue.find((each) => each.slot === slot);
  if (!unit)
    return slot >= world.roster.blue
      ? { kind: "reserve", features: FEATURES, outputs: OUTPUT_NAMES, orders, hidden: hiddenSize, params, alive: false, aboard: false, activity: null, economy: economyOf(world, null) }
      : null;
  let activity: LiteNetworkView["activity"] = null;
  if (unit.alive) {
    const input = new Float32Array(INPUTS);
    const hidden = new Float32Array(hiddenSize);
    const output = new Float32Array(OUTPUTS);
    features(world, unit, input);
    forward(params, hiddenSize, input, hidden, output);
    activity = { input, hidden, output };
  }
  return { kind: unit.kind, features: FEATURES, outputs: OUTPUT_NAMES, orders, hidden: hiddenSize, params, alive: unit.alive, aboard: unit.aboard >= 0, activity, economy: economyOf(world, null) };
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
