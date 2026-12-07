import type { HoldRule } from "@/lib/armata/tnn/hold";
import type { PlayOptions } from "@/lib/armata/tnn/policy";
import type { EpisodeResult } from "@/lib/armata/sim/episode";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import { fitnessOf } from "@/lib/armata/tnn/evaluate";
import type { Evaluate, Game, GameScore } from "@/lib/armata/tnn/es";
import type { LabPool } from "@/lib/armata/lab/pool";
import type { RivalJob } from "@/lib/armata/lab/protocol";
import { gameOf } from "@/lib/armata/sim/maps";

/** Lanes whose number can change while they play (the lab's pool). */
export interface ResizableLanes {
  readonly size: number;
  onResize(listener: () => void): () => void;
}

/**
 * Runs the jobs on lanes 0 … size − 1, one job a lane at a time, as `inParallel`, but the number of lanes follows
 * `lanes.size` while it runs: a bigger size starts jobs on the new lanes at once; a smaller one gives no new job to
 * the lanes beyond it (their jobs under way finish). Results in the jobs' order; the first failure rejects.
 */
export function inLanes<T, R>(jobs: T[], lanes: ResizableLanes, run: (job: T, slot: number) => Promise<R>): Promise<R[]> {
  return new Promise<R[]>((resolve, reject) => {
    const results = new Array<R>(jobs.length);
    const busy = new Set<number>();
    let next = 0;
    let over = false;
    const finish = (outcome: () => void) => {
      if (over) return;
      over = true;
      stop();
      outcome();
    };
    const pump = () => {
      if (over) return;
      if (next >= jobs.length && busy.size === 0) return finish(() => resolve(results));
      for (let slot = 0; slot < lanes.size && next < jobs.length; slot++) {
        if (busy.has(slot)) continue;
        const index = next++;
        busy.add(slot);
        Promise.resolve()
          .then(() => run(jobs[index]!, slot))
          .then(
            (result) => {
              results[index] = result;
              busy.delete(slot);
              pump();
            },
            (error: unknown) => finish(() => reject(error)),
          );
      }
    };
    const stop = lanes.onResize(pump);
    pump();
  });
}

/**
 * The games of a training played in this browser: as the server's `simEvaluator`, but each game goes to one of
 * the page's workers (lib/armata/lab/pool.ts), its lane's own, as many at once as the pool's size is now, and the
 * maps come from the server.
 */
export interface BrowserEvaluatorOptions {
  pool: LabPool;
  /** a map's tick-0 state by seed and the built-in AI's level, or a duel's (fetched once, then kept) */
  map: (seed: string, difficulty?: string, duel?: boolean) => Promise<WasmMapSource>;
  hidden: number;
  decideEveryS: number;
  maxS: number;
  /** the built-in AI's level (absent: easy) */
  difficulty?: string;
  /** the network's version (absent: the current one) */
  version?: number;
  /** a test's what-if (tnn/hold.ts; trainings have none) */
  hold?: HoldRule;
  /** a test's what-ifs on how the army is placed (tnn/policy.ts; trainings have none) */
  play?: PlayOptions;
  /** a hand-written strategy played instead (lib/armata/playbook) */
  playbook?: Record<string, unknown>;
  /** a duel (#416): the other side is this commander, not the built-in AI */
  rival?: RivalJob;
  /** a duel's side of ours (absent: blue) */
  side?: string;
  /**
   * a training's rival (#416): only its games named "101@blue"/"101@red" are duels, the plain ones are against the
   * built-in AI (a test's rival plays every game)
   */
  mixed?: boolean;
  signal?: AbortSignal;
  onGame?: (game: Game, result: EpisodeResult, score: GameScore) => void;
}

export function browserEvaluator(options: BrowserEvaluatorOptions): Evaluate {
  return (games) =>
    inLanes(games, options.pool, async (game, slot) => {
      options.signal?.throwIfAborted();
      // "101@red" (#416, a training with a rival): a duel on map 101, we play red; a test's duels have `side`
      const played = gameOf(game.seed);
      const side = played.side ?? options.side;
      const duel = Boolean(options.rival) && (played.side !== null || options.side !== undefined || !options.mixed);
      if (played.side && !options.rival) throw new Error(`The game ${game.seed} is a duel, but there is no rival to play`);
      const map = await options.map(played.seed, options.difficulty, duel);
      const result = await options.pool.play(
        slot,
        {
          seed: played.seed,
          weights: game.weights,
          hidden: options.hidden,
          decideEveryS: options.decideEveryS,
          maxS: options.maxS,
          difficulty: options.difficulty,
          version: options.version,
          hold: options.hold,
          play: options.play,
          playbook: options.playbook,
          ...(duel ? { rival: options.rival, side: side ?? "blue" } : {}),
        },
        `${map.key}-${map.side}`,
        map,
        options.signal,
      );
      const score = fitnessOf(result);
      options.onGame?.(game, result, score);
      return score;
    });
}
