import type { BattleContext, UnitInfo } from "@/lib/armata/situation";
import type { OwnUnit } from "@/schemas/armata/view";

/**
 * #733, a side's own way of looking at Armata's field: `ahead` from its entry towards the enemy's, `across` to its
 * left (Armata's y points north; #945: written as if it pointed down, "to its right"), in km. Both sides see the field this way, so a network trained as blue plays red as it would blue (the
 * field turned round, not mirrored: what is right of it stays right of it).
 */

export interface SideFrame {
  home: [number, number];
  /** unit vector towards the enemy's entry */
  ahead: [number, number];
  /** unit vector to the left of `ahead` (Armata's x east, y north: (−dy, dx) turns `ahead` a quarter anticlockwise) */
  across: [number, number];
}

export function sideFrame(context: Pick<BattleContext, "home" | "enemyHome" | "mapSize">): SideFrame {
  const home: [number, number] = [context.home[0], context.home[1]];
  const target = context.enemyHome ?? [context.mapSize[0] / 2, context.mapSize[1] / 2];
  let dx = target[0] - home[0];
  let dy = target[1] - home[1];
  const length = Math.hypot(dx, dy);
  if (length < 1) {
    // no enemy entry apart from ours: up the map, as blue enters at the bottom
    dx = 0;
    dy = -1;
  } else {
    dx /= length;
    dy /= length;
  }
  // (−dy, dx): a quarter turn anticlockwise, to the left with x east and y north (kept as the networks learnt it)
  return { home, ahead: [dx, dy], across: [-dy, dx] };
}

/** A direction (metres) in the side's terms, in km: [across, ahead]. */
export function turn(frame: SideFrame, dx: number, dy: number): [number, number] {
  return [(dx * frame.across[0] + dy * frame.across[1]) / 1000, (dx * frame.ahead[0] + dy * frame.ahead[1]) / 1000];
}

/** A point in the side's terms, in km from its entry: [across, ahead]. */
export const place = (frame: SideFrame, point: readonly number[]): [number, number] => turn(frame, point[0]! - frame.home[0], point[1]! - frame.home[1]);

/** A point `metres` back from `point`, towards the side's own entry. */
export const backFrom = (frame: SideFrame, point: readonly number[], metres: number): [number, number] => [
  Math.round(point[0]! - frame.ahead[0] * metres),
  Math.round(point[1]! - frame.ahead[1] * metres),
];

/**
 * What is left of a unit, 0–1: a vehicle's hull (its hp of the catalogue's), a squad's soldiers together (each of
 * 100, of a full squad's; the docs' invulnerable soldiers at 100 000 count as whole).
 */
export function strengthOf(unit: Pick<OwnUnit, "hp" | "memberHp">, info: Pick<UnitInfo, "maxHp" | "squadSize"> | undefined): number {
  if (unit.memberHp.length > 0) {
    const size = Math.max(info?.squadSize ?? 0, unit.memberHp.length);
    const left = unit.memberHp.reduce((sum, hp) => sum + Math.min(100, Math.max(0, hp)), 0);
    return Math.min(1, left / (100 * size));
  }
  const max = info?.maxHp ?? 0;
  if (max > 0) return Math.min(1, Math.max(0, unit.hp / max));
  return unit.hp > 0 ? 1 : 0;
}

export const distanceM = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);
