import type { ArmataKind } from "./kinds";
import type { ExpertLook, UnitExpert } from "./experts";
import { AIM_OUT, COVER_OUT, REPAIR_OUT, RIDE_OUT, SMOKE_OUT, UNIT_FEATURES, UNIT_OUTPUTS } from "./unit-net";

/**
 * #945, rule sets built by hand (the owner's ask: "visually build deterministic rules for how a unit behaves"): for
 * the units of some kinds, an ordered list of rows read top to bottom, the first whose conditions all hold deciding
 * what the unit does (go to its spot in its zone, engage, hold, fall back; and smoke, cover, repair, ride), else the
 * set's "otherwise". A row may keep its action a while once it fires ("for 20 s": the Apache's pulling back), and say
 * what it does in words (the watchers' notes). Conditions read what a unit's network reads (`UNIT_FEATURES`), in the
 * units a person thinks in (life in %, distances in km), and what only an expert sees (an enemy missile near it).
 * The editor's tester and the battles evaluate them with the same functions. Pure.
 */

export type RuleInputKind = "number" | "flag";

export interface RuleInputInfo {
  label: string;
  kind: RuleInputKind;
  /** the unit's input it reads (absent: an expert's own, `missile near`) */
  feature?: (typeof UNIT_FEATURES)[number];
  /** what a person writes, times this, is the input (life in %: 0.01) */
  scale: number;
  unit: string;
  min: number;
  max: number;
  step: number;
  hint: string;
}

const number = (label: string, feature: (typeof UNIT_FEATURES)[number], scale: number, unit: string, max: number, step: number, hint: string, min = 0): RuleInputInfo => ({
  label,
  kind: "number",
  feature,
  scale,
  unit,
  min,
  max,
  step,
  hint,
});
const flag = (label: string, feature: (typeof UNIT_FEATURES)[number] | undefined, hint: string): RuleInputInfo => ({ label, kind: "flag", ...(feature ? { feature } : {}), scale: 1, unit: "", min: 0, max: 1, step: 1, hint });

/** What a condition can read, in the order the editor offers them. */
export const RULE_INPUTS = {
  life: number("Life", "strength", 0.01, "%", 100, 5, "what is left of the unit: a vehicle's hull, a squad's soldiers"),
  ammunition: number("Ammunition", "ammunition", 0.01, "%", 100, 5, "rounds left, of the most it carried"),
  enemyKm: number("Nearest enemy", "enemy distance", 1, "km", 2, 0.1, "the nearest enemy identified; 2 km reads as farther, or none known"),
  enemyFlies: flag("Nearest enemy flies", "enemy flies", "a helicopter or a jet"),
  targetInRange: flag("Enemy in its reach", "target in range", "the nearest enemy is within its weapons' reach"),
  enemiesNear: number("Enemies within 600 m", "enemies near", 0.2, "", 10, 1, "enemies identified within 600 m"),
  contactsNear: number("Contacts within 600 m", "contacts near", 0.2, "", 10, 1, "enemies heard or glimpsed, not identified, within 600 m"),
  friendsClose: number("Friends within 60 m", "friends close", 0.2, "", 10, 1, "our units bunched within 60 m: one shell gets both"),
  missileNear: flag("Missile coming", undefined, "an enemy missile that can hit what flies low, within 600 m of it"),
  hitLately: flag("Hit lately", "hit lately", "it lost life in the last few seconds"),
  suppressed: flag("Suppressed", "suppressed", "pinned down by fire"),
  inCover: flag("In cover", "in cover", "in a building, a forest or behind a hill"),
  moving: flag("Moving", "moving", "under way, not standing"),
  aboard: flag("Aboard a carrier", "aboard", "a squad riding in its carrier"),
  carrying: flag("Carrying a squad", "carrying", "a carrier with a squad aboard"),
  smokeReady: flag("Smoke ready", "smoke ready", "it has smoke to pop"),
  goalKm: number("Its spot in its zone", "goal distance", 1, "km", 2, 0.1, "how far its place in its kind's zone is"),
  coverKm: number("Nearest cover", "cover distance", 1, "km", 2, 0.1, "the nearest building, forest or hill to hide in"),
  supplyKm: number("Nearest supply truck", "supply distance", 1, "km", 2, 0.1, "where it can be repaired and rearmed"),
  hurtFriendKm: number("Nearest hurt friend", "hurt friend distance", 1, "km", 2, 0.1, "a friend hurt or short of rounds (a supply truck's work)"),
  battleTime: number("Battle gone", "time", 0.01, "%", 100, 5, "the share of the battle's length played"),
  stance: number("Its kind's stance", "stance", 1, "", 1, 0.1, "the commander's word for its kind: −1 survive … +1 attack", -1),
} as const satisfies Record<string, RuleInputInfo>;

export type RuleInput = keyof typeof RULE_INPUTS;
export const RULE_INPUT_KEYS = Object.keys(RULE_INPUTS) as [RuleInput, ...RuleInput[]];

/** #945 "recycle": sent back home and refunded (Armata's refund: part of its price back as it leaves the field) */
export const RULE_ACTIONS = ["go", "engage", "hold", "back", "recycle"] as const;
export type RuleAction = (typeof RULE_ACTIONS)[number];
export const ACTION_WORDS: Record<RuleAction, string> = { go: "go to its spot", engage: "engage", hold: "hold", back: "fall back", recycle: "send back & recycle" };
/**
 * what a set's "otherwise" may be: not recycling (it would send every unit of its kinds home); #945 "network": no row
 * holding, the unit's own network plays it (rules on top of a trained network: G.1's artillery rearmed or recycled…)
 */
export const OTHERWISE_ACTIONS = ["go", "engage", "hold", "back", "network"] as const;
export type OtherwiseAction = (typeof OTHERWISE_ACTIONS)[number];
export const OTHERWISE_WORDS: Record<OtherwiseAction, string> = { ...ACTION_WORDS, network: "its network decides" };

export const RULE_EXTRAS = ["smoke", "cover", "repair", "ride"] as const;
export type RuleExtra = (typeof RULE_EXTRAS)[number];
export const EXTRA_WORDS: Record<RuleExtra, string> = { smoke: "pop smoke", cover: "take cover", repair: "get repaired", ride: "board a carrier" };

export const RULE_OPS = ["<", ">"] as const;

export interface RuleCondition {
  input: RuleInput;
  /** a number's: below or above; a flag's: "=" (yes, value 1; no, value 0) */
  op: "<" | ">" | "=";
  value: number;
}

export interface UnitRule {
  when: RuleCondition[];
  then: RuleAction;
  also?: RuleExtra[];
  /** once it fires, it keeps its action this long (seconds), whatever else holds */
  forS?: number;
  /** in words, for the watchers (absent: said from the row) */
  say?: string;
}

export interface RuleSet {
  name: string;
  kinds: ArmataKind[];
  rules: UnitRule[];
  otherwise: OtherwiseAction;
  otherwiseSay?: string;
}

export const RULES_MAX = 12;
export const CONDITIONS_MAX = 4;
export const RULE_SETS_MAX = 8;
export const SAY_MAX = 60;

/** What a unit reads now, in a person's units, by input (`RULE_INPUTS`). */
export type RuleValues = Record<RuleInput, number>;

const FEATURE_INDEX = new Map(UNIT_FEATURES.map((name, index) => [name, index]));

/** The values its conditions read, from a unit's inputs (as its network reads them) and what the seat adds. */
export function ruleValues(input: ArrayLike<number>, missileNear: boolean): RuleValues {
  const values = {} as RuleValues;
  for (const key of RULE_INPUT_KEYS) {
    const info: RuleInputInfo = RULE_INPUTS[key];
    if (!info.feature) {
      values[key] = key === "missileNear" && missileNear ? 1 : 0;
      continue;
    }
    const raw = input[FEATURE_INDEX.get(info.feature)!] ?? 0;
    values[key] = info.kind === "flag" ? (raw > 0.5 || (key === "hitLately" && raw > 0) ? 1 : 0) : raw / info.scale;
  }
  return values;
}

/** Whether a condition holds on these values. */
export function holds(condition: RuleCondition, values: Partial<RuleValues>): boolean {
  const value = values[condition.input] ?? 0;
  if (RULE_INPUTS[condition.input].kind === "flag") return (value > 0.5 ? 1 : 0) === (condition.value > 0.5 ? 1 : 0);
  return condition.op === "<" ? value < condition.value : value > condition.value;
}

/** The first row whose conditions all hold (−1: none, the set's "otherwise"). A row with no condition always holds. */
export function firstMatch(set: Pick<RuleSet, "rules">, values: Partial<RuleValues>): number {
  return set.rules.findIndex((rule) => rule.when.every((condition) => holds(condition, values)));
}

/** A condition in words: "Life < 35 %", "Missile coming". */
export function conditionWords(condition: RuleCondition): string {
  const info: RuleInputInfo = RULE_INPUTS[condition.input];
  if (info.kind === "flag") return condition.value > 0.5 ? info.label : `not ${info.label.toLowerCase()}`;
  return `${info.label} ${condition.op === "<" ? "<" : ">"} ${condition.value}${info.unit ? ` ${info.unit}` : ""}`;
}

/** What a row does, in words (its own words if it has them): for the watchers and the editor. */
export function ruleWords(rule: Pick<UnitRule, "then" | "also" | "say" | "when">): string {
  if (rule.say?.trim()) return rule.say.trim();
  const extras = (rule.also ?? []).map((extra) => EXTRA_WORDS[extra]);
  const action = [ACTION_WORDS[rule.then], ...extras].join(", ");
  return rule.when.length ? `${action} (${rule.when.map(conditionWords).join(", ")})` : action;
}

const OUT = (name: (typeof UNIT_OUTPUTS)[number]) => UNIT_OUTPUTS.indexOf(name);
const EXTRA_OUT: Record<RuleExtra, number> = { smoke: SMOKE_OUT, cover: COVER_OUT, repair: REPAIR_OUT, ride: RIDE_OUT };

/** A unit played by a rule set: the battles' side of the editor's rows. */
export class RuleExpert implements UnitExpert {
  readonly name: string;
  readonly kinds: readonly ArmataKind[];
  private readonly keep = new Map<number, { until: number; row: number }>();
  private readonly reasons = new Map<number, string>();
  private readonly recycling = new Set<number>();

  constructor(private readonly set: RuleSet) {
    this.name = set.name;
    this.kinds = set.kinds;
  }

  decide(look: ExpertLook, outputs: Float32Array): boolean {
    outputs.fill(-1);
    // (its aim: the nearest target, as a network's 0s would choose)
    for (let index = AIM_OUT; index < outputs.length; index += 1) outputs[index] = 0;
    const kept = this.keep.get(look.unitId);
    let row = kept && kept.until > look.timeS ? kept.row : firstMatch(this.set, ruleValues(look.input, look.missileNear));
    if (row >= this.set.rules.length) row = -1;
    const rule = row >= 0 ? this.set.rules[row]! : null;
    // #945: no row holding, and its network plays the rest: this unit is the network's this look
    if (!rule && this.set.otherwise === "network") {
      this.recycling.delete(look.unitId);
      this.reasons.delete(look.unitId);
      return false;
    }
    if (rule?.forS && !(kept && kept.until > look.timeS && kept.row === row)) this.keep.set(look.unitId, { until: look.timeS + rule.forS, row });
    const action = rule?.then ?? (this.set.otherwise as RuleAction);
    // recycling: it falls back meanwhile; the seat sends it home for its refund (`recycle`)
    outputs[OUT(action === "recycle" ? "back" : action)] = 1;
    if (action === "recycle") this.recycling.add(look.unitId);
    else this.recycling.delete(look.unitId);
    for (const extra of rule?.also ?? []) outputs[EXTRA_OUT[extra]] = 1;
    this.reasons.set(look.unitId, rule ? ruleWords(rule) : this.set.otherwiseSay?.trim() || OTHERWISE_WORDS[this.set.otherwise]);
    return true;
  }

  reason(unitId: number): string | null {
    return this.reasons.get(unitId) ?? null;
  }

  recycle(unitId: number): boolean {
    return this.recycling.has(unitId);
  }
}

/** A set to start from: nothing but its "otherwise". */
export const blankRuleSet = (kinds: ArmataKind[] = ["tank"]): RuleSet => ({ name: "My rules", kinds, rules: [], otherwise: "go" });

/** The Apache's rule (`experts.ts`), as rows to start from and change. */
export const APACHE_RULE_SET: RuleSet = {
  name: "Apache",
  kinds: ["helicopter"],
  rules: [
    { when: [{ input: "life", op: "<", value: 35 }], then: "back", also: ["repair"], say: "hurt: back to be repaired" },
    { when: [{ input: "missileNear", op: "=", value: 1 }], then: "back", forS: 20, say: "missile incoming: pulling back" },
    {
      when: [
        { input: "targetInRange", op: "=", value: 1 },
        { input: "enemyFlies", op: "=", value: 0 },
      ],
      then: "hold",
      say: "target in reach: holding and firing",
    },
    {
      when: [
        { input: "enemyKm", op: "<", value: 1.8 },
        { input: "enemyFlies", op: "=", value: 0 },
      ],
      then: "engage",
      say: "closing to firing range",
    },
  ],
  otherwise: "go",
  otherwiseSay: "to the front: its zone",
};

/**
 * #945, the owner's: a trained network's artillery, rearmed at a supply truck when short, sent back for its refund
 * when empty with none near; the network plays it the rest of the time.
 */
export const ARTILLERY_AMMO_RULE_SET: RuleSet = {
  name: "Artillery: rearm or recycle",
  kinds: ["artillery"],
  rules: [
    {
      when: [
        { input: "ammunition", op: "<", value: 30 },
        { input: "supplyKm", op: "<", value: 1.5 },
      ],
      then: "back",
      also: ["repair"],
      say: "short of rounds: to the supply truck",
    },
    { when: [{ input: "ammunition", op: "<", value: 5 }], then: "recycle", say: "out of rounds: home for a refund" },
  ],
  otherwise: "network",
};

/** The sets to start from, by name. */
export const RULE_PRESETS: Record<string, () => RuleSet> = {
  Blank: () => blankRuleSet(),
  Apache: () => structuredClone(APACHE_RULE_SET),
  "Artillery: rearm or recycle": () => structuredClone(ARTILLERY_AMMO_RULE_SET),
};
