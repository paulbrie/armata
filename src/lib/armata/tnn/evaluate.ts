import type { SimBackend } from "@/lib/armata/sim/types";
import { playEpisode, type EpisodeResult } from "@/lib/armata/sim/episode";
import { TnnCommander } from "@/lib/armata/tnn/commander";
import { INPUT_VERSION } from "@/lib/armata/tnn/features";
import type { Evaluate, Game, GameScore } from "@/lib/armata/tnn/es";

/**
 * The games a training plays: each one a fresh battle on its map, the variation as our commander against the
 * built-in AI, `parallel` at a time. Pure: the simulation is the backend's (the command line today).
 */

/** How a game counts: the lead in hundreds of points, ±3 for a win or a loss, ½ per objective held more. */
export function fitnessOf(result: EpisodeResult): GameScore {
  const lead = result.scores.us - result.scores.them;
  const won = result.result === "won";
  const lost = result.result === "lost";
  const fitness = lead / 100 + (won ? 3 : lost ? -3 : 0) + 0.5 * (result.held.us - result.held.them);
  return { fitness: Math.round(fitness * 1000) / 1000, won, lost, lead: Math.round(lead), battleS: Math.round(result.timeS) };
}

/** Runs `jobs` with at most `limit` at once (`slot`: which lane runs it), results in order. */
export async function inParallel<T, R>(jobs: T[], limit: number, run: (job: T, slot: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(jobs.length);
  let next = 0;
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, jobs.length)) }, async (_, slot) => {
    while (next < jobs.length) {
      const index = next++;
      results[index] = await run(jobs[index]!, slot);
    }
  });
  await Promise.all(lanes);
  return results;
}

export interface EvaluatorOptions {
  backend: SimBackend;
  hidden: number;
  parallel: number;
  decideEveryS: number;
  maxS: number;
  /** the built-in AI's level (a room's `difficulty`; absent: a battle's own, easy) */
  difficulty?: string;
  /** how the network reads its outputs (absent: the current version) */
  version?: number;
  signal?: AbortSignal;
  /** after each game (for progress) */
  onGame?: (game: Game, result: EpisodeResult, score: GameScore) => void;
}

export function simEvaluator(options: EvaluatorOptions): Evaluate {
  return (games) =>
    inParallel(games, options.parallel, async (game, slot) => {
      options.signal?.throwIfAborted();
      const map = await options.backend.prepare({ map: { seed: game.seed }, difficulty: options.difficulty }, { signal: options.signal });
      const result = await playEpisode({
        game: await options.backend.open(map, slot),
        map,
        commander: new TnnCommander({ name: "variation", hidden: options.hidden, weights: game.weights, inputVersion: options.version ?? INPUT_VERSION }),
        decideEveryS: options.decideEveryS,
        maxS: options.maxS,
        signal: options.signal,
      });
      const score = fitnessOf(result);
      options.onGame?.(game, result, score);
      return score;
    });
}
