import type { UnitInfo } from "@/lib/armata/situation";
import { ARMATA_KINDS, type ArmataKind } from "./kinds";

/**
 * #930, the standoff (the reward audit's P1; the owner: artillery and support units paid for not being close to an
 * enemy). A howitzer reaches 1,300 m and East's direct fire 900 m at most, so a support unit's place is out of East's
 * reach, and a howitzer's worth is its rounds on a target. What the seat pays and counts for it (`seat.ts`):
 *
 * - `exposed` (a penalty only): per second an identified enemy ground unit has one of the support kinds within its own
 *   reach against the ground. Aircraft and helicopters don't count: a unit can't keep out of their reach by where it
 *   stands (they cross the map in seconds), and air threats are air defence's business.
 * - `fire`: per round a howitzer fires at an identified enemy in its reach, times its standoff (`standoffOf`). No round,
 *   no pay: an empty gun or one standing idle earns nothing (it replaces `steady`, which paid either).
 *
 * And by kind, per battle, what lets a change be judged by behaviour rather than reward totals (`KindTally`). Pure.
 */

/** the kinds `exposed` charges: those that support the fight from behind it */
export const STANDOFF_KINDS: ReadonlySet<ArmataKind> = new Set(["artillery", "airDefense", "supply"]);

/** an enemy whose reach the briefing doesn't say (a squad whose soldiers it doesn't list) reaches this far: East's longest direct fire (metres) */
export const UNKNOWN_REACH_M = 900;
/** a round is paid in full this far or more from the nearest enemy ground unit (metres) */
export const STANDOFF_FULL_M = 900;
/** … falling linearly to nothing at this distance, but never below `STANDOFF_LEAST` (metres) */
export const STANDOFF_FROM_M = 300;
/** the least share of a round's pay (a round fired close in still beats none) */
export const STANDOFF_LEAST = 0.25;

/** A round's share of its pay, by the distance to the nearest enemy ground unit (metres): 0.25 at 450 m or nearer, 1 from 900 m. */
export function standoffOf(metres: number): number {
  const share = (metres - STANDOFF_FROM_M) / (STANDOFF_FULL_M - STANDOFF_FROM_M);
  return Math.max(STANDOFF_LEAST, Math.min(1, Number.isFinite(share) ? share : 1));
}

/** Whether a unit type flies (what `exposed` and the reach inputs leave out). */
export const fliesInfo = (info: UnitInfo | undefined): boolean => info?.category === "hel" || info?.category === "air";

/**
 * How far an enemy unit type hits what's on the ground: a squad (`infantry`) or a vehicle. Its briefing's reach against
 * each (`UnitInfo.groundReachM`); not said: `UNKNOWN_REACH_M`.
 */
export function reachAgainst(info: UnitInfo | undefined, target: "infantry" | "vehicle"): number {
  const reach = info?.groundReachM;
  return reach ? reach[target] : UNKNOWN_REACH_M;
}

/** What a kind's units did in a battle, as the standoff judges it. */
export interface KindTally {
  /** rounds fired (all its limited ammunition: a howitzer's shells, a tank's rounds and missiles…) */
  fired: number;
  /** of them, rounds a howitzer fired at an identified enemy in its reach on our order: what `fire` pays */
  aimed: number;
  /** seconds its units on the ground spent within an identified enemy ground unit's reach */
  exposedS: number;
  /** its units destroyed (refunded ones aren't) */
  lost: number;
}

export const TALLY_KEYS = ["fired", "aimed", "exposedS", "lost"] as const satisfies readonly (keyof KindTally)[];

export const emptyTally = (): Record<ArmataKind, KindTally> =>
  Object.fromEntries(ARMATA_KINDS.map((kind) => [kind, { fired: 0, aimed: 0, exposedS: 0, lost: 0 }])) as Record<ArmataKind, KindTally>;

/** Battles' tallies, a battle's mean by kind (the kinds with anything counted; battles from before tallies are left out). */
export function meanTally(tallies: readonly (Partial<Record<ArmataKind, KindTally>> | undefined)[]): Partial<Record<ArmataKind, KindTally>> {
  const counted = tallies.filter((each): each is Partial<Record<ArmataKind, KindTally>> => !!each);
  const mean: Partial<Record<ArmataKind, KindTally>> = {};
  if (!counted.length) return mean;
  for (const kind of ARMATA_KINDS) {
    const sum = { fired: 0, aimed: 0, exposedS: 0, lost: 0 };
    for (const tally of counted) for (const key of TALLY_KEYS) sum[key] += tally[kind]?.[key] ?? 0;
    if (TALLY_KEYS.every((key) => sum[key] === 0)) continue;
    mean[kind] = Object.fromEntries(TALLY_KEYS.map((key) => [key, Math.round((sum[key] / counted.length) * 100) / 100])) as unknown as KindTally;
  }
  return mean;
}

/** A kind's tally in a few words ("31 rounds (28 aimed), 45 s exposed, 1 lost"). */
export function tallyText(tally: KindTally): string {
  const n = (value: number) => String(Math.round(value * 10) / 10);
  return `${n(tally.fired)} rounds${tally.aimed ? ` (${n(tally.aimed)} aimed)` : ""}, ${n(tally.exposedS)} s exposed, ${n(tally.lost)} lost`;
}
