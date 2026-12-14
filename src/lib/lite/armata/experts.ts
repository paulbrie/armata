import { distanceM } from "./frame";
import type { ArmataKind } from "./kinds";
import type { LiteExpert } from "./script-names";
import { RuleExpert, type RuleSet } from "./rules";
import { REPAIR_OUT, UNIT_FEATURES, UNIT_OUTPUTS } from "./unit-net";

/**
 * #945, deterministic experts: a kind's units played by a rule written by hand instead of their network, beside the
 * commander's network and the other kinds' (mixed experts). An expert writes the unit network's outputs (`UNIT_OUTPUTS`)
 * from its inputs (`UNIT_FEATURES`) and what the seat adds that a network doesn't see: the enemy missiles in flight
 * near the unit, from Armata's view of its side (its projectiles). Pure.
 */

export interface ExpertLook {
  /** seconds since tick 0 */
  timeS: number;
  unitId: number;
  /** the unit's inputs, as its network would read them */
  input: Float32Array;
  /** an enemy missile that can hit it is in flight near it (`missilesNear`) */
  missileNear: boolean;
}

export interface UnitExpert {
  readonly name: string;
  readonly kinds: readonly ArmataKind[];
  /**
   * writes the unit's outputs (`UNIT_OUTPUTS`); false: it leaves this unit to its network this look (#945: a rule set
   * whose "otherwise" is its network, and no row of it holding)
   */
  decide(look: ExpertLook, out: Float32Array): boolean | void;
  /** in words, for the watchers and the logs: why it chose what it chose last for this unit */
  reason(unitId: number): string | null;
  /** #945: its last decision for this unit sends it back to be recycled (Armata's refund: home, for part of its price) */
  recycle?(unitId: number): boolean;
}

const at = (name: (typeof UNIT_FEATURES)[number]) => UNIT_FEATURES.indexOf(name);
const out = (name: (typeof UNIT_OUTPUTS)[number]) => UNIT_OUTPUTS.indexOf(name);

/** The Apache's numbers. */
export const APACHE = {
  /** an enemy missile this near the helicopter (its flight's latest point, metres) makes it pull back */
  missileM: 600,
  /** and for this long after it last saw one (seconds) */
  pullBackS: 20,
  /** hurt below this strength, it goes to be repaired (a supply truck near the front) */
  repairBelow: 0.35,
  /**
   * it closes on an enemy on the ground nearer than this (kilometres): the front line; farther, it goes to its zone.
   * Below the inputs' cap on distance (2 km, also what "no enemy known" reads), or it would close on nothing
   */
  frontKm: 1.8,
} as const;

/**
 * The Apache (#945, the owner's rule): attack helicopters stay close to the front line and pull back when missiles come
 * at them. With no missile near: an enemy on the ground within its weapons' reach, it holds and fires (from as far as
 * it reaches); one within `frontKm`, it closes on it; none, it goes to the zone its commander gave its kind. An enemy
 * missile within `missileM` (or a hit while one flew), it falls back, and keeps falling back `pullBackS`; badly hurt,
 * it goes to be repaired. It never goes after what flies (its missiles are for the ground).
 */
export class ApacheExpert implements UnitExpert {
  readonly name = "Apache";
  readonly kinds = ["helicopter"] as const;
  private readonly pullBackUntil = new Map<number, number>();
  private readonly reasons = new Map<number, string>();

  decide(look: ExpertLook, outputs: Float32Array): void {
    outputs.fill(-1);
    const input = look.input;
    const strength = input[at("strength")]!;
    const enemyKm = input[at("enemy distance")]!;
    const enemyFlies = input[at("enemy flies")]! > 0.5;
    const inRange = input[at("target in range")]! > 0.5;
    const hit = input[at("hit lately")]! > 0;
    if (look.missileNear) this.pullBackUntil.set(look.unitId, look.timeS + APACHE.pullBackS);
    const pullingBack = (this.pullBackUntil.get(look.unitId) ?? -Infinity) > look.timeS;
    const say = (intent: (typeof UNIT_OUTPUTS)[number], reason: string) => {
      outputs[out(intent)] = 1;
      this.reasons.set(look.unitId, reason);
    };
    if (strength < APACHE.repairBelow) {
      // repaired if a truck is near (the seat sends it there); falling back meanwhile
      outputs[REPAIR_OUT] = 1;
      say("back", `hurt (${Math.round(strength * 100)}%): back to be repaired`);
      return;
    }
    if (pullingBack) {
      say("back", look.missileNear ? "missile incoming: pulling back" : hit ? "hit: pulling back" : "pulling back after a missile");
      return;
    }
    if (!enemyFlies && inRange) {
      say("hold", "target in reach: holding and firing");
      return;
    }
    if (!enemyFlies && enemyKm < APACHE.frontKm) {
      say("engage", `enemy ${enemyKm.toFixed(1)} km: closing to firing range`);
      return;
    }
    say("go", "to the front: its zone");
  }

  reason(unitId: number): string | null {
    return this.reasons.get(unitId) ?? null;
  }
}

/** The experts by name (`LITE_EXPERTS`), as `--west-experts` and a setting's `experts` name them. */
export const EXPERTS: Record<LiteExpert, () => UnitExpert> = { apache: () => new ApacheExpert() };
export type ExpertName = LiteExpert;

/**
 * A side's experts from its names and its rule sets (#945: built on the settings card; theirs first, a kind in both
 * plays by its set), each a new one (an expert remembers its units: one per battle).
 */
export const expertsFrom = (names: readonly LiteExpert[] | undefined, ruleSets?: readonly RuleSet[]): UnitExpert[] => [
  ...(ruleSets ?? []).map((set) => new RuleExpert(set)),
  ...(names ?? []).map((name) => EXPERTS[name]()),
];

/**
 * The enemy missiles in flight that can hit what flies low (`airMissiles`: the weapons that steer and reach low air),
 * where each is this tick: from Armata's view of a side (its `projectiles`: each one's path, whether it's its own,
 * its weapon). A view without projectiles (Lite Sim's, a test's): none.
 */
export function airMissilesInFlight(raw: unknown, airMissiles: ReadonlySet<string>): [number, number][] {
  const projectiles = (raw as { projectiles?: unknown } | null)?.projectiles;
  if (!Array.isArray(projectiles)) return [];
  const at: [number, number][] = [];
  for (const each of projectiles as { own?: boolean; kind?: string; path?: number[][] }[]) {
    if (each.own || !each.kind || !airMissiles.has(each.kind) || !Array.isArray(each.path) || !each.path.length) continue;
    const point = each.path[each.path.length - 1]!;
    if (point.length >= 2) at.push([point[0]!, point[1]!]);
  }
  return at;
}

/** A missile of these within `metres` of `position`. */
export const missilesNear = (missiles: readonly (readonly number[])[], position: readonly number[], metres = APACHE.missileM) =>
  missiles.some((missile) => distanceM(missile, position) <= metres);
