import {
  homeLiteApiClient,
  homeMapsApiClient,
  liteNetworksApiClient,
  trainingBattlesApiClient,
  type HomeLiteApiClient,
  type LiteNetworksApiClient,
  type TrainingBattlesApiClient,
} from "@/services/client/lite-networks-api-client";
import { handleHomeBattle, handleHomeFailed, handleHomeMyRules, handleHomeRecord, handleHomeTrainingBattles, handleHomeLoaded, handleHomeLoading, handleHomeFreshMaps, handleHomeMapSize, handleHomeOwn, handleHomePick } from "@/store/handlers/home";
import { TINY_SAVE_VERSION } from "@/schemas/entities/lite";
import { $home } from "@/store/subjects";
import { LITE_STORAGE_KEY } from "@/store/storage-keys";
import { z } from "zod";
import { RuleSetSchema } from "@/schemas/entities/lite";
import type { RuleSet } from "@/lib/lite/armata/rules";
import type { HomePick, HomeRecord, HomeState } from "@/store/types";
import type { LiteSave } from "@/schemas/entities/lite";
import type { BattleKill, BattleScene } from "@/lib/armata/sim/frames";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import { withBasePath } from "@/lib/base-path";
import { homeFreshSeed, homeMapSeed, homeSetup, type HomeMapSize } from "@/lib/lite/home-battle";
import { mapKeyOf, type FromArmataWorker, type ToArmataWorker } from "@/lib/lite/armata/protocol";
import type { WatchFrame } from "@/lib/lite/armata/watch";
import type { CommanderNote } from "@/lib/lite/armata/explain";

/**
 * #667, the home page's battle: the saves admins show there, listed once per page. #669: each battle, two of them fight
 * (two different picked at random, or those the visitor chose; the plain rules where there's none); a save's networks
 * are read when it first plays and stay out of the store (thousands of weights, read by the simulator, never rendered).
 */

/** A battle worker as the home page uses it (tests: a fake). */
export interface HomeWorker {
  postMessage(message: ToArmataWorker): void;
  onmessage: ((event: MessageEvent<FromArmataWorker>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  terminate(): void;
}

export interface HomeDeps {
  api: () => Pick<HomeLiteApiClient, "home" | "homeSave">;
  random: () => number;
  /** #733: the battle's worker (the training's, #945: on Armata's engine) and its maps */
  spawnWorker: () => HomeWorker;
  loadMap: (seed: number, duel: boolean, size: HomeMapSize) => Promise<WasmMapSource>;
  /** #733: a signed-in visitor's own saves (anyone else: refused, none) */
  ownApi: () => Pick<LiteNetworksApiClient, "list" | "load">;
  /** every training battle played (the hero's count) */
  battlesApi: () => Pick<TrainingBattlesApiClient, "total">;
  /** #945: a file handed to the visitor (the battle's data) */
  download: (name: string, text: string) => void;
  /** #945: the visitor's browser storage (the battles' tally; null: blocked) */
  storage: () => Pick<Storage, "getItem" | "setItem"> | null;
}

type Side = "blue" | "red";
/** a side of a battle: a save's name and networks, or null (the plain rules) */
export type HomePlayer = { name: string; save: LiteSave } | null;

const defaults: HomeDeps = {
  api: () => homeLiteApiClient,
  random: Math.random,
  spawnWorker: () => new Worker(withBasePath("/lab/lite-worker.js"), { type: "module", name: "armata-home-battle" }) as unknown as HomeWorker,
  loadMap: async (seed, duel, size) => (await homeMapsApiClient.map(seed, duel, size)).map,
  ownApi: () => liteNetworksApiClient,
  battlesApi: () => trainingBattlesApiClient,
  download: (name, text) => {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  storage: () => {
    try {
      return typeof localStorage === "undefined" ? null : localStorage;
    } catch {
      return null; // blocked: the tally lasts as long as the page
    }
  },
};
let deps: HomeDeps = defaults;
const saves = new Map<string, Promise<LiteSave | null>>();

/** Tests: fakes in place of the API and the dice (nothing given: the real ones back). */
export function setHomeDeps(next: Partial<HomeDeps> | null): void {
  deps = next ? { ...defaults, ...next } : defaults;
  saves.clear();
  ownRead = null;
}

/** Lists the saves the home page shows (once; a failure leaves the battle on plain rules). */
export async function loadHomeNetworks(): Promise<void> {
  if ($home.getValue().status !== "idle") return;
  handleHomeLoading();
  try {
    const { networks } = await deps.api().home();
    handleHomeLoaded(networks);
  } catch {
    handleHomeFailed();
  }
}

/** Reads every training battle played, for the hero's count (one unreadable keeps the last read). */
export async function loadTrainingBattles(): Promise<void> {
  try {
    const { total } = await deps.battlesApi().total();
    handleHomeTrainingBattles(total);
  } catch {
    // the count stays as last read (none: the hero says nothing of it)
  }
}

/** a pick of one of the visitor's own saves (`own:<id>`) */
export const OWN = "own:";

/**
 * #733: a signed-in visitor's own saves of Armata's battles, to pick a side from (read once a page; signed out, or
 * unreadable: none).
 */
let ownRead: Promise<void> | null = null;
/**
 * `again`: read anew (the page shown again: whoever is signed in now). Signed out (refused), the list and the own saves
 * already read go; another account's list replaces the last one's, and the saves read of it go too.
 */
export function loadOwnHomeNetworks(again = false): Promise<void> {
  if (again) ownRead = null;
  ownRead ??= (async () => {
    const forget = (keep: ReadonlySet<string>) => {
      for (const key of [...saves.keys()]) if (key.startsWith(OWN) && !keep.has(key)) saves.delete(key);
    };
    try {
      const { networks } = await deps.ownApi().list();
      const playable = networks.filter((network) => network.version > TINY_SAVE_VERSION).map(({ id, name, generation }) => ({ id, name, generation }));
      forget(new Set(playable.map((network) => `${OWN}${network.id}`)));
      handleHomeOwn(playable);
    } catch {
      forget(new Set());
      handleHomeOwn([]);
    }
  })();
  return ownRead;
}

/** The visitor picks who plays a side; the other side, if it had the same save, goes back to random (two different). */
export function setHomePick(side: Side, pick: HomePick): void {
  const other: Side = side === "blue" ? "red" : "blue";
  const current = $home.getValue().pick;
  const next = { ...current, [side]: pick } as HomeState["pick"];
  if (pick !== "random" && pick !== "rules" && next[other] === pick) next[other] = "random";
  handleHomePick(next);
  // #733: the visitor's choice plays now
  if (run) void startHomeBattle();
}

/** #733: the map's size; the next battle plays on it (now). */
export function setHomeMapSize(size: HomeMapSize): void {
  if (size === $home.getValue().mapSize) return;
  handleHomeMapSize(size);
  // a battle on screen: the next now (none: the size waits for it)
  if (run) void startHomeBattle();
}

/** #945: a brand-new map each battle, or the home page's own maps; the next battle plays it (the one on screen goes on). */
export function setHomeFreshMaps(on: boolean): void {
  handleHomeFreshMaps(on);
}

/**
 * Who plays the next battle, by id (null: the plain rules): each side as the visitor picked it; a random side, a save
 * shown that the other side doesn't play (none left: the rules). A picked save no longer shown counts as random.
 */
export function homeMatchIds(state: Pick<HomeState, "networks" | "pick"> & Partial<Pick<HomeState, "own">>, random: () => number): Record<Side, string | null> {
  const shown = new Set(state.networks.map((network) => network.id));
  // (a save of the visitor's that's shown on the home page counts once: as shown)
  const own = new Set((state.own ?? []).filter((network) => !shown.has(network.id)).map((network) => `${OWN}${network.id}`));
  // a save shown, or one of the visitor's own (#733); one no longer there: random
  const fixed = (pick: HomePick): string | null | undefined => (pick === "rules" ? null : pick !== "random" && (shown.has(pick) || own.has(pick)) ? pick : undefined);
  const chosen: Record<Side, string | null | undefined> = { blue: fixed(state.pick.blue), red: fixed(state.pick.red) };
  for (const side of ["blue", "red"] as const) {
    if (chosen[side] !== undefined) continue;
    const taken = new Set([chosen.blue, chosen.red]);
    // at random: a save shown, or (#733) one of the signed-in visitor's own
    const pool = [...state.networks.map((network) => network.id), ...own].filter((id) => !taken.has(id));
    chosen[side] = pool.length ? pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]! : null;
  }
  return { blue: chosen.blue ?? null, red: chosen.red ?? null };
}

function saveOf(id: string): Promise<LiteSave | null> {
  let read = saves.get(id);
  if (!read) {
    // one of the visitor's own (#733): read with its session; else a save shown on the home page
    const reading = id.startsWith(OWN) ? deps.ownApi().load(id.slice(OWN.length)) : deps.api().homeSave(id);
    read = reading
      .then(({ save }) => save)
      .catch(() => {
        // read again next time (a passing failure); this battle plays the rules
        saves.delete(id);
        return null;
      });
    saves.set(id, read);
  }
  return read;
}

/** The next battle's two sides: their saves (read once each), or null where the rules play (none, or one unreadable). */
export async function nextHomeMatch(): Promise<Record<Side, HomePlayer>> {
  const state = $home.getValue();
  const ids = homeMatchIds(state, deps.random);
  const player = async (id: string | null): Promise<HomePlayer> => {
    if (!id) return null;
    const save = await saveOf(id);
    const network = id.startsWith(OWN) ? state.own.find((each) => `${OWN}${each.id}` === id) : state.networks.find((each) => each.id === id);
    return save && network ? { name: network.name, save } : null;
  };
  const [blue, red] = await Promise.all([player(ids.blue), player(ids.red)]);
  return { blue, red };
}

// —— #733, the battle on screen: Armata's engine in a worker of the visitor's browser (#945) ——

interface HomeRun {
  id: number;
  scene: BattleScene | null;
  frames: WatchFrame[];
  kills: BattleKill[];
  notes: { blue: CommanderNote[]; red: CommanderNote[] };
  done: boolean;
  publishedAt: number;
  /** #945: how Armata judged it (West's side), once the engine has played it: counted when its replay ends */
  outcome?: "won" | "lost" | "draw";
}

let worker: HomeWorker | null = null;
let run: HomeRun | null = null;
let battles = 0;

/** The battle on screen: its map (null until the worker has it), its frames so far, its kills. */
export const homeBattleScene = (): BattleScene | null => run?.scene ?? null;
export const homeBattleFrames = (): WatchFrame[] => run?.frames ?? [];
export const homeBattleKills = (): BattleKill[] => run?.kills ?? [];

const problemOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function publish(force = false) {
  const current = run;
  if (!current) return;
  const now = Date.now();
  if (!force && now - current.publishedAt < 200) return;
  current.publishedAt = now;
  const shown = $home.getValue().battle;
  handleHomeBattle({
    ready: current.scene !== null,
    frames: current.frames.length,
    over: current.done,
    ...(current.scene !== null && (current.frames.length > 0 || current.done) ? { loading: null } : {}),
    ...(current.notes.blue.length !== shown.notes.blue.length || current.notes.red.length !== shown.notes.red.length
      ? { notes: { blue: current.notes.blue.slice(), red: current.notes.red.slice() } }
      : {}),
  });
}

function heard(message: FromArmataWorker) {
  const current = run;
  if (!current || !("id" in message) || message.id !== current.id) {
    if (message.type === "error" && message.id === null) handleHomeBattle({ problem: `The battle couldn't start here: ${message.message}`, loading: null });
    return;
  }
  switch (message.type) {
    case "scene":
      current.scene = message.scene;
      publish(true);
      break;
    case "frames":
      for (const frame of message.frames) {
        current.frames.push(frame);
        current.kills.push(...frame.kills);
        current.notes.blue.push(...(frame.sides.blue?.notes ?? []));
        current.notes.red.push(...(frame.sides.red?.notes ?? []));
      }
      publish();
      break;
    case "watched":
      current.done = true;
      publish(true);
      current.outcome = message.result.outcome;
      break;
    case "error":
      handleHomeBattle({ problem: `The battle stopped: ${message.message}`, loading: null });
      break;
  }
}

function ensureWorker(): HomeWorker {
  if (worker) return worker;
  worker = deps.spawnWorker();
  worker.onmessage = (event) => heard(event.data);
  worker.onerror = (event) => {
    handleHomeBattle({ problem: `The battle's worker failed: ${event.message || "no reason given"}`, loading: null });
    worker?.terminate();
    worker = null;
  };
  return worker;
}

/**
 * #733: a new battle on screen: two saves shown (as the visitor picked, else at random; one alone plays Armata's AI;
 * none: fresh networks West) on one of the home page's maps, of the size chosen, played by Armata's engine in a worker.
 */
export async function startHomeBattle(): Promise<void> {
  const id = ++battles;
  const previous = run;
  run = { id, scene: null, frames: [], kills: [], notes: { blue: [], red: [] }, done: false, publishedAt: 0 };
  if (previous && worker) worker.postMessage({ type: "unwatch", id: previous.id });
  handleHomeBattle({ id, mapSeed: null, loading: "saves", ready: false, frames: 0, over: false, problem: null, shown: 0, notes: { blue: [], red: [] } });
  try {
    await Promise.all([loadHomeNetworks(), loadOwnHomeNetworks()]);
    const match = await nextHomeMatch();
    if (run?.id !== id) return;
    // West plays a save (or, with none for it, the one East would have); East another, else Armata's AI
    const west = match.blue ?? match.red;
    const east = match.blue ? match.red : null;
    const mapSeed = $home.getValue().freshMaps ? homeFreshSeed(deps.random) : homeMapSeed(deps.random);
    const size = $home.getValue().mapSize;
    // #945: West's units of the kinds the visitor's rule sets name play by them (theirs first: a save's own for the rest)
    const mine = $home.getValue().myRules ? myTrainingRuleSets() : [];
    const westSave = west?.save ? (mine.length ? { ...west.save, config: { ...west.save.config, ruleSets: [...mine, ...(west.save.config.ruleSets ?? [])] } } : west.save) : null;
    const setup = homeSetup(westSave, east?.save ?? null, mapSeed, size);
    if (!west && mine.length) setup.config.ruleSets = mine;
    const westName = `${west?.name ?? "fresh networks"}${mine.length ? ` + my rules (${mine.map((set) => set.name).join(", ")})` : ""}`;
    handleHomeBattle({ mapSeed, west: west || mine.length ? westName : null, east: east?.name ?? null, loading: "map" });
    const map = await deps.loadMap(mapSeed, setup.duel, size);
    if (run?.id !== id) return;
    handleHomeBattle({ loading: "engine" });
    ensureWorker().postMessage({
      type: "watch",
      id,
      config: setup.config,
      rewards: setup.rewards,
      job: setup.job,
      map,
      mapKey: mapKeyOf({ seed: mapSeed, difficulty: "medium", duel: setup.duel, size }),
    });
  } catch (error) {
    if (run?.id === id) handleHomeBattle({ problem: `The battle couldn't start: ${problemOf(error)}`, loading: null });
  }
}

/** The replay of battle `id` reached its end (its summary shown): the next one. */
/**
 * #945, the battle on screen as a file (the owner's ask): who played on which map, Armata's map as the replay draws it
 * (`scene`), every frame played so far (units, shots, the score, each a second of fighting), the kills, and both
 * commanders' decisions in words. False when there's no battle to give yet.
 */
export function downloadHomeBattle(): boolean {
  const current = run;
  if (!current?.scene) return false;
  const { battle, mapSize } = $home.getValue();
  const data = {
    format: "armata-home-battle",
    version: 1,
    mapSeed: battle.mapSeed,
    mapSize,
    west: battle.west ?? "fresh networks",
    east: battle.east ?? "Armata's AI",
    over: current.done,
    fightingS: current.frames.at(-1)?.fightingS ?? 0,
    scene: current.scene,
    frames: current.frames,
    kills: current.kills,
    notes: current.notes,
  };
  deps.download(`armata-battle-map${battle.mapSeed ?? "-"}-${current.id}.json`, JSON.stringify(data));
  return true;
}

// —— #945, the visitor's own rule sets (built on Training, kept in this browser) for West's units ——

/** The rule sets Training keeps in this browser (none when it has none, or keeps nothing readable). */
export function myTrainingRuleSets(): RuleSet[] {
  try {
    const raw = deps.storage()?.getItem(LITE_STORAGE_KEY);
    if (!raw) return [];
    const sets = z.array(RuleSetSchema).safeParse((JSON.parse(raw) as { config?: { ruleSets?: unknown } }).config?.ruleSets ?? []);
    return sets.success ? (sets.data as RuleSet[]) : [];
  } catch {
    return [];
  }
}

/** Reads which rule sets there are (the switch says their names). */
export function loadMyRuleSets(): void {
  handleHomeMyRules({ myRuleSets: myTrainingRuleSets().map((set) => set.name) });
}

/** West plays the visitor's rule sets, or not: from the next battle, which starts now. */
export function setHomeMyRules(on: boolean): void {
  loadMyRuleSets();
  handleHomeMyRules({ myRules: on });
  if (run) void startHomeBattle();
}

// —— #945, the tally of battles watched to the end: West's wins, East's, draws (in the visitor's browser) ——

const RECORD_KEY = "armata.home.record";

function saveRecord(record: HomeRecord): void {
  handleHomeRecord(record);
  try {
    deps.storage()?.setItem(RECORD_KEY, JSON.stringify(record));
  } catch {
    // storage full or blocked: the tally lasts as long as the page
  }
}

/** The tally kept in the visitor's browser, if any (a page's first battle reads it). */
export function loadHomeRecord(): void {
  try {
    const raw = deps.storage()?.getItem(RECORD_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<Record<keyof HomeRecord, unknown>>;
    const count = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0);
    handleHomeRecord({ west: count(parsed.west), east: count(parsed.east), draws: count(parsed.draws) });
  } catch {
    // unreadable: a tally from nothing
  }
}

/** A battle watched to its end (its replay's last frame), as Armata judged it from West's side (blue): won, lost (East's), a draw. */
export function countHomeResult(outcome: "won" | "lost" | "draw"): void {
  // (the tally as kept now: another tab of the home page may have counted since)
  loadHomeRecord();
  const record = $home.getValue().record;
  saveRecord({ ...record, ...(outcome === "won" ? { west: record.west + 1 } : outcome === "lost" ? { east: record.east + 1 } : { draws: record.draws + 1 }) });
}

/** The tally from nothing. */
export function resetHomeRecord(): void {
  saveRecord({ west: 0, east: 0, draws: 0 });
}

export function homeBattleEnded(id: number): void {
  if (run?.id !== id) return;
  // #945: watched to the end: it counts (once: the next battle starts now)
  if (run.outcome) countHomeResult(run.outcome);
  void startHomeBattle();
}

/** The replay's frame on screen (the notes and the charts follow it). */
export function setHomeShown(fightingS: number): void {
  if (Number.isFinite(fightingS) && fightingS !== $home.getValue().battle.shown) handleHomeBattle({ shown: fightingS });
}

/** The page closes: the worker goes. */
export function stopHomeBattle(): void {
  if (run && worker) worker.postMessage({ type: "unwatch", id: run.id });
  worker?.terminate();
  worker = null;
  run = null;
}

