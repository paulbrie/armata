import type { HoldRule } from "@/lib/armata/tnn/hold";
import type { PlayOptions } from "@/lib/armata/tnn/policy";
import { $lab } from "@/store/subjects";
import type { GameReport } from "@/lib/armata/sim/frames";
import {
  handleCoresToUse,
  handleLabCores,
  handleLabNotice,
  handleRunCleared,
  handleRunEnded,
  handleRunGame,
  handleRunLanes,
  handleRunPlaying,
  handleRunStarting,
  handleRunStopping,
  handleTrainingSaved,
  labErrorMessage,
} from "@/store/handlers/lab";
import { refreshTrainings } from "@/store/actions/lab";
import { labMapsApiClient, networksApiClient, trainingsApiClient } from "@/services/client/tnn-api-client";
import { ApiError } from "@/services/client/base-api-client";
import { withBasePath } from "@/lib/base-path";
import { findEngine, type EngineFiles } from "@/lib/armata/lab/engine";
import { LabPool, MAX_LANES, type LaneStatus, type WorkerLike } from "@/lib/armata/lab/pool";
import { browserEvaluator } from "@/lib/armata/lab/evaluate";
import type { RivalJob } from "@/lib/armata/lab/protocol";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import { duelMapKey, mapKey } from "@/lib/armata/sim/maps";
import { runTraining, type TrainingStore } from "@/lib/armata/tnn/trainer";
import { examine, type EsState, type Exam } from "@/lib/armata/tnn/es";
import type { TrainingProgress, TrainingReport, TrainingStatus } from "@/schemas/entities/tnn";

/**
 * This tab plays a training on its own computer (knowledge/tnn.md, "In the browser"): it claims it (a lease the
 * reports renew), runs the evolution here, plays the games in Web Workers on Armata's engine, and saves each
 * whole generation to the server, as `npm run trainer` does. Module state: it goes on while the person moves
 * between the app's pages, and ends with the tab (the lease runs out; another tab, or this one later, carries
 * it on from its last generation).
 */

/** The game worker's address (public/lab/, built by `npm run lab:build`). */
export const LAB_WORKER_PATH = "/lab/sim-worker.js";
/** Progress (a report per game) is sent at most this often; status asks renew the lease meanwhile. */
export const PROGRESS_EVERY_MS = 3000;
/** Where this browser remembers the cores it trains on (localStorage). */
export const CORES_KEY = "armata_lab_cores";

/**
 * Where this browser's tabs say one of them plays a training (localStorage: shared by the tabs of this browser on this
 * computer, not by another computer's, #416). The tab playing renews it; a tab that died leaves one that runs out.
 */
export const PLAYING_KEY = "armata_lab_playing";
export const PLAYING_TTL_MS = 90_000;
const PLAYING_BEAT_MS = 30_000;

type CoresStorage = Pick<Storage, "getItem" | "setItem"> & Partial<Pick<Storage, "removeItem">>;

export interface LabRunDeps {
  findEngine: () => Promise<EngineFiles>;
  spawn: () => WorkerLike;
  cores: () => number;
  storage: () => CoresStorage | null;
}

const browserDeps: LabRunDeps = {
  findEngine: () => findEngine(),
  spawn: () => new Worker(withBasePath(LAB_WORKER_PATH), { type: "module", name: "armata-lab" }) as unknown as WorkerLike,
  cores: () => (typeof navigator === "undefined" ? 1 : navigator.hardwareConcurrency || 2),
  storage: () => {
    try {
      return typeof localStorage === "undefined" ? null : localStorage;
    } catch {
      return null; // storage blocked: the choice lasts as long as the page
    }
  },
};

let deps: LabRunDeps = browserDeps;
/** The training this tab plays; `leaveAfterGeneration`: it leaves once the generation under way is saved. */
let active: { id: string; controller: AbortController; pool: LabPool | null; leaveAfterGeneration: boolean } | null = null;
let engine: Promise<EngineFiles> | null = null;
const maps = new Map<string, Promise<WasmMapSource>>();

/** Tests: fake workers and engine. */
export function setLabRunDeps(next: Partial<LabRunDeps> | null): void {
  deps = next ? { ...browserDeps, ...next } : browserDeps;
  engine = null;
  maps.clear();
}

/** The most cores this tab may train on: all of them (a game each), up to the pool's lanes. */
export function maxCoresToUse(cores: number): number {
  return Math.max(1, Math.min(cores, MAX_LANES));
}

/** Until chosen: half the computer's cores, so this tab, the person's other tabs and the computer stay responsive. */
export function defaultCoresToUse(cores: number): number {
  return Math.max(1, Math.min(Math.floor(cores / 2), MAX_LANES));
}

function storedCores(): number | null {
  try {
    const value = Number(deps.storage()?.getItem(CORES_KEY));
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Tells the page how many cores this computer has, and how many this browser trains on (as chosen before). */
export function readLabCores(): void {
  const cores = deps.cores();
  handleLabCores(cores, Math.min(storedCores() ?? defaultCoresToUse(cores), maxCoresToUse(cores)));
}

/** The cores this tab trains on (a game each), remembered by this browser; a training under way follows at once. */
export function setCoresToUse(value: number): void {
  const cores = $lab.getValue().cores || deps.cores();
  const chosen = Math.max(1, Math.min(Math.floor(value) || 1, maxCoresToUse(cores)));
  try {
    deps.storage()?.setItem(CORES_KEY, String(chosen));
  } catch {
    // storage full or blocked: the choice still holds for this page
  }
  handleCoresToUse(chosen);
  active?.pool?.resize(chosen);
  examining?.pool?.resize(chosen);
}

/**
 * Each core reports its game every ~0.4 s (16 cores: ~40 times a second); the page shows them at most this often, all
 * at once: one store update and one render instead of dozens (#416: the tab stayed responsive).
 */
export const LANES_EVERY_MS = 500;

/** Gathers the cores' news (the latest per core) and hands them over together, at most every `ms`. */
export function laneBatcher(apply: (updates: [number, LaneStatus | null][]) => void, ms = LANES_EVERY_MS) {
  const pending = new Map<number, LaneStatus | null>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (pending.size === 0) return;
    const updates = [...pending];
    pending.clear();
    apply(updates);
  };
  return {
    push: (slot: number, status: LaneStatus | null) => {
      pending.set(slot, status);
      timer ??= setTimeout(flush, ms);
    },
    flush,
    cancel: () => {
      if (timer) clearTimeout(timer);
      timer = null;
      pending.clear();
    },
  };
}

/** The cores this tab trains on now (read from the browser if the page hasn't yet). */
function coresToUse(): number {
  if (!$lab.getValue().coresToUse) readLabCores();
  return $lab.getValue().coresToUse;
}

/** The engine's files on armata.game, looked up once per page (a failure is retried next time). */
export function labEngineFiles(): Promise<EngineFiles> {
  return (engine ??= deps.findEngine().catch((error: unknown) => {
    engine = null;
    throw error;
  }));
}

/** A game worker (public/lab/sim-worker.js; tests: a fake). */
export function spawnLabWorker(): WorkerLike {
  return deps.spawn();
}

/**
 * A map's tick-0 state and briefing from the server, once per page, seed and built-in AI's level; `duel` (#416): the
 * map with no built-in AI, both sides' seats (the difficulty doesn't count).
 */
export function mapOf(seed: string, difficulty?: string, duel = false): Promise<WasmMapSource> {
  const key = duel ? `${seed}-duel` : difficulty && difficulty !== "easy" ? `${seed}-${difficulty}` : seed;
  let map = maps.get(key);
  if (!map) {
    // the map asked for, or a refusal: a server running older code once answered the easy map for a medium one
    // (its key without "-medium"), which a worker can only refuse mid-training
    const wanted = duel ? duelMapKey({ map: { seed } }) : mapKey({ map: { seed }, difficulty });
    map = labMapsApiClient.map(seed, difficulty, duel).then(({ map: answered }) => {
      if (answered.key !== wanted) {
        throw new Error(
          `The server sent the map ${answered.key} when asked for ${wanted}: it may be running older code. Restart it, then reload this page.`,
        );
      }
      return answered;
    });
    map.catch(() => maps.delete(key));
    maps.set(key, map);
  }
  return map;
}

const warnOnLeave = (event: BeforeUnloadEvent) => {
  // the training carries on later from its last generation, but this generation's games are lost
  event.preventDefault();
};

const consoleLog = {
  info: (...args: unknown[]) => console.info("[lab]", ...args),
  error: (...args: unknown[]) => console.error("[lab]", ...args),
};

/** Another tab of this browser plays a training now (its mark in localStorage hasn't run out). */
export function trainingPlayedNearby(now = Date.now()): boolean {
  try {
    const raw = deps.storage()?.getItem(PLAYING_KEY);
    if (!raw) return false;
    const mark = JSON.parse(raw) as { token?: unknown; until?: unknown };
    return typeof mark.until === "number" && mark.until > now && (!active || mark.token !== playingToken);
  } catch {
    return false;
  }
}

/** This tab's mark while it plays (the token tells its own mark from another tab's). */
let playingToken: string | null = null;

function markPlaying(token: string | null): void {
  try {
    const storage = deps.storage();
    if (!storage) return;
    if (token) storage.setItem(PLAYING_KEY, JSON.stringify({ token, until: Date.now() + PLAYING_TTL_MS }));
    else if (playingToken) {
      const raw = storage.getItem(PLAYING_KEY);
      if (raw && (JSON.parse(raw) as { token?: unknown }).token === playingToken) storage.removeItem?.(PLAYING_KEY);
    }
  } catch {
    // storage blocked: other tabs of this browser can't tell, as before the mark
  }
}

/** Plays the training here until it ends, is stopped, or `leaveTraining()`. Resolves when it is over. */
export async function trainHere(id: string): Promise<void> {
  if (active) {
    handleLabNotice("This tab is already training: one training at a time");
    return;
  }
  if (examining) {
    handleLabNotice("This tab is testing a network: the training can start once the test is over");
    return;
  }
  const controller = new AbortController();
  const here = { id, controller, pool: null as LabPool | null, leaveAfterGeneration: false };
  active = here;
  handleRunStarting(id, coresToUse());
  if (typeof window !== "undefined") window.addEventListener("beforeunload", warnOnLeave);
  // the other tabs of this browser (this computer) leave queued trainings alone meanwhile
  playingToken = `${id}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
  markPlaying(playingToken);
  const beat = setInterval(() => markPlaying(playingToken), PLAYING_BEAT_MS);

  let pool: LabPool | null = null;
  const lanes = laneBatcher(handleRunLanes);
  let leaseId: string | null = null;
  let lost = false;
  let progressTimer: ReturnType<typeof setTimeout> | null = null;
  let progressSent = 0;
  let pending: TrainingProgress | null | undefined;

  const report = async (body: TrainingReport) => {
    try {
      return await trainingsApiClient.report(id, body);
    } catch (error) {
      // another tab took it over, or it was stopped while this one slept: this tab stops playing it
      if (error instanceof ApiError && error.status === 409) lost = true;
      throw error;
    }
  };
  const flushProgress = async () => {
    progressTimer = null;
    if (pending === undefined || !leaseId) return;
    const progress = pending;
    pending = undefined;
    progressSent = Date.now();
    await report({ op: "progress", leaseId, progress }).catch(() => {});
  };

  try {
    const claimed = await trainingsApiClient.claim(id);
    handleTrainingSaved(claimed.training);
    const { run } = claimed;
    leaseId = run.leaseId;
    const files = await labEngineFiles();
    // the tab's choice, not the training's `parallel` (that one is the server trainer's): it may change as it plays
    pool = new LabPool({ size: coresToUse(), spawn: deps.spawn, engine: files, onLane: lanes.push });
    here.pool = pool;
    handleRunPlaying(files.wasm.split("/").pop() ?? files.wasm);

    const lease = run.leaseId;
    const store: TrainingStore = {
      saveStart: async (state: EsState) => {
        await report({ op: "start", leaseId: lease, state });
      },
      saveGeneration: async (state: EsState, line) => {
        await report({ op: "generation", leaseId: lease, state, line });
        // asked to leave at the end of a generation (the bridge's reload): nothing played is lost
        if (here.leaveAfterGeneration) controller.abort();
      },
      progress: async (progress) => {
        pending = progress;
        const wait = PROGRESS_EVERY_MS - (Date.now() - progressSent);
        if (wait <= 0) await flushProgress();
        else progressTimer ??= setTimeout(() => void flushProgress(), wait);
      },
      status: async (): Promise<TrainingStatus | null> => {
        try {
          const { status } = await report({ op: "status", leaseId: lease });
          if (status === "stopping") handleRunStopping();
          return status;
        } catch (error) {
          if (lost) return "stopped";
          throw error;
        }
      },
      end: async (status, error) => {
        await report({ op: "end", leaseId: lease, status, error: error ?? null }).catch((failure: unknown) => {
          if (!lost) throw failure;
        });
      },
    };

    // a rival (#416): the kept network its duels are against
    const rival = run.config.rival ? await rivalOf(run.config.rival) : null;
    const end = await runTraining({
      job: { config: run.config, state: run.state as EsState | null, from: run.from },
      store,
      evaluator: (signal, onGame) =>
        browserEvaluator({
          pool: pool!,
          map: mapOf,
          hidden: run.config.hidden,
          decideEveryS: run.config.decideEveryS,
          maxS: run.config.maxS,
          difficulty: run.config.difficulty,
          version: run.config.version,
          ...(rival ? { rival, mixed: true } : {}),
          signal,
          onGame: (game, result) => {
            handleRunGame(Math.round(result.ms / 100) / 10);
            onGame({ seed: game.seed, us: result.scores.us, them: result.scores.them, result: result.result, seconds: Math.round(result.ms / 1000) });
          },
        }),
      log: consoleLog,
      signal: controller.signal,
    });
    if (end === "interrupted") {
      // left by this tab: back in the queue, carried on from its last whole generation
      await report({ op: "release", leaseId: lease }).catch(() => {});
      handleRunEnded("Left: it waits for a browser to carry it on");
    } else if (lost) handleRunEnded("Another tab took it over, or it was stopped while this tab was away");
    else if (end === "failed") {
      forgetGameFiles();
      handleRunEnded("The training failed: its error is on it", true);
    }
    else handleRunEnded(end === "finished" ? "Finished" : "Stopped");
  } catch (error) {
    forgetGameFiles();
    if (leaseId && !lost) await report({ op: "release", leaseId }).catch(() => {});
    // the engine's or the workers' own reasons are worth reading; the API's are mapped as everywhere else
    handleRunEnded(error instanceof ApiError || !(error instanceof Error) ? labErrorMessage(error) : error.message, true);
  } finally {
    if (progressTimer) clearTimeout(progressTimer);
    lanes.cancel();
    pool?.close();
    clearInterval(beat);
    markPlaying(null);
    playingToken = null;
    active = null;
    if (typeof window !== "undefined") window.removeEventListener("beforeunload", warnOnLeave);
    await refreshTrainings();
  }
}

// --- a test of a network (the bridge's `exam`, #415) ---------------------------------------------------

let examining: { controller: AbortController; pool: LabPool | null } | null = null;

export interface ExamRequest {
  weights: number[];
  hidden: number;
  /** the network's version (absent: the current one) */
  version?: number;
  /** a what-if rule on top of the network (tnn/hold.ts) */
  hold?: HoldRule;
  /** what-ifs on how the army is placed (tnn/policy.ts) */
  play?: PlayOptions;
  /** a hand-written strategy played instead (lib/armata/playbook) */
  playbook?: Record<string, unknown>;
  /** a duel (#416): the other side is this commander, not the built-in AI */
  rival?: RivalJob;
  /** a duel's side of ours (absent: blue) */
  side?: string;
  /** the maps it plays, once each */
  maps: string[];
  difficulty?: string;
  decideEveryS: number;
  maxS: number;
  /** after each game */
  onGame?: (game: ExamGame) => void;
}

export interface ExamGame {
  seed: string;
  result: string | null;
  us: number;
  them: number;
  finished: boolean;
  battleS: number;
  /** wall-clock seconds it took */
  seconds: number;
  /** what was bought and who killed whom (#416, sim/frames.ts `reportOf`) */
  report?: GameReport;
}

/**
 * Plays a network once on each map, in this tab's workers (its "Cores to use"), scored as a training's exam. One at a
 * time, and never beside a training (they would share the cores): refused while either runs.
 */
export async function examHere(request: ExamRequest): Promise<{ exam: Exam; games: ExamGame[] }> {
  if (active) throw new Error("This tab is playing a training: leave it (or wait for it to end) before a test");
  if (examining) throw new Error("A test is under way in this tab already");
  const here = { controller: new AbortController(), pool: null as LabPool | null };
  examining = here;
  const games: ExamGame[] = [];
  try {
    const files = await labEngineFiles();
    here.pool = new LabPool({ size: coresToUse(), spawn: deps.spawn, engine: files });
    const evaluate = browserEvaluator({
      pool: here.pool,
      map: mapOf,
      hidden: request.hidden,
      decideEveryS: request.decideEveryS,
      maxS: request.maxS,
      difficulty: request.difficulty,
      version: request.version,
      hold: request.hold,
      play: request.play,
      playbook: request.playbook,
      rival: request.rival,
      side: request.side,
      signal: here.controller.signal,
      onGame: (game, result) => {
        const played: ExamGame = {
          seed: game.seed,
          result: result.result ?? null,
          us: result.scores.us,
          them: result.scores.them,
          finished: result.finished,
          battleS: Math.round(result.timeS),
          seconds: Math.round(result.ms / 1000),
          ...(result.report ? { report: result.report } : {}),
        };
        games.push(played);
        request.onGame?.(played);
      },
    });
    const exam = await examine(request.weights, request.maps, evaluate);
    return { exam, games };
  } catch (error) {
    forgetGameFiles();
    throw error;
  } finally {
    here.pool?.close();
    if (examining === here) examining = null;
  }
}

/** A kept network as a duel's other side (#416). */
async function rivalOf(networkId: string): Promise<RivalJob> {
  const { networks } = await networksApiClient.list();
  const network = networks.find((item) => item.id === networkId);
  if (!network) throw new Error("The training's rival is no kept network of yours (deleted?)");
  return { weights: network.weights, hidden: network.hidden, version: network.inputVersion };
}

/** Cuts the test under way (it fails with the abort). */
export function stopExam(): void {
  examining?.controller.abort();
}

/** Is this tab playing a training or a test? */
export function labBusy(): { training: string | null; exam: boolean } {
  return { training: active?.id ?? null, exam: examining !== null };
}

/**
 * Stops playing here: at once (the generation under way is cut), or `afterGeneration` (once it is saved); the
 * training waits for a browser to carry it on from its last whole generation.
 */
export function leaveTraining({ afterGeneration = false }: { afterGeneration?: boolean } = {}): void {
  if (!active) return;
  if (afterGeneration) {
    active.leaveAfterGeneration = true;
    return;
  }
  handleRunStopping();
  active.controller.abort();
}

/** Is this tab leaving its training once the generation under way is saved? */
export function leavingAfterGeneration(): boolean {
  return active?.leaveAfterGeneration ?? false;
}

/**
 * Forgets the maps this page fetched and the engine it looked up. After a game failed (most often armata.game
 * updated its engine: the server's simulation, fetched again, makes the maps anew), the next one fetches both
 * again instead of the refused copies.
 */
export function forgetGameFiles(): void {
  maps.clear();
  engine = null;
}

/** Is this tab playing that training? */
export function isTrainingHere(id: string): boolean {
  return active?.id === id;
}

export function clearRunNote(): void {
  handleRunCleared();
}
