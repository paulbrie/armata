import type { RewardWeights } from "../sim";
import { AIRBORNE, ARMATA_KINDS, type ArmataKind } from "./kinds";
import { STANDOFF_KINDS } from "./standoff";

/**
 * #733, a kind's own unit rewards: the shared weights (the Unit rewards widget's "All kinds") with a kind's overrides on
 * top (`rewards.byKind`). Each kind's network learns from the ranks of its own rewards, so a kind's overrides change
 * what it learns without touching the others; scaling all of a kind's rewards alike changes nothing (the ranks stay).
 * Pure.
 */

/** The unit rewards (the commander's are its own: never per kind). */
export const UNIT_REWARD_KEYS = ["damage", "kill", "death", "follow", "cover", "support", "teamWin", "take", "loiter", "counter", "resupply", "steady", "exposed", "fire"] as const;
export type UnitRewardKey = (typeof UNIT_REWARD_KEYS)[number];

/** Each kind's overrides of the shared unit rewards (a kind or a reward absent: the shared weight). */
export type KindRewards = Partial<Record<ArmataKind, Partial<Record<UnitRewardKey, number>>>>;

/** Whether a reward can pay a kind at all (the seat pays resupply only to supply trucks, cover and taking only on the ground…). */
export function appliesTo(key: UnitRewardKey, kind: ArmataKind): boolean {
  if (key === "resupply") return kind === "supply";
  if (key === "steady" || key === "fire") return kind === "artillery";
  // #930: the standoff's penalty, the support kinds' (`standoff.ts`)
  if (key === "exposed") return STANDOFF_KINDS.has(kind);
  if (key === "cover" || key === "take") return !AIRBORNE.has(kind);
  return true;
}

/** The weights a kind's units are paid by: the shared ones, its overrides on top. */
export function weightsFor(rewards: RewardWeights, kind: ArmataKind): RewardWeights {
  const own = rewards.byKind?.[kind];
  return own ? { ...rewards, ...own } : rewards;
}

/** Each kind's weights, resolved once (a seat's, for a battle). */
export function weightsByKind(rewards: RewardWeights): Record<ArmataKind, RewardWeights> {
  return Object.fromEntries(ARMATA_KINDS.map((kind) => [kind, weightsFor(rewards, kind)])) as Record<ArmataKind, RewardWeights>;
}

/**
 * The overrides with a kind's reward set (null, or the shared weight itself: the override goes); a kind left with none
 * is dropped.
 */
export function withOverride(byKind: KindRewards | undefined, kind: ArmataKind, key: UnitRewardKey, value: number | null, shared: number): KindRewards {
  const next: KindRewards = { ...byKind };
  const own = { ...next[kind] };
  if (value === null || value === shared) delete own[key];
  else own[key] = value;
  if (Object.keys(own).length) next[kind] = own;
  else delete next[kind];
  return next;
}
