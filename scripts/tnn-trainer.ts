/**
 * The tiny nets' trainer: plays the queued trainings (the lab page starts them) on Armata's simulation, one
 * training at a time, its games `parallel` at a time, and writes each generation to the database.
 *
 *   npm run trainer
 *
 * Needs Armata's simulation (`npm run armata:fetch -- --sim`, ARMATA_SIM_BIN) and the database. A training it
 * was playing when stopped (Ctrl-C) goes back in the queue, carried on from its last whole generation next time.
 * Runs with `--conditions=react-server` so `import "server-only"` resolves.
 */
import { join, resolve } from "node:path";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { ArmataSim, CliBackend, mapsDirFor } from "@/lib/armata/sim/cli";
import { simEvaluator } from "@/lib/armata/tnn/evaluate";
import { runTraining, type TrainingStore } from "@/lib/armata/tnn/trainer";
import type { EsState } from "@/lib/armata/tnn/es";
import { TrainingConfigSchema } from "@/schemas/entities/tnn";
import {
  claimNextTraining,
  endTraining,
  recoverTrainings,
  requeueTraining,
  saveGeneration,
  saveStartState,
  setTrainingProgress,
  startingWeights,
  trainingStatus,
} from "@/services/server/tnnService";

const POLL_MS = 3000;
const log = logger.child({ module: "tnn-trainer" });

async function main(): Promise<void> {
  const sim = ArmataSim.fromBinary(env.ARMATA_SIM_BIN);
  const root = resolve(env.TNN_DIR);
  const shutdown = new AbortController();
  const stop = () => {
    if (shutdown.signal.aborted) process.exit(1); // a second Ctrl-C: now
    log.info("stopping after the games under way are cut");
    shutdown.abort();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  await recoverTrainings();
  log.info({ sim: env.ARMATA_SIM_BIN, dir: root }, "trainer up");
  while (!shutdown.signal.aborted) {
    const row = await claimNextTraining().catch((error: unknown) => {
      log.error({ err: error }, "could not read the trainings");
      return null;
    });
    if (!row) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, POLL_MS));
      continue;
    }
    const trainingLog = log.child({ training: row.id, name: row.name });
    const config = TrainingConfigSchema.parse(row.config);
    trainingLog.info({ config }, "training");
    const store: TrainingStore = {
      saveStart: (state) => saveStartState(row.id, state),
      saveGeneration: (state, line) => saveGeneration(row.id, state, line),
      progress: (progress) => setTrainingProgress(row.id, progress),
      status: () => trainingStatus(row.id),
      end: (status, error) => endTraining(row.id, status, error ?? null),
    };
    const end = await runTraining({
      job: { config, state: (row.state ?? null) as EsState | null, from: await startingWeights(row) },
      store,
      evaluator: (signal, onGame) =>
        simEvaluator({
          backend: new CliBackend(sim, { mapsDir: mapsDirFor(root, env.ARMATA_SIM_BIN), workDir: join(root, "trainings", row.id) }),
          hidden: config.hidden,
          parallel: config.parallel,
          decideEveryS: config.decideEveryS,
          maxS: config.maxS,
          difficulty: config.difficulty,
          version: config.version,
          signal,
          onGame: (game, result) =>
            onGame({
              seed: game.seed,
              us: result.scores.us,
              them: result.scores.them,
              result: result.result,
              seconds: Math.round(result.ms / 1000),
            }),
        }),
      log: trainingLog,
      signal: shutdown.signal,
    });
    // interrupted (the trainer stopping): back in the queue, carried on from its last whole generation
    if (end === "interrupted") await requeueTraining(row.id);
    trainingLog.info({ end }, "training ended");
  }
  process.exit(0);
}

main().catch((error: unknown) => {
  log.fatal({ err: error }, error instanceof Error ? error.message : String(error));
  process.exit(1);
});
