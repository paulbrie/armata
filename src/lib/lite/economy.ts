import type { Side } from "./units";

/**
 * #470, the credits, as Armata's skirmishes have them (its scenario's `skirmish.rules`, read from a battle file):
 * - income: 200 credits a minute, and 5 minutes' worth to start with;
 * - upkeep: the income tapers as the army a side fields grows, from all of it up to 2,500 credits' worth fielded
 *   down to 30 % of it at 7,500;
 * - catch-up: a side whose army is worth less than 67 % of the other's earns more, up to +50 % at 25 %;
 * - at most 30 units a side, purchases on their way included;
 * - a kill pays the killer's side: Armata's rules don't say how much (only that killing a supply vehicle pays
 *   twice, `supply_kill_factor`; there are none here), so a quarter of the unit's price, an assumption.
 * Its 60 s of preparation and its one-unit-a-second dispatch at the entry roads aren't here: a battle starts on the
 * field, and a side buys at most one unit each time its commander decides (every 5 s), which arrives at its edge.
 */

export const ECONOMY = {
  creditsPerMinute: 200,
  startingMinutes: 5,
  maxUnits: 30,
  upkeep: { taperFrom: 2500, taperTo: 7500, floor: 0.3 },
  catchUp: { below: 0.67, fullAt: 0.25, bonus: 0.5 },
  /** assumed (Armata's rules don't give it): the share of a unit's price its killers' side earns */
  killShare: 0.25,
} as const;

export const STARTING_CREDITS = ECONOMY.creditsPerMinute * ECONOMY.startingMinutes;
/** reinforcements a side can buy in a battle at most (units kept ready, off the field, until bought) */
export const MAX_REINFORCEMENTS = 12;

/** The share of its income a side keeps with an army worth `fielded` credits (upkeep). */
export function upkeepFactor(fielded: number): number {
  const { taperFrom, taperTo, floor } = ECONOMY.upkeep;
  if (fielded <= taperFrom) return 1;
  if (fielded >= taperTo) return floor;
  return 1 - (1 - floor) * ((fielded - taperFrom) / (taperTo - taperFrom));
}

/** The extra share a side earns when its army is worth `own` against the enemy's `enemy` (catch-up). */
export function catchUpBonus(own: number, enemy: number): number {
  const { below, fullAt, bonus } = ECONOMY.catchUp;
  if (enemy <= 0) return 0;
  const ratio = own / enemy;
  if (ratio >= below) return 0;
  if (ratio <= fullAt) return bonus;
  return bonus * ((below - ratio) / (below - fullAt));
}

/** Credits a minute for a side fielding `own` credits' worth against the enemy's `enemy`. */
export const incomePerMinute = (own: number, enemy: number) => ECONOMY.creditsPerMinute * upkeepFactor(own) * (1 + catchUpBonus(own, enemy));

/** What a kill of a unit worth `cost` pays the killer's side. */
export const killReward = (cost: number) => cost * ECONOMY.killShare;

export type Credits = Record<Side, number>;
