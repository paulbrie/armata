import type { BattleKill, FrameUnit } from "./frames";

/**
 * #945, what each unit did in a battle so far, from its frames (the owner's ask: kills and damage dealt per unit, and
 * the units lost). Damage is the life a unit took from the enemy, in points of a unit's life (each has 100): when a
 * unit's life falls between two frames, the loss is shared among the enemy units aiming at it then (its frames'
 * `targets`, as the kills are credited, `KillWatch`); a unit destroyed gives its last life to them the same way (or to
 * its killer, when the report names one). Life lost with nobody aiming (artillery on an area, mines) is no one's.
 * The units lost: those on the field once and gone since (one back, a squad off its carrier, isn't), with who destroyed
 * them (or withdrawn, none). `BattleTallier` follows a battle frame by frame (a replay stepping on doesn't count it all
 * again); a unit's last life is credited once it is gone for good, at its last disappearance. Pure.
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

type Shooter = Pick<FrameUnit, "side" | "id" | "kind">;

/** A battle's tally, frame by frame: `add` each frame in time order, `tally` with the kills up to then. */
export class BattleTallier {
  /** the frames added */
  count = 0;
  private readonly units = new Map<string, { side: string; id: number; kind: string; damage: number }>();
  /** units gone, by key: when last seen, their life then, who aimed at them (a squad back off its carrier: no longer) */
  private readonly gone = new Map<string, { side: string; id: number; kind: string; goneS: number; health: number; shooters: Shooter[] }>();
  private before: { timeS: number; units: readonly FrameUnit[] } | null = null;
  private aimedBefore = new Map<string, FrameUnit[]>();

  private unitOf(unit: Shooter) {
    const key = keyOf(unit.side, unit.id);
    let tally = this.units.get(key);
    if (!tally) this.units.set(key, (tally = { side: unit.side, id: unit.id, kind: unit.kind, damage: 0 }));
    return tally;
  }

  private credit(shooters: readonly Shooter[], points: number) {
    if (!shooters.length || points <= 0) return;
    for (const shooter of shooters) this.unitOf(shooter).damage += points / shooters.length;
  }

  add(frame: { timeS: number; units: readonly FrameUnit[] }): void {
    this.count += 1;
    for (const unit of frame.units) {
      this.unitOf(unit);
      this.gone.delete(keyOf(unit.side, unit.id));
    }
    const aimedNow = aimersIn(frame);
    if (this.before) {
      const now = new Map(frame.units.map((unit) => [keyOf(unit.side, unit.id), unit]));
      for (const was of this.before.units) {
        const key = keyOf(was.side, was.id);
        const shooters = aimedNow.get(key) ?? this.aimedBefore.get(key) ?? [];
        const is = now.get(key);
        if (is) this.credit(shooters, was.health - is.health);
        else this.gone.set(key, { side: was.side, id: was.id, kind: was.kind, goneS: this.before.timeS, health: was.health, shooters });
      }
    }
    this.before = frame;
    this.aimedBefore = aimedNow;
  }

  /** The tally now, with the battle's kills up to now (one stamped a moment later counts once its victim is gone): each unit's kills and damage, the units lost (the latest first). */
  tally(kills: readonly BattleKill[]): BattleTally {
    const units = new Map<string, UnitTally>([...this.units].map(([key, unit]) => [key, { ...unit, kills: 0 }]));
    const killOf = new Map<string, BattleKill>();
    const nowS = this.before?.timeS ?? 0;
    for (const kill of kills) {
      // a kill stamped after the frame now counts once its victim is gone (it's stamped as the victim goes)
      if (kill.timeS > nowS && !(kill.victim.id !== null && this.gone.has(keyOf(kill.victim.side, kill.victim.id)))) continue;
      if (kill.victim.id !== null) killOf.set(keyOf(kill.victim.side, kill.victim.id), kill);
      if (kill.killer?.id == null || kill.killer.side === kill.victim.side) continue;
      const key = keyOf(kill.killer.side, kill.killer.id);
      if (!units.has(key)) units.set(key, { side: kill.killer.side, id: kill.killer.id, kind: kill.killer.kind, kills: 0, damage: 0 });
      units.get(key)!.kills += 1;
    }
    // a unit gone for good: destroyed (a kill names it: its last life to its killer, else to whoever aimed at it) or withdrawn
    for (const [key, unit] of this.gone) {
      const kill = killOf.get(key);
      if (!kill) continue;
      const killer = kill.killer?.id != null && kill.killer.side !== unit.side ? [{ side: kill.killer.side, id: kill.killer.id, kind: kill.killer.kind }] : unit.shooters;
      // (into this tally's copy only: the frames' running count stays as the frames left it)
      for (const shooter of killer) {
        const at = keyOf(shooter.side, shooter.id);
        if (!units.has(at)) units.set(at, { side: shooter.side, id: shooter.id, kind: shooter.kind, kills: 0, damage: 0 });
        units.get(at)!.damage += unit.health / killer.length;
      }
    }
    const lost: LostUnit[] = [...this.gone].map(([key, unit]) => {
      const kill = killOf.get(key);
      const own = units.get(key);
      return { side: unit.side, id: unit.id, kind: unit.kind, kills: own?.kills ?? 0, damage: own?.damage ?? 0, goneS: unit.goneS, killer: kill?.killer ?? null, how: kill ? "destroyed" : "gone" };
    });
    return { units, lost: lost.sort((a, b) => b.goneS - a.goneS || a.id - b.id) };
  }
}

/** who aims at a unit, in a frame: the enemy units with it among their targets */
function aimersIn(frame: { units: readonly FrameUnit[] }): Map<string, FrameUnit[]> {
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
}

/** The tally over `frames` (in time order: those played up to the moment shown) and the battle's `kills` until then. */
export function tallyBattle(frames: readonly { timeS: number; units: readonly FrameUnit[] }[], kills: readonly BattleKill[]): BattleTally {
  const tallier = new BattleTallier();
  for (const frame of frames) tallier.add(frame);
  return tallier.tally(kills);
}
