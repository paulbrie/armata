import type { Logger } from "pino";
import type { TrainingConfig, TrainingProgress, TrainingStatus } from "@/schemas/entities/tnn";
import { DEFAULT_ES, examine, generation, startState, type EsState, type Evaluate, type GenerationLine } from "@/lib/armata/tnn/es";
import { dice, randomWeights } from "@/lib/armata/tnn/net";
import { shapeOf, widenState, widenWeights } from "@/lib/armata/tnn/commander";
import { INPUT_VERSION } from "@/lib/armata/tnn/features";
import { withDuels } from "@/lib/armata/sim/maps";

/**
 * One training, generation after generation, until its limit, a stop, or a failure. Where it is kept and
 * how games are played are the caller's (the trainer script: tnnService and the simulation), so this runs
 * in tests on a fake.
 */

export interface TrainingStore {
  saveStart(state: EsState): Promise<void>;
  saveGeneration(state: EsState, line: GenerationLine): Promise<void>;
  progress(progress: TrainingProgress | null): Promise<void>;
  /** its status now (null: deleted) */
  status(): Promise<TrainingStatus | null>;
  end(status: "stopped" | "finished" | "failed", error?: string | null): Promise<void>;
}

export interface TrainingJob {
  config: TrainingConfig;
  /** carried on from (a restart or a resume) */
  state: EsState | null;
  /** a kept network to start from (when there is no state yet) */
  from: number[] | null;
}

export interface RunTrainingOptions {
  job: TrainingJob;
  store: TrainingStore;
  /** the games, given the signal that stops them and a per-game callback for progress */
  evaluator: (signal: AbortSignal, onGame: (game: { seed: string; us: number; them: number; result: string | null; seconds: number }) => void) => Evaluate;
  /** pino's, or (in a browser) anything with its info and error */
  log: Pick<Logger, "info" | "error">;
  /** the trainer is shutting down: stop where it is and leave the training to be carried on */
  signal: AbortSignal;
  /** how often to look whether a person asked it to stop */
  statusPollMs?: number;
}

/** "finished" | "stopped" | "failed": how it ended; "interrupted": the trainer stopped (it stays running, to resume). */
export type TrainingEnd = "finished" | "stopped" | "failed" | "interrupted";

export async function runTraining({ job, store, evaluator, log, signal, statusPollMs = 2000 }: RunTrainingOptions): Promise<TrainingEnd> {
  const { config } = job;
  const settings = { ...DEFAULT_ES, pop: config.pop, sigma: config.sigma, lr: config.lr, maps: config.maps };
  let state: EsState;
  // a network, or a state, of an older version (fewer outputs): widened with zeros, so it plays as it did
  // the training's version: its networks' shape (version 5 has outputs of its own)
  const version = config.version ?? INPUT_VERSION;
  if (job.state) state = widenState(job.state, config.hidden, version);
  else {
    state = startState(
      job.from ? widenWeights(job.from, config.hidden, version) : randomWeights(shapeOf(config.hidden, version), dice(config.seed ^ 0x5eed)),
      config.seed,
    );
    await store.saveStart(state);
  }

  // a person's stop (or the training deleted) aborts the games under way, as the trainer's shutdown does
  const games = new AbortController();
  let asked: "stopped" | "deleted" | null = null;
  const onShutdown = () => games.abort();
  signal.addEventListener("abort", onShutdown);
  const poll = setInterval(() => {
    void store
      .status()
      .then((status) => {
        if (status === "stopping" || status === "stopped") asked = "stopped";
        if (status === null) asked = "deleted";
        if (asked) games.abort();
      })
      .catch(() => {});
  }, statusPollMs);

  // a rival (#416): each map is also a duel against it on each side ("101@blue"; the evaluator plays them)
  const mapPool = config.rival ? withDuels(config.mapPool, config.aiWeight) : config.mapPool;
  const examMaps = config.rival ? withDuels(config.examMaps) : config.examMaps;
  const perGeneration = Math.floor(settings.pop / 2) * 2 * settings.maps + examMaps.length;
  let progress: TrainingProgress = { gen: state.gen + 1, played: 0, games: perGeneration, last: null };
  const evaluate = evaluator(games.signal, (game) => {
    progress = { ...progress, played: progress.played + 1, last: game };
    void store.progress(progress).catch(() => {});
  });

  try {
    // a training from a network first sits that network's exam (#416), as generation 0's best: what it gives back is
    // never worse than what it started from (before, the first generation's exam was the best, worse or not)
    if (job.from && !job.state && !state.best) {
      progress = { gen: 1, played: 0, games: examMaps.length, last: null };
      await store.progress(progress);
      const exam = await examine(state.w, examMaps, evaluate);
      state.best = { w: [...state.w], exam, gen: 0 };
      await store.saveStart(state);
      log.info({ exam }, "start examined");
    }
    while (state.gen < config.generations) {
      progress = { gen: state.gen + 1, played: 0, games: perGeneration, last: progress.last };
      await store.progress(progress);
      // a generation is all or nothing: a stop half-way keeps the last whole one
      const working: EsState = structuredClone(state);
      const line = await generation(working, settings, mapPool, examMaps, evaluate);
      state = working;
      await store.saveGeneration(state, line);
      log.info({ gen: line.gen, exam: line.exam, mean: line.mean, top: line.top, seconds: line.seconds }, "generation");
    }
    await store.end("finished");
    return "finished";
  } catch (error) {
    if (asked === "deleted") return "stopped";
    if (asked === "stopped") {
      await store.end("stopped");
      return "stopped";
    }
    if (signal.aborted) return "interrupted";
    const message = error instanceof Error ? error.message : String(error);
    log.error({ err: error }, "training failed");
    await store.end("failed", message.slice(0, 1000));
    return "failed";
  } finally {
    clearInterval(poll);
    signal.removeEventListener("abort", onShutdown);
  }
}
