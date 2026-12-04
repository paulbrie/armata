import { $lab } from "@/store/subjects";
import {
  handleLabCores,
  handleLabNotice,
  handleRunCleared,
  handleRunEnded,
  handleRunGame,
  handleRunPlaying,
  handleRunStarting,
  handleRunStopping,
  handleTrainingSaved,
  labErrorMessage,
} from "@/store/handlers/lab";
import { refreshTrainings } from "@/store/actions/lab";
import { labMapsApiClient, trainingsApiClient } from "@/services/client/tnn-api-client";
import { ApiError } from "@/services/client/base-api-client";
import { withBasePath } from "@/lib/base-path";
import { findEngine, type EngineFiles } from "@/lib/armata/lab/engine";
import { LabPool, type WorkerLike } from "@/lib/armata/lab/pool";
import { browserEvaluator } from "@/lib/armata/lab/evaluate";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import { runTraining, type TrainingStore } from "@/lib/armata/tnn/trainer";
import type { EsState } from "@/lib/armata/tnn/es";
import type { TrainingConfig, TrainingProgress, TrainingReport, TrainingStatus } from "@/schemas/entities/tnn";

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

export interface LabRunDeps {
  findEngine: () => Promise<EngineFiles>;
  spawn: () => WorkerLike;
  cores: () => number;
}

const browserDeps: LabRunDeps = {
  findEngine: () => findEngine(),
  spawn: () => new Worker(withBasePath(LAB_WORKER_PATH), { type: "module", name: "armata-lab" }) as unknown as WorkerLike,
  cores: () => (typeof navigator === "undefined" ? 1 : navigator.hardwareConcurrency || 2),
};

let deps: LabRunDeps = browserDeps;
let active: { id: string; controller: AbortController } | null = null;
let engine: Promise<EngineFiles> | null = null;
const maps = new Map<string, Promise<WasmMapSource>>();

/** Tests: fake workers and engine. */
export function setLabRunDeps(next: Partial<LabRunDeps> | null): void {
  deps = next ? { ...browserDeps, ...next } : browserDeps;
  engine = null;
  maps.clear();
}

/** Games at once: the training's `parallel`, but one core is left to the page (and the person). */
export function workersFor(config: Pick<TrainingConfig, "parallel">, cores: number): number {
  return Math.max(1, Math.min(config.parallel, cores - 1, 16));
}

/** Tells the page how many cores this computer has (the lab's form offers that many workers). */
export function readLabCores(): void {
  handleLabCores(deps.cores());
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

/** A map's tick-0 state and briefing from the server, once per page and seed. */
export function mapOf(seed: string): Promise<WasmMapSource> {
  let map = maps.get(seed);
  if (!map) {
    map = labMapsApiClient.map(seed).then((response) => response.map);
    map.catch(() => maps.delete(seed));
    maps.set(seed, map);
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

/** Plays the training here until it ends, is stopped, or `leaveTraining()`. Resolves when it is over. */
export async function trainHere(id: string): Promise<void> {
  if (active) {
    handleLabNotice("This tab is already training: one training at a time");
    return;
  }
  const controller = new AbortController();
  active = { id, controller };
  const training = $lab.getValue().trainings.find((item) => item.id === id);
  handleRunStarting(id, workersFor(training?.config ?? { parallel: 1 }, deps.cores()));
  if (typeof window !== "undefined") window.addEventListener("beforeunload", warnOnLeave);

  let pool: LabPool | null = null;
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
    const workers = workersFor(run.config, deps.cores());
    pool = new LabPool({ size: workers, spawn: deps.spawn, engine: files });
    handleRunPlaying(files.wasm.split("/").pop() ?? files.wasm);

    const lease = run.leaseId;
    const store: TrainingStore = {
      saveStart: async (state: EsState) => {
        await report({ op: "start", leaseId: lease, state });
      },
      saveGeneration: async (state: EsState, line) => {
        await report({ op: "generation", leaseId: lease, state, line });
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
    else if (end === "failed") handleRunEnded("The training failed: its error is on it", true);
    else handleRunEnded(end === "finished" ? "Finished" : "Stopped");
  } catch (error) {
    if (leaseId && !lost) await report({ op: "release", leaseId }).catch(() => {});
    // the engine's or the workers' own reasons are worth reading; the API's are mapped as everywhere else
    handleRunEnded(error instanceof ApiError || !(error instanceof Error) ? labErrorMessage(error) : error.message, true);
  } finally {
    if (progressTimer) clearTimeout(progressTimer);
    pool?.close();
    active = null;
    if (typeof window !== "undefined") window.removeEventListener("beforeunload", warnOnLeave);
    await refreshTrainings();
  }
}

/** Stops playing here (the games under way are cut); the training waits for a browser to carry it on. */
export function leaveTraining(): void {
  if (!active) return;
  handleRunStopping();
  active.controller.abort();
}

/** Is this tab playing that training? */
export function isTrainingHere(id: string): boolean {
  return active?.id === id;
}

export function clearRunNote(): void {
  handleRunCleared();
}
