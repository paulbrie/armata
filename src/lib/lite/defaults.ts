import type { RewardWeights } from "./sim";
import type { LiteConfig } from "./trainer";

/** #469, the lite simulator's starting settings (apart, so the store gets them without the simulator). */

export const DEFAULT_REWARDS: RewardWeights = { approach: 1, hold: 0.5, capture: 20, damage: 10, death: -20, carry: 1, seeOne: 1, seeMany: -1, steady: 2 };

export const DEFAULT_CONFIG: LiteConfig = {
  population: 24,
  sigma: 0.1,
  learningRate: 0.03,
  hidden: 16,
  duration: 120,
  blue: { infantry: 4, tank: 2, helicopter: 1, transport: 1, artillery: 1 },
  opponent: "scripted",
  sameMap: false,
  mapSeed: 1,
  fog: true,
};
