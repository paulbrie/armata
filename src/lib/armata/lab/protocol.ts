import type { EpisodeResult } from "@/lib/armata/sim/episode";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import type { EngineFiles } from "@/lib/armata/lab/engine";

/** The messages between the lab page and its game workers (public/lab/sim-worker.js, built from sim-worker.ts). */

/** One game: a variation of the network on a map. */
export interface GameJob {
  seed: string;
  weights: number[];
  hidden: number;
  decideEveryS: number;
  maxS: number;
}

export type ToWorker =
  | { type: "init"; engine: EngineFiles }
  /** `map`: sent once per worker and map, the worker keeps it */
  | { type: "game"; id: number; job: GameJob; map: WasmMapSource | null; mapKey: string };

export type FromWorker =
  | { type: "ready"; ms: number }
  | { type: "result"; id: number; result: EpisodeResult }
  /** `id` null: the worker itself failed (its engine or its decoder) */
  | { type: "error"; id: number | null; message: string };
