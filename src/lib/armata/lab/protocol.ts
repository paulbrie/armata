import type { EpisodeResult } from "@/lib/armata/sim/episode";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import type { EngineFiles } from "@/lib/armata/lab/engine";
import type { BattleFrame, BattleScene, BattleKill } from "@/lib/armata/sim/frames";
import type { HoldRule } from "@/lib/armata/tnn/hold";
import type { PlayOptions } from "@/lib/armata/tnn/policy";

/** The messages between the lab page and its game workers (public/lab/sim-worker.js, built from sim-worker.ts). */

/** One game: a variation of the network on a map. */
export interface GameJob {
  seed: string;
  weights: number[];
  hidden: number;
  decideEveryS: number;
  maxS: number;
  /** the built-in AI's level (absent: easy) */
  difficulty?: string;
  /** the network's version (features.ts; absent: the current one, what trainings play) */
  version?: number;
  /** a test's or a watch's what-if (tnn/hold.ts): one objective held with everything when the rule fires */
  hold?: HoldRule;
  /** a test's or a watch's what-ifs on how the army is placed (tnn/policy.ts): spread, guard */
  play?: PlayOptions;
  /** a hand-written strategy played instead of the network (#416, lib/armata/playbook): its settings, checked there */
  playbook?: Record<string, unknown>;
  /**
   * a duel (#416): the other side is this commander, not the built-in AI (the map is a duel's: no AI, both seats);
   * the difficulty doesn't count
   */
  rival?: RivalJob;
  /** the side this job's commander plays in a duel (absent: blue) */
  side?: string;
}

/** A duel's other commander: a network, or a playbook played instead of it. */
export interface RivalJob {
  weights: number[];
  hidden: number;
  version?: number;
  playbook?: Record<string, unknown>;
}

/** A worker's WebAssembly memories in MB: Armata's engine's and its decoder's (#416: a lab tab killed by its memory). */
export interface WorkerMemory {
  engineMB: number;
  decoderMB: number;
}

export type ToWorker =
  | { type: "init"; engine: EngineFiles }
  /**
   * `map`: sent once per worker and map, the worker keeps it; `drop`: the maps it should forget (the page keeps
   * at most MAPS_PER_WORKER in each worker, so a pool and an exam of 30+ maps don't fill the computer's memory)
   */
  | { type: "game"; id: number; job: GameJob; map: WasmMapSource | null; mapKey: string; drop?: string[] }
  /** one game to watch (#411): its scene, then its frames as they are played, then its result */
  | { type: "watch"; id: number; job: GameJob; map: WasmMapSource; mapKey: string; frameEveryS: number };

export type FromWorker =
  | { type: "ready"; ms: number }
  /** `memory`: the worker's WebAssembly memories after the game, in MB (they only grow: a tab's limit is the sum) */
  | { type: "result"; id: number; result: EpisodeResult; memory?: WorkerMemory }
  /** a training game under way: the battle's clock and score (every few seconds of it, at most a few a second) */
  | { type: "progress"; id: number; timeS: number; us: number; them: number }
  | { type: "scene"; id: number; scene: BattleScene }
  /** the frames played since the last batch, in order */
  | { type: "frames"; id: number; frames: BattleFrame[] }
  /** the kills the match's final report adds (after its last frame) */
  | { type: "kills"; id: number; kills: BattleKill[] }
  /** `id` null: the worker itself failed (its engine or its decoder) */
  | { type: "error"; id: number | null; message: string };
