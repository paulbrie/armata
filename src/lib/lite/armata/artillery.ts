import { distanceM } from "./frame";
import type { Threat } from "./kinds";

/**
 * #945, which enemy a howitzer fires at, as its network weighs them. Armata's howitzers fire only at a target they're
 * given (`fires_on_its_own: false`): a howitzer's network says when ("engage"), and with its four "aim" outputs what a
 * target is worth to it; the seat scores each enemy in reach by those weights and gives it the best.
 *
 * A shell (Armata's `artillery_howitzer`: 200 damage, a 36 m blast, penetration 12) hurts soft targets and groups; a
 * tank's roof shrugs most of it off; it can't reach what flies. It lands some 6 s after the order (3 s to aim, then
 * the flight), so what stands still is surer than what moves. Measured on the training servers (2026-12-12, scripted
 * duels): fired at the best target by those measures, ~2 howitzers took the Phalanx (US) from 7 to 24–28 wins of 64
 * held-out maps against the Phalanx without artillery; at the nearest enemy, fewer. The networks learn the weights.
 */
export const AIM_OUTPUTS = ["aim near", "aim group", "aim soft", "aim still"] as const;
export type AimWeights = readonly [near: number, group: number, soft: number, still: number];

export const ARTILLERY = {
  /** a shell's blast (Armata's `blast_radius_m`) */
  blastM: 36,
  /** "group": the others within the blast, this many at most (1: as many or more) */
  groupOf: 3,
  /** "still": moved less than this since the last look (metres) */
  stillM: 6,
  /** this far past its least range at least (metres), so a target walking in doesn't drop below it */
  minSlackM: 10,
  /** kept on the target it was given unless another scores this much more (each new one costs a 3 s aim) */
  keepMargin: 0.15,
} as const;

export interface AimEnemy {
  id: number;
  at: readonly number[];
  threat: Threat;
}

const flies = (threat: Threat) => threat === "helicopter" || threat === "aircraft";

/**
 * What the "aim" outputs weigh, for an enemy a howitzer at `from` could fire at (0…1 each): near (1 at the gun, 0 at
 * its reach), group (the others within the blast, `groupOf` or more: 1), soft (not a tank: 1), still (it stood still
 * since `before`: 1).
 */
export function aimFeatures(
  enemy: AimEnemy,
  from: readonly number[],
  rangeM: number,
  enemies: readonly AimEnemy[],
  before: ReadonlyMap<number, readonly number[]>,
): [near: number, group: number, soft: number, still: number] {
  const near = 1 - distanceM(enemy.at, from) / rangeM;
  let others = 0;
  for (const other of enemies) if (other.id !== enemy.id && !flies(other.threat) && distanceM(other.at, enemy.at) <= ARTILLERY.blastM) others += 1;
  const was = before.get(enemy.id);
  return [near, Math.min(1, others / ARTILLERY.groupOf), enemy.threat === "tank" ? 0 : 1, was && distanceM(was, enemy.at) < ARTILLERY.stillM ? 1 : 0];
}

/**
 * The enemy a howitzer at `from` fires at: within its reach, past its least range and on the ground, the one the
 * network's `weights` score highest (the nearest of those alike: weights all 0, the nearest). It stays on `kept` (the
 * target it was given) unless another scores `keepMargin` more. Null: nothing it can fire at.
 */
export function aimTarget(
  from: readonly number[],
  reach: { rangeM: number; minRangeM: number },
  enemies: readonly AimEnemy[],
  before: ReadonlyMap<number, readonly number[]>,
  weights: AimWeights,
  kept: number | null,
): number | null {
  let best: { id: number; score: number; metres: number } | null = null;
  let keptScore: number | null = null;
  for (const enemy of enemies) {
    if (flies(enemy.threat)) continue;
    const metres = distanceM(enemy.at, from);
    if (metres > reach.rangeM || metres < reach.minRangeM + ARTILLERY.minSlackM) continue;
    const features = aimFeatures(enemy, from, reach.rangeM, enemies, before);
    const score = features.reduce((sum, feature, index) => sum + feature * weights[index]!, 0);
    if (enemy.id === kept) keptScore = score;
    if (!best || score > best.score || (score === best.score && metres < best.metres)) best = { id: enemy.id, score, metres };
  }
  if (!best) return null;
  return kept !== null && keptScore !== null && best.score - keptScore <= ARTILLERY.keepMargin ? kept : best.id;
}
