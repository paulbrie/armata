import type { BattleFrame, BattleKill, BattleScene } from "@/lib/armata/sim/frames";
import type { EpisodeResult } from "@/lib/armata/sim/episode";

/**
 * A watched game told in numbers (#416, the bridge's `watch`): what each side fielded, what it lost and to what,
 * and the score and the objectives over time. It is what an agent reads to see why a network loses a map, without
 * the frames themselves (a whole battle is ~2,000 of them).
 */
export interface BattleSummary {
  result: string | null;
  timeS: number;
  /** our side, then the enemy's */
  sides: [string, string];
  /** points at the end, by side */
  scores: Record<string, number>;
  /** side → unit name → how many took the field (each unit counted once, by its id) */
  fielded: Record<string, Record<string, number>>;
  /** side → category (infantry, vehicle, recon…) → how many took the field */
  fieldedByCategory: Record<string, Record<string, number>>;
  /** side → unit name → how many were destroyed */
  lost: Record<string, Record<string, number>>;
  /** "blue Rifle squad → red HMMWV" → how many times (the game's own credit; "nobody" when it names no killer) */
  kills: Record<string, number>;
  /**
   * every `everyS` seconds (and the last frame), by side: points, objectives held, units on the field, how many of
   * them the other side sees, how many are down to their last quarter of ammunition, and how many aim at an enemy
   * unit (#425)
   */
  timeline: {
    timeS: number;
    scores: Record<string, number>;
    held: Record<string, number>;
    units: Record<string, number>;
    seen: Record<string, number>;
    lowAmmo: Record<string, number>;
    aiming: Record<string, number>;
  }[];
  /** the first objective each side took, and when */
  firstHeld: Record<string, { objective: string; timeS: number } | null>;
}

/** Ammunition at or under this share (percent) counts as low in the timeline. */
export const LOW_AMMO = 25;

const bump = (counts: Record<string, number>, key: string) => {
  counts[key] = (counts[key] ?? 0) + 1;
};

export function summarizeBattle(
  scene: BattleScene,
  frames: BattleFrame[],
  kills: BattleKill[],
  result: EpisodeResult | null,
  everyS = 60,
): BattleSummary {
  const sides = scene.sides;
  const name = (kind: string) => scene.kinds[kind]?.name ?? kind;
  const category = (kind: string) => scene.kinds[kind]?.category ?? "other";
  const perSide = () => Object.fromEntries(sides.map((side) => [side, {} as Record<string, number>]));

  const seen = new Set<string>();
  const fielded = perSide();
  const fieldedByCategory = perSide();
  const timeline: BattleSummary["timeline"] = [];
  const firstHeld: BattleSummary["firstHeld"] = Object.fromEntries(sides.map((side) => [side, null]));
  let nextAt = 0;
  frames.forEach((frame, index) => {
    for (const unit of frame.units) {
      const key = `${unit.side}:${unit.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      fielded[unit.side] ??= {};
      fieldedByCategory[unit.side] ??= {};
      bump(fielded[unit.side]!, name(unit.kind));
      bump(fieldedByCategory[unit.side]!, category(unit.kind));
    }
    for (const [objective, holder] of Object.entries(frame.holders)) {
      if (holder && holder in firstHeld && !firstHeld[holder]) firstHeld[holder] = { objective, timeS: Math.round(frame.timeS) };
    }
    if (frame.timeS >= nextAt || index === frames.length - 1) {
      const held: Record<string, number> = Object.fromEntries(sides.map((side) => [side, 0]));
      for (const holder of Object.values(frame.holders)) if (holder) held[holder] = (held[holder] ?? 0) + 1;
      const zero = (): Record<string, number> => Object.fromEntries(sides.map((side) => [side, 0]));
      const units = zero();
      const seenNow = zero();
      const lowAmmo = zero();
      const aiming = zero();
      for (const unit of frame.units) {
        bump(units, unit.side);
        if (unit.seen) bump(seenNow, unit.side);
        if (unit.ammo !== undefined && unit.ammo <= LOW_AMMO) bump(lowAmmo, unit.side);
        if (unit.targets?.some((target) => target.kind === "unit")) bump(aiming, unit.side);
      }
      const scores = Object.fromEntries(Object.entries(frame.scores).map(([side, points]) => [side, Math.round(points)]));
      timeline.push({ timeS: Math.round(frame.timeS), scores, held, units, seen: seenNow, lowAmmo, aiming });
      while (nextAt <= frame.timeS) nextAt += everyS;
    }
  });

  const lost = perSide();
  const killCounts: Record<string, number> = {};
  for (const kill of kills) {
    lost[kill.victim.side] ??= {};
    bump(lost[kill.victim.side]!, name(kill.victim.kind));
    const killer = kill.killer ? `${kill.killer.side} ${name(kill.killer.kind)}` : "nobody";
    bump(killCounts, `${killer} → ${kill.victim.side} ${name(kill.victim.kind)}`);
  }
  const byCount = Object.fromEntries(Object.entries(killCounts).sort((a, b) => b[1] - a[1]));

  const last = frames.at(-1);
  return {
    result: result?.result ?? last?.result ?? null,
    timeS: Math.round(result?.timeS ?? last?.timeS ?? 0),
    sides,
    scores: last ? Object.fromEntries(Object.entries(last.scores).map(([side, points]) => [side, Math.round(points)])) : {},
    fielded,
    fieldedByCategory,
    lost,
    kills: byCount,
    timeline,
    firstHeld,
  };
}
