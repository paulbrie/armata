import type { RewardWeights } from "./sim";
import type { GenerationStats, LiteConfig, SavedSlot } from "./trainer";

/** #469, what the /lite page and its training worker say to each other. */

export type ToTrainer =
  /** (re)start from these networks (none: fresh ones) */
  | { type: "init"; config: LiteConfig; rewards: RewardWeights; slots: SavedSlot[] | null; generation: number; seed: number }
  | { type: "run" }
  | { type: "pause" }
  /** new reward weights, or settings that keep the networks' shape (population, σ, learning rate, length, opponent, map) */
  | { type: "tune"; config: LiteConfig; rewards: RewardWeights };

export type FromTrainer =
  | { type: "generation"; stats: GenerationStats; slots: SavedSlot[] }
  | { type: "paused" }
  | { type: "error"; message: string };
