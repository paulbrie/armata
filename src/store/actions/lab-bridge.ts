import { $lab, $labBridge, $watch } from "@/store/subjects";
import {
  handleBridgeConnecting,
  handleBridgeExam,
  handleBridgeExamGame,
  handleBridgeLog,
  handleBridgeOff,
  handleBridgeOnline,
  handleBridgeOpened,
  handleBridgeStatus,
  handleBridgeWindow,
} from "@/store/handlers/lab-bridge";
import { labErrorMessage } from "@/store/handlers/lab";
import { examHere, labBusy, leaveTraining, leavingAfterGeneration, setCoresToUse, stopExam, trainHere, trainingPlayedNearby } from "@/store/actions/lab-run";
import { watchGame } from "@/store/actions/lab-watch";
import { summarizeBattle } from "@/lib/armata/sim/summary";
import { labBridgeApiClient } from "@/services/client/lab-bridge-api-client";
import { networksApiClient, trainingsApiClient } from "@/services/client/tnn-api-client";
import { ApiError } from "@/services/client/base-api-client";
import { NETWORK_VERSIONS } from "@/lib/armata/tnn/features";
import { NEW_TRAINING_DIFFICULTY, WHOLE_GAME_S, type PublicTraining } from "@/schemas/entities/tnn";
import type { PublicNetwork } from "@/schemas/entities/tnn";
import type { LaneProgress } from "@/store/types";
import type { DeliveredCommand, ExamCommand, LiteCommand, OutputTweak, PageCommand, PageEvent, WatchCommand } from "@/schemas/entities/lab-bridge";
import { tweakWeights } from "@/lib/armata/tnn/commander";
import { holdLabel, type HoldRule } from "@/lib/armata/tnn/hold";
import { playLabel, type PlayOptions } from "@/lib/armata/tnn/policy";

/**
 * This /lab tab's side of the bridge (#415, knowledge/tnn.md "The bridge"): it makes a pairing and shows its code,
 * then looks for its agent's commands (a long poll, one after another), does them and answers; the server's own
 * commands (the agent queued a training, kept a network...) arrive as lines for the log. While paired and idle it
 * plays the trainings waiting for a browser, oldest first, one after another: that is how the agent's queued
 * trainings run on this computer. Module state, as lab-run: it goes on while the person moves between the app's pages.
 */

/** Where this tab remembers its pairing (sessionStorage: a reload keeps it, another tab doesn't share it). */
export const BRIDGE_KEY = "armata_lab_bridge";
/** A look waits this long for a command (the server's most). */
export const LOOK_S = 25;
/** This page load (a tab): one tab has a pairing, the last to look (another tab copied sessionStorage, #416). */
export const TAB_ID = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `tab-${Date.now()}-${Math.round(Math.random() * 1e9)}`;

/** When this page was loaded (the module is read once a page load): the agent tells a reload happened by it. */
export const PAGE_LOADED_AT = new Date().toISOString();

/** Where this browser remembers the floating window's place and fold (localStorage: every tab, every visit). */
export const WINDOW_KEY = "armata_bridge_window";

type BridgeStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface LabBridgeDeps {
  storage: () => BridgeStorage | null;
  /** the person's preferences (the window's place) */
  prefs: () => BridgeStorage | null;
  sleep: (ms: number) => Promise<void>;
  /** what the agent may read of this browser (its maker and model: "an M5") */
  browser: () => { userAgent: string; visible: boolean; page: string };
  /** loads the page again (the bridge's `reload`) */
  reload: () => void;
}

const browserDeps: LabBridgeDeps = {
  storage: () => {
    try {
      return typeof sessionStorage === "undefined" ? null : sessionStorage;
    } catch {
      return null;
    }
  },
  prefs: () => {
    try {
      return typeof localStorage === "undefined" ? null : localStorage;
    } catch {
      return null;
    }
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  browser: () => ({
    userAgent: typeof navigator === "undefined" ? "" : navigator.userAgent,
    visible: typeof document === "undefined" ? true : document.visibilityState === "visible",
    page: typeof location === "undefined" ? "" : location.pathname,
  }),
  reload: () => {
    if (typeof location !== "undefined") location.reload();
  },
};

let deps: LabBridgeDeps = browserDeps;
/** The loop under way (one per tab); `stopped` ends it after its look. */
let loop: { id: string; stopped: boolean } | null = null;
/** A resume under way: the Bridge card and the floating window both resume on mount (one loop, not two). */
let resuming: Promise<void> | null = null;
let autoplaying = false;
/** A reload asked for: nothing new starts here; the page reloads once the training (or test) under way is left. */
let reloading: { now: boolean } | null = null;
/** How often a reload looks whether the tab is idle yet. */
export const RELOAD_LOOK_MS = 500;
/** Trainings that failed here, not taken again before then (a broken one would otherwise be retried at once). */
const skipUntil = new Map<string, number>();
/** How long a training that failed here waits before this tab tries it again. */
export const RETRY_FAILED_MS = 5 * 60 * 1000;

/** Tests: fake storage and sleep. */
export function setLabBridgeDeps(next: Partial<LabBridgeDeps> | null): void {
  deps = next ? { ...browserDeps, ...next } : browserDeps;
  if (loop) loop.stopped = true;
  loop = null;
  resuming = null;
  autoplaying = false;
  reloading = null;
  skipUntil.clear();
}

const remember = (id: string | null) => {
  try {
    if (id) deps.storage()?.setItem(BRIDGE_KEY, id);
    else deps.storage()?.removeItem(BRIDGE_KEY);
  } catch {
    // storage blocked: the pairing lasts as long as the page
  }
};

const reason = (error: unknown) => (error instanceof ApiError || !(error instanceof Error) ? labErrorMessage(error) : error.message);

// --- the floating window (#416) --------------------------------------------------------------------------

/** Reads where the person left the floating window (and whether folded). */
export function readBridgeWindow(): void {
  try {
    const saved = JSON.parse(deps.prefs()?.getItem(WINDOW_KEY) ?? "null") as unknown;
    if (!saved || typeof saved !== "object") return;
    const { x, y, collapsed } = saved as Record<string, unknown>;
    const at = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null);
    handleBridgeWindow({ x: at(x), y: at(y), collapsed: collapsed === true });
  } catch {
    // a broken preference: the window starts in its corner
  }
}

function saveBridgeWindow(): void {
  try {
    deps.prefs()?.setItem(WINDOW_KEY, JSON.stringify($labBridge.getValue().window));
  } catch {
    // storage full or blocked: the place lasts as long as the page
  }
}

/** The window put somewhere (its top-left corner, in the page's pixels; null: back to its corner). */
export function moveBridgeWindow(x: number | null, y: number | null): void {
  handleBridgeWindow({ x: x === null ? null : Math.round(x), y: y === null ? null : Math.round(y) });
  saveBridgeWindow();
}

export function foldBridgeWindow(collapsed: boolean): void {
  handleBridgeWindow({ collapsed });
  saveBridgeWindow();
}

/** Connect: a new pairing, its code shown for the person to give the agent. */
export async function connectBridge(): Promise<void> {
  if (loop || resuming) return;
  handleBridgeConnecting();
  try {
    const { bridge, code } = await labBridgeApiClient.create();
    remember(bridge.id);
    handleBridgeOpened(bridge, code);
    handleBridgeLog({ who: "tab", text: `Code ${code}: give it to the agent (it works once, for 10 minutes)` });
    startLoop(bridge.id);
  } catch (error) {
    handleBridgeOff(reason(error));
  }
}

/** On /lab: carries on the pairing this tab had before a reload (or goes on looking, if it never stopped). */
export function resumeBridge(): Promise<void> {
  if (loop) return Promise.resolve();
  // two callers at once (the card and the window mount together) share one resume: two loops on one pairing
  // would end each other's looks at once, over and over (#416: the server's rate limit stopped them)
  resuming ??= resumeOnce().finally(() => {
    resuming = null;
  });
  return resuming;
}

async function resumeOnce(): Promise<void> {
  if (loop) return;
  let id: string | null = null;
  try {
    id = deps.storage()?.getItem(BRIDGE_KEY) ?? null;
  } catch {
    id = null;
  }
  if (!id) return;
  try {
    const { bridge } = await labBridgeApiClient.status(id);
    handleBridgeOpened(bridge, null);
    startLoop(bridge.id);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 401)) remember(null);
    else handleBridgeOff(reason(error));
  }
}

/** Disconnect: the agent's token stops working at once; what the tab plays goes on (the person can leave it). */
export async function disconnectBridge(): Promise<void> {
  const id = $labBridge.getValue().id ?? loop?.id ?? null;
  if (loop) loop.stopped = true;
  loop = null;
  remember(null);
  // the token ends on the server first: once the card says off, the agent is cut off
  if (id) await labBridgeApiClient.close(id).catch(() => {});
  handleBridgeOff();
  handleBridgeLog({ who: "tab", text: "Disconnected" });
}

/** An event for the agent, if this tab is paired (#469: a /lite run ended); nothing otherwise. */
export async function tellAgent(event: PageEvent): Promise<void> {
  const id = $labBridge.getValue().id;
  if (!id || !loop) return;
  try {
    await labBridgeApiClient.event(id, { ...event, text: event.text.slice(0, 1000) });
    handleBridgeLog({ who: "tab", text: event.text });
  } catch (error) {
    handleBridgeLog({ who: "tab", text: `Not told to the agent: ${reason(error)}`, failed: true });
  }
}

const describeLite = (command: LiteCommand): string => {
  switch (command.do) {
    case "state":
      return "Read the lite training";
    case "train":
      return command.generations === undefined
        ? "Train the lite networks"
        : command.generations === 0
          ? "Train the lite networks until paused"
          : `Train the lite networks for ${command.generations} generations`;
    case "pause":
      return "Pause the lite training";
    case "reset":
      return "Start the lite networks afresh";
    case "export":
      return "Copy the lite networks and settings to the agent";
    case "import":
      return "Put back lite networks and settings the agent kept";
    case "best":
      return "Put back the best lite networks kept";
    case "watch":
      return command.map !== undefined ? `Show a lite battle on map ${command.map} with the latest networks` : "Send the lite battle on screen to the agent";
    case "saves":
      return "List the lite networks saved on the server";
    case "sides":
      return `Choose who fights the lite battle on screen${command.west ? ` (West: ${command.west})` : ""}${command.east ? ` (East: ${command.east})` : ""}`;
    case "set":
      return `Set the lite training's ${[command.config && "settings", command.rewards && "rewards", command.cores !== undefined && `cores (${command.cores})`, command.runFor !== undefined && `generations per run (${command.runFor})`].filter(Boolean).join(", ") || "nothing"}`;
  }
};

/** A line from the person to the agent (it reads them as events). */
export async function sayToAgent(text: string): Promise<boolean> {
  const id = $labBridge.getValue().id;
  const line = text.trim();
  if (!id || !line) return false;
  try {
    await labBridgeApiClient.event(id, { kind: "message", text: line.slice(0, 1000) });
    handleBridgeLog({ who: "you", text: line });
    return true;
  } catch (error) {
    handleBridgeLog({ who: "tab", text: `Not sent: ${reason(error)}`, failed: true });
    return false;
  }
}

function startLoop(id: string): void {
  if (loop) loop.stopped = true; // one loop a tab, always
  const mine = { id, stopped: false };
  loop = mine;
  void runLoop(mine);
}

/** Looks that come back empty this fast, this many times in a row, mean another looker on the pairing: slow down. */
const QUICK_LOOK_MS = 1000;
const QUICK_LOOKS = 3;
const QUICK_PAUSE_MS = 2000;

async function runLoop(mine: { id: string; stopped: boolean }): Promise<void> {
  let failures = 0;
  let quick = 0;
  void autoplay(mine);
  while (!mine.stopped) {
    try {
      const started = Date.now();
      const { bridge, commands } = await labBridgeApiClient.next(mine.id, LOOK_S, TAB_ID);
      if (mine.stopped) return;
      // a look the server ended at once with nothing: another tab (or loop) looks too; don't race it
      quick = commands.length === 0 && Date.now() - started < QUICK_LOOK_MS ? quick + 1 : 0;
      if (quick >= QUICK_LOOKS) {
        if (quick === QUICK_LOOKS) handleBridgeLog({ who: "tab", text: "Another tab seems to be on this pairing too: looking less often", failed: true });
        await deps.sleep(QUICK_PAUSE_MS);
      }
      if (failures > 0) handleBridgeLog({ who: "tab", text: "Back in touch with the server" });
      failures = 0;
      handleBridgeStatus(bridge);
      for (const delivered of commands) await perform(mine.id, delivered);
      void autoplay(mine);
    } catch (error) {
      if (mine.stopped) return;
      if (error instanceof ApiError && (error.status === 404 || error.status === 401 || error.status === 409)) {
        // ended (disconnected, signed out) or taken over by another tab: nothing more to look for here
        mine.stopped = true;
        if (loop === mine) loop = null;
        remember(null);
        handleBridgeOff(
          error.status === 404 ? "The pairing was ended" : error.status === 401 ? "Signed out: the bridge is off" : "Another tab took the bridge over: it works there now",
        );
        return;
      }
      failures += 1;
      // said once a streak, in the card: a command taken but never answered shows why (#416)
      if (failures === 1) handleBridgeLog({ who: "tab", text: `Lost touch with the server (${reason(error)}): trying again`, failed: true });
      handleBridgeOnline(false);
      await deps.sleep(Math.min(30_000, 1000 * 2 ** Math.min(failures, 5)));
    }
  }
}

// --- the agent's commands -------------------------------------------------------------------------------

function describe(command: PageCommand): string {
  switch (command.type) {
    case "state":
      return "Read this tab's state";
    case "cores":
      return `Set Cores to use to ${command.count}`;
    case "exam":
      return `Test a network on map${command.maps.length > 1 ? "s" : ""} ${command.maps.join(", ")}${command.difficulty ? ` (${command.difficulty})` : ""}`;
    case "leave":
      return "Leave the training this tab plays";
    case "say":
      return command.text;
    case "reload":
      return command.now ? "Reload this page now" : "Reload this page (once the generation under way is saved)";
    case "watch":
      return `Watch a game on map ${command.map}${command.difficulty ? ` (${command.difficulty})` : ""}`;
    case "lite":
      return describeLite(command);
  }
}

async function perform(id: string, delivered: DeliveredCommand): Promise<void> {
  if (delivered.notice !== null) {
    handleBridgeLog({ who: "agent", text: delivered.notice });
    return;
  }
  const command = delivered.command as PageCommand;
  handleBridgeLog({ who: "agent", text: describe(command) });
  try {
    const data = await execute(id, delivered.id, command);
    await labBridgeApiClient.answer(id, { id: delivered.id, ok: true, data });
  } catch (error) {
    const message = reason(error);
    handleBridgeLog({ who: "tab", text: `Couldn't: ${message}`, failed: true });
    await labBridgeApiClient.answer(id, { id: delivered.id, ok: false, error: message.slice(0, 1000) }).catch(() => {});
  }
}

/**
 * What this tab's memory is made of (#416: Chrome killed the tab mid-training): each worker's WebAssembly memories
 * after its last game, their sum, and the page's own JavaScript heap (Chrome's `performance.memory`, else null).
 */
function memoryOf(lanes: LaneProgress[]) {
  const workers = lanes.filter((lane) => lane.memory).map((lane) => ({ slot: lane.slot, games: lane.games, ...lane.memory! }));
  const heap = (globalThis.performance as (Performance & { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }) | undefined)?.memory;
  return {
    workersMB: workers.reduce((sum, worker) => sum + worker.engineMB + worker.decoderMB, 0),
    pageHeapMB: heap ? Math.round(heap.usedJSHeapSize / (1024 * 1024)) : null,
    pageHeapLimitMB: heap ? Math.round(heap.jsHeapSizeLimit / (1024 * 1024)) : null,
    workers,
  };
}

/** What the agent reads of this tab. */
export function bridgeState() {
  const lab = $lab.getValue();
  const busy = labBusy();
  const run = lab.run && lab.run.phase !== "ended" ? lab.run : null;
  const training = run ? lab.trainings.find((item) => item.id === run.trainingId) : null;
  return {
    browser: deps.browser(),
    cores: lab.cores,
    coresToUse: lab.coresToUse,
    training: run
      ? {
          id: run.trainingId,
          name: training?.name ?? null,
          phase: run.phase,
          workers: run.workers,
          gamesPlayedHere: run.games,
          lastGameS: run.lastGameS,
          generation: training?.generation ?? null,
          progress: training?.progress ?? null,
          memory: memoryOf(run.lanes),
        }
      : null,
    lastRun: lab.run?.phase === "ended" ? { id: lab.run.trainingId, message: lab.run.message, failed: lab.run.failed } : null,
    exam: busy.exam ? $labBridge.getValue().exam : null,
    watch: watching,
    loadedAt: PAGE_LOADED_AT,
    pageHeapMB: memoryOf([]).pageHeapMB,
    reloading: reloading ? (busy.training && leavingAfterGeneration() ? "after this generation" : "now") : null,
  };
}

async function execute(id: string, commandId: number, command: PageCommand): Promise<unknown> {
  switch (command.type) {
    case "state":
      return bridgeState();
    case "cores":
      setCoresToUse(command.count);
      return { cores: $lab.getValue().cores, coresToUse: $lab.getValue().coresToUse };
    case "leave": {
      const training = labBusy().training;
      if (!training) throw new Error("This tab isn't playing a training");
      leaveTraining();
      return { left: training };
    }
    case "say":
      return { shown: true };
    case "exam":
      return startExam(id, commandId, command);
    case "reload":
      return startReload(id, command.now ?? false);
    case "watch":
      return startWatch(id, commandId, command);
    case "lite": {
      // the /lite page's training (#469): loaded here only when asked for
      const { liteCommand } = await import("@/store/actions/lite");
      return liteCommand(command);
    }
  }
}

/**
 * A network the agent named, if this browser can play it; with `tweak`, its outputs' biases nudged (named so:
 * "G.8 (dear+2)"), an output it doesn't have refused.
 */
async function playableNetwork(networkId: string, tweak?: OutputTweak): Promise<PublicNetwork> {
  const { networks } = await networksApiClient.list();
  const network = networks.find((item) => item.id === networkId);
  if (!network) throw new Error("No kept network has that id");
  if (!NETWORK_VERSIONS.includes(network.inputVersion)) throw new Error("That network was trained on other inputs: it can't play any more");
  if (!Object.values(tweak ?? {}).some((delta) => delta !== 0)) return network;
  try {
    const { weights, label } = tweakWeights(network, tweak!);
    return { ...network, name: `${network.name} (${label})`, weights };
  } catch (error) {
    throw new Error(`“${network.name}” has ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** A network played with what-ifs on top is named so: "H.16 (hold ×1.5)", "H.16 (spread, guard 1)". */
function withRuleName(network: PublicNetwork, hold?: HoldRule, play?: PlayOptions): PublicNetwork {
  const label = [hold ? holdLabel(hold) : "", play ? playLabel(play) : ""].filter(Boolean).join(", ");
  return label ? { ...network, name: `${network.name} (${label})` } : network;
}

/** A playbook plays instead of the network: the test is named after it ("Playbook arty-1"). */
const withPlaybook = (network: PublicNetwork, playbook?: Record<string, unknown>): PublicNetwork =>
  playbook ? { ...network, name: `Playbook ${typeof playbook.name === "string" ? playbook.name : "plan"}` } : network;

/**
 * Answers at once, then: leaves the training (once its generation is saved, or at once), cuts a test, and reloads
 * the page. Nothing new starts meanwhile; after the reload the pairing carries on and the training is taken again.
 */
function startReload(id: string, now: boolean) {
  const busy = labBusy();
  if (reloading) {
    // asked again: "now" hurries a reload that waited for the generation's end
    if (now && !reloading.now) {
      reloading.now = true;
      if (busy.training) leaveTraining();
    }
    return { reloading: true, training: busy.training, exam: busy.exam, when: "already asked" };
  }
  reloading = { now };
  if (busy.exam) stopExam();
  if (busy.training) leaveTraining({ afterGeneration: !now });
  const when = busy.training && !now ? "after this generation" : "now";
  handleBridgeLog({ who: "tab", text: busy.training && !now ? "Reloading once this generation is saved" : "Reloading" });
  void reloadWhenIdle(id);
  return { reloading: true, training: busy.training, exam: busy.exam, when, loadedAt: PAGE_LOADED_AT };
}

async function reloadWhenIdle(id: string): Promise<void> {
  while (labBusy().training || labBusy().exam) await deps.sleep(RELOAD_LOOK_MS);
  await labBridgeApiClient.event(id, { kind: "page", text: "Reloading the page", data: { loadedAt: PAGE_LOADED_AT } }).catch(() => {});
  deps.reload();
}

/** The game the agent watches (one at a time), until its numbers are sent. */
let watching: { network: string; map: string } | null = null;

/** Starts the game and answers at once; its numbers go to the agent as a `watch` event (the person can watch it on /lab/watch). */
async function startWatch(id: string, watchId: number, command: WatchCommand) {
  if (watching) throw new Error(`A game is being watched already (${watching.network} on map ${watching.map})`);
  const network = withPlaybook(withRuleName(await playableNetwork(command.networkId, command.tweak), command.hold, command.play), command.playbook);
  const settings = {
    difficulty: command.difficulty ?? NEW_TRAINING_DIFFICULTY,
    decideEveryS: command.decideEveryS ?? 20,
    maxS: command.maxS ?? WHOLE_GAME_S,
  };
  const title = `${network.name} · map ${command.map}`;
  watching = { network: network.name, map: command.map };
  handleBridgeLog({ who: "tab", text: `Watching “${network.name}” on map ${command.map} against ${settings.difficulty}` });
  void watchGame({
    title,
    seed: command.map,
    weights: network.weights,
    hidden: network.hidden,
    version: network.inputVersion,
    hold: command.hold,
    play: command.play,
    playbook: command.playbook,
    frameEveryS: 2,
    ...settings,
  }).then(async () => {
    watching = null;
    const watched = $watch.getValue();
    const base = { watchId, networkId: network.id, network: network.name, map: command.map, ...settings };
    if (watched.phase !== "done" || !watched.scene) {
      const message = watched.message ?? "The game didn't end";
      handleBridgeLog({ who: "tab", text: `Watch failed: ${message}`, failed: true });
      await labBridgeApiClient.event(id, { kind: "watch", text: `Watch failed: ${message}`, data: { ...base, error: message } }).catch(() => {});
      return;
    }
    const summary = summarizeBattle(watched.scene, watched.frames, watched.kills, watched.result);
    const [us, them] = summary.sides;
    const text = `“${network.name}” on map ${command.map}: ${summary.result ?? "no result"}, ${summary.scores[us] ?? 0}–${summary.scores[them] ?? 0} at ${summary.timeS}s`;
    handleBridgeLog({ who: "tab", text: `Watched: ${text}` });
    // the decisions, a line each (#416): what the commander did and what the game refused
    const log = watched.result?.log;
    await labBridgeApiClient.event(id, { kind: "watch", text, data: { ...base, summary, ...(log ? { log } : {}) } }).catch(() => {});
  });
  return { watchId, network: network.name, map: command.map, ...settings };
}

/** Starts the test and answers at once; its result goes to the agent as an `exam` event. */
async function startExam(id: string, examId: number, command: ExamCommand) {
  const busy = labBusy();
  if (busy.training) throw new Error("This tab is playing a training: leave it first (or wait for it to end)");
  if (busy.exam) throw new Error("A test is under way in this tab already");
  const network = withPlaybook(withRuleName(await playableNetwork(command.networkId, command.tweak), command.hold, command.play), command.playbook);
  // a duel (#416): the other side is a kept network (or a playbook), not the built-in AI
  const rival = command.rival ? withPlaybook(await playableNetwork(command.rival.networkId), command.rival.playbook) : null;
  const side = command.side ?? "blue";
  const settings = {
    difficulty: command.difficulty ?? NEW_TRAINING_DIFFICULTY,
    decideEveryS: command.decideEveryS ?? 20,
    maxS: command.maxS ?? WHOLE_GAME_S,
    ...(rival ? { opponent: rival.name, side } : {}),
  };
  const against = rival ? `“${rival.name}” (we play ${side})` : settings.difficulty;
  handleBridgeExam({ network: network.name, played: 0, games: command.maps.length });
  handleBridgeLog({ who: "tab", text: `Testing “${network.name}” on ${command.maps.length} map${command.maps.length > 1 ? "s" : ""} against ${against}` });
  const running = examHere({
    weights: network.weights,
    hidden: network.hidden,
    version: network.inputVersion,
    hold: command.hold,
    play: command.play,
    playbook: command.playbook,
    ...(rival
      ? { rival: { weights: rival.weights, hidden: rival.hidden, version: rival.inputVersion, playbook: command.rival!.playbook }, side }
      : {}),
    maps: command.maps,
    ...settings,
    onGame: () => handleBridgeExamGame(),
  });
  void running.then(
    async ({ exam, games }) => {
      const text = `“${network.name}”: ${exam.wins} won, ${exam.losses} lost of ${exam.games}, lead ${exam.lead}, fitness ${exam.fitness}`;
      handleBridgeExam(null);
      handleBridgeLog({ who: "tab", text: `Test over: ${text}` });
      await labBridgeApiClient
        .event(id, { kind: "exam", text, data: { examId, networkId: network.id, network: network.name, maps: command.maps, ...settings, exam, games } })
        .catch(() => {});
      void (loop && autoplay(loop));
    },
    async (error: unknown) => {
      const message = reason(error);
      handleBridgeExam(null);
      handleBridgeLog({ who: "tab", text: `Test failed: ${message}`, failed: true });
      await labBridgeApiClient.event(id, { kind: "exam", text: `Test failed: ${message}`, data: { examId, error: message } }).catch(() => {});
    },
  );
  return { examId, network: network.name, games: command.maps.length, ...settings };
}

// --- playing the queued trainings ----------------------------------------------------------------------

/** A browser training no tab plays: queued, or its tab gone (its lease ran out). */
export const waitsForBrowser = (training: PublicTraining, now = Date.now()) =>
  training.runner === "browser" &&
  (training.status === "queued" || (training.status === "running" && (!training.leaseUntil || Date.parse(training.leaseUntil) <= now)));

/** While paired and idle: plays the oldest training waiting for a browser, then looks for the next. */
async function autoplay(mine: { id: string; stopped: boolean }): Promise<void> {
  if (autoplaying || reloading || mine.stopped || $labBridge.getValue().phase !== "paired") return;
  const busy = labBusy();
  if (busy.training || busy.exam) return;
  autoplaying = true;
  let next: PublicTraining | undefined;
  try {
    const { trainings } = await trainingsApiClient.list();
    const now = Date.now();
    next = trainings
      .filter((training) => waitsForBrowser(training, now) && (skipUntil.get(training.id) ?? 0) <= now)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  } catch {
    next = undefined; // the next look tries again
  } finally {
    autoplaying = false;
  }
  if (!next || reloading || mine.stopped || labBusy().training || labBusy().exam) return;
  // one browser training at a time on this computer: not while another tab of this browser plays one. Another
  // computer's tab (a second Mac on the same account) doesn't count (#416: it used to block every other computer)
  if (trainingPlayedNearby()) return;
  const training = next;
  handleBridgeLog({ who: "tab", text: `Playing “${training.name}” here` });
  await labBridgeApiClient.event(mine.id, { kind: "training", text: `Started “${training.name}”`, data: { id: training.id, state: "started" } }).catch(() => {});
  await trainHere(training.id);
  const run = $lab.getValue().run;
  const ended = run?.trainingId === training.id && run.phase === "ended" ? run : null;
  const text = `“${training.name}”: ${ended?.message ?? "ended"}`;
  handleBridgeLog({ who: "tab", text, failed: Boolean(ended?.failed) });
  if (ended?.failed) skipUntil.set(training.id, Date.now() + RETRY_FAILED_MS);
  if (!mine.stopped) {
    await labBridgeApiClient
      .event(mine.id, { kind: "training", text, data: { id: training.id, state: "ended", message: ended?.message ?? null, failed: Boolean(ended?.failed) } })
      .catch(() => {});
    void autoplay(mine);
  }
}
