import type { BattleKill, FrameUnit } from "./frames";

/**
 * #945, what each unit did in a battle so far, from its frames (the owner's ask: kills and damage dealt per unit, and
 * the units lost). Damage is the life a unit took from the enemy, in points of a unit's life (each has 100): when a
 * unit's life falls between two frames, the loss is shared among the enemy units aiming at it then (its frames'
 * `targets`, as the kills are credited, `KillWatch`); a unit destroyed gives its last life to them the same way (or to
 * its killer, when the report names one). Life lost with nobody aiming (artillery on an area, mines) is no one's.
 * The units lost: those on the field once and gone since (one back, a squad off its carrier, isn't), with who destroyed
 * them (or withdrawn, none). Pure.
 */

export interface UnitTally {
  side: string;
  id: number;
  kind: string;
  kills: number;
  /** points of life taken from the enemy (100: a unit's whole life) */
  damage: number;
}

export interface LostUnit extends UnitTally {
  /** seconds into the battle it was last seen */
  goneS: number;
  /** who destroyed it, when the battle says (null: withdrawn, or not known) */
  killer: { side: string; id: number | null; kind: string } | null;
  /** destroyed (a kill names it) or withdrawn (gone without one: refunded, or left the field) */
  how: "destroyed" | "gone";
}

export interface BattleTally {
  /** by `side:id` */
  units: Map<string, UnitTally>;
  /** the units gone, the latest first */
  lost: LostUnit[];
}

const keyOf = (side: string, id: number) => `${side}:${id}`;

/** The tally over `frames` (in time order: those played up to the moment shown) and the battle's `kills` until then. */
export function tallyBattle(frames: readonly { timeS: number; units: readonly FrameUnit[] }[], kills: readonly BattleKill[]): BattleTally {
  const units = new Map<string, UnitTally>();
  const tallyOf = (unit: Pick<FrameUnit, "side" | "id" | "kind">) => {
    const key = keyOf(unit.side, unit.id);
    let tally = units.get(key);
    if (!tally) units.set(key, (tally = { side: unit.side, id: unit.id, kind: unit.kind, kills: 0, damage: 0 }));
    return tally;
  };
  const killOf = new Map<string, BattleKill>();
  for (const kill of kills) {
    if (kill.victim.id !== null) killOf.set(keyOf(kill.victim.side, kill.victim.id), kill);
    if (kill.killer?.id != null && kill.killer.side !== kill.victim.side) tallyOf({ side: kill.killer.side, id: kill.killer.id, kind: kill.killer.kind }).kills += 1;
  }
  // who aims at a unit, in a frame: the enemy units with it among their targets
  const aimersIn = (frame: { units: readonly FrameUnit[] }) => {
    const aimers = new Map<string, FrameUnit[]>();
    for (const unit of frame.units)
      for (const target of unit.targets ?? []) {
        if (target.kind !== "unit" || target.side === unit.side) continue;
        const key = keyOf(target.side, target.id);
        const list = aimers.get(key) ?? [];
        if (!list.includes(unit)) list.push(unit);
        aimers.set(key, list);
      }
    return aimers;
  };
  const credit = (shooters: readonly Pick<FrameUnit, "side" | "id" | "kind">[], points: number) => {
    if (!shooters.length || points <= 0) return;
    for (const shooter of shooters) tallyOf(shooter).damage += points / shooters.length;
  };
  // (by key: a squad gone aboard a carrier is back when it gets off, and no longer lost)
  const lost = new Map<string, LostUnit>();
  let before: { timeS: number; units: readonly FrameUnit[] } | null = null;
  let aimedBefore = new Map<string, FrameUnit[]>();
  for (const frame of frames) {
    for (const unit of frame.units) {
      tallyOf(unit);
      lost.delete(keyOf(unit.side, unit.id));
    }
    const aimedNow = aimersIn(frame);
    if (before) {
      const now = new Map(frame.units.map((unit) => [keyOf(unit.side, unit.id), unit]));
      for (const was of before.units) {
        const key = keyOf(was.side, was.id);
        const shooters = aimedNow.get(key) ?? aimedBefore.get(key) ?? [];
        const is = now.get(key);
        if (is) {
          credit(shooters, was.health - is.health);
          continue;
        }
        // gone: destroyed (a kill names it: its killer, else whoever aimed at it, takes its last life) or withdrawn
        const kill = killOf.get(key);
        if (kill) {
          const killer = kill.killer?.id != null && kill.killer.side !== was.side ? [{ side: kill.killer.side, id: kill.killer.id, kind: kill.killer.kind }] : shooters;
          credit(killer, was.health);
        }
        const tally = tallyOf(was);
        lost.set(key, { ...tally, goneS: before.timeS, killer: kill?.killer ?? null, how: kill ? "destroyed" : "gone" });
      }
    }
    before = frame;
    aimedBefore = aimedNow;
  }
  // (a lost unit's line shows its tally as it ended, kills credited later by the report included)
  return {
    units,
    lost: [...lost.values()].sort((a, b) => b.goneS - a.goneS || a.id - b.id).map((each) => ({ ...each, ...pick(units.get(keyOf(each.side, each.id))!) })),
  };
}

const pick = (tally: UnitTally) => ({ kills: tally.kills, damage: tally.damage });
