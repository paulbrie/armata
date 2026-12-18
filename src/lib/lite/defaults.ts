import type { RewardWeights } from "./sim";
import type { LiteConfig } from "./trainer";
import type { KindRewards } from "./armata/kind-rewards";

/** #469, the lite simulator's starting settings (apart, so the store gets them without the simulator). */

/**
 * #930, the standoff (the reward audit's P1): the support kinds no longer paid for closing with the enemy. Artillery is
 * paid neither for standing in a zone not ours (`take`), nor near a friend in contact (`support`), nor charged for
 * firing from a quiet zone of ours (`loiter`), and a third as much for cover; supply trucks neither take nor support.
 * A new training's (in `DEFAULT_REWARDS`); a save keeps its own `byKind`.
 */
export const STANDOFF_BY_KIND: KindRewards = {
  artillery: { take: 0, support: 0, loiter: 0, cover: 0.1 },
  supply: { take: 0, support: 0 },
};

/**
 * #469: killing first (zones are the commander's business, and only a little); #470: a 2 km field, 5 min battles.
 * #930: a howitzer paid per round fired (`fire`), not per second standing (`steady` 0.5 before), and the support kinds
 * charged for standing in an enemy ground unit's reach (`exposed`), with their own weights (`STANDOFF_BY_KIND`). Saves
 * from before keep theirs (`RewardWeightsSchema`: `exposed` and `fire` off).
 */
export const DEFAULT_REWARDS: RewardWeights = {
  damage: 10,
  kill: 10,
  death: -20,
  follow: 0.02,
  seeOne: 0.2,
  seeMany: -0.2,
  steady: 0,
  exposed: -0.25,
  fire: 2.5,
  cover: 0.3,
  loiter: -0.1,
  support: 0.2,
  take: 0.5,
  counter: 10,
  resupply: 10,
  score: 1,
  win: 100,
  teamWin: 20,
  capture: 30,
  zoneLost: -30,
  teamKill: 20,
  armourKill: 0,
  teamLoss: -20,
  teamZone: 0.1,
  majority: 0.1,
  byKind: STANDOFF_BY_KIND,
};

/** The maps a generation can be judged on, in order: 101 on, without 104 (Armata makes it the same map as 103). */
export const EVAL_SEEDS = [101, 102, 103, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121] as const;

export const DEFAULT_CONFIG: LiteConfig = {
  population: 24,
  sigma: 0.1,
  learningRate: 0.03,
  hidden: 16,
  duration: 300,
  blue: { infantry: 4, tank: 2, helicopter: 1, transport: 2, artillery: 1 },
  opponent: "scripted",
  pool: [],
  poolFocus: false,
  train: [],
  drill: {},
  experts: [],
  ruleSets: [],
  evalEvery: 1,
  evalMaps: 3,
  keepBest: false,
  selfEvery: 20,
  sameMap: false,
  mapSeed: 1,
  fog: true,
  economy: true,
  units: {},
  difficulty: "easy",
  maps: 8,
  funding: "armata",
  mapSize: "small",
  zones: "one",
  links: "off",
  filterRequests: true,
  armies: ["us"],
};
