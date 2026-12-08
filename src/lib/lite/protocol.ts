import type { BattleResult, RewardWeights } from "./sim";
import type { BattleJob, LiteConfig } from "./trainer";

/**
 * #469, what the /lite page and its battle workers say to each other. The page runs the training (the networks,
 * their noise, the update); each worker, one per core it was given, plays the battles it's handed and sends back
 * their results.
 */

export type ToBattleWorker = { type: "play"; id: number; config: LiteConfig; rewards: RewardWeights; jobs: BattleJob[] };

export type FromBattleWorker = { type: "played"; id: number; results: BattleResult[] } | { type: "error"; id: number; message: string };
