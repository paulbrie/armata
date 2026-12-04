import type { EpisodeResult } from "@/lib/armata/sim/episode";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import { fitnessOf, inParallel } from "@/lib/armata/tnn/evaluate";
import type { Evaluate, Game, GameScore } from "@/lib/armata/tnn/es";
import type { LabPool } from "@/lib/armata/lab/pool";

/**
 * The games of a training played in this browser: as the server's `simEvaluator`, but each game goes to one of
 * the page's workers (lib/armata/lab/pool.ts), its lane's own, and the maps come from the server.
 */
export interface BrowserEvaluatorOptions {
  pool: LabPool;
  /** a map's tick-0 state by seed (fetched once, then kept) */
  map: (seed: string) => Promise<WasmMapSource>;
  hidden: number;
  decideEveryS: number;
  maxS: number;
  signal?: AbortSignal;
  onGame?: (game: Game, result: EpisodeResult, score: GameScore) => void;
}

export function browserEvaluator(options: BrowserEvaluatorOptions): Evaluate {
  return (games) =>
    inParallel(games, options.pool.size, async (game, slot) => {
      options.signal?.throwIfAborted();
      const map = await options.map(game.seed);
      const result = await options.pool.play(
        slot,
        { seed: game.seed, weights: game.weights, hidden: options.hidden, decideEveryS: options.decideEveryS, maxS: options.maxS },
        `${map.key}-${map.side}`,
        map,
        options.signal,
      );
      const score = fitnessOf(result);
      options.onGame?.(game, result, score);
      return score;
    });
}
