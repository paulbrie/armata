import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "@/lib/lite/defaults";
import { LiteConfigSchema, RuleSetSchema } from "@/schemas/entities/lite";
import { ApacheExpert, type UnitExpert } from "./experts";
import { APACHE_RULE_SET, ARTILLERY_AMMO_RULE_SET, RuleExpert, blankRuleSet, conditionWords, firstMatch, ruleValues, ruleWords, type RuleSet } from "./rules";
import { COVER_OUT, REPAIR_OUT, UNIT_FEATURES, UNIT_OUTPUTS, intentOf } from "./unit-net";

const inputOf = (values: Partial<Record<(typeof UNIT_FEATURES)[number], number>>) => {
  const input = new Float32Array(UNIT_FEATURES.length);
  input[UNIT_FEATURES.indexOf("strength")] = 1;
  input[UNIT_FEATURES.indexOf("ammunition")] = 1;
  input[UNIT_FEATURES.indexOf("enemy distance")] = 2;
  for (const [name, value] of Object.entries(values)) input[UNIT_FEATURES.indexOf(name as (typeof UNIT_FEATURES)[number])] = value;
  return input;
};
const play = (expert: UnitExpert, timeS: number, values: Parameters<typeof inputOf>[0], missileNear = false, unitId = 1) => {
  const out = new Float32Array(UNIT_OUTPUTS.length);
  expert.decide({ timeS, unitId, input: inputOf(values), missileNear }, out);
  return out;
};

describe("rule sets built by hand (#945)", () => {
  it("reads a unit's inputs in a person's units: life in %, distances in km, counts, yes or no", () => {
    const values = ruleValues(inputOf({ strength: 0.4, "enemy distance": 1.25, "enemies near": 0.6, "target in range": 1, "hit lately": 0.2 }), true);
    expect(values).toMatchObject({ targetInRange: 1, hitLately: 1, missileNear: 1, enemyFlies: 0 });
    expect(values.life).toBeCloseTo(40, 4);
    expect(values.enemyKm).toBeCloseTo(1.25, 5);
    expect(values.enemiesNear).toBeCloseTo(3, 4);
  });

  it("decides by the first row whose conditions all hold, else its otherwise; says why", () => {
    const set: RuleSet = {
      name: "Careful tanks",
      kinds: ["tank"],
      rules: [
        { when: [{ input: "life", op: "<", value: 30 }], then: "back", also: ["cover"] },
        { when: [{ input: "targetInRange", op: "=", value: 1 }], then: "hold", say: "firing" },
      ],
      otherwise: "go",
    };
    expect(firstMatch(set, { life: 20, targetInRange: 1 })).toBe(0);
    expect(firstMatch(set, { life: 80, targetInRange: 1 })).toBe(1);
    expect(firstMatch(set, { life: 80, targetInRange: 0 })).toBe(-1);
    const expert = new RuleExpert(set);
    const hurt = play(expert, 0, { strength: 0.2 });
    expect(intentOf(hurt)).toBe("back");
    expect(hurt[COVER_OUT]).toBe(1);
    expect(expert.reason(1)).toBe("fall back, take cover (Life < 30 %)");
    expect(intentOf(play(expert, 1, { "target in range": 1 }))).toBe("hold");
    expect(expert.reason(1)).toBe("firing");
    expect(intentOf(play(expert, 2, {}))).toBe("go");
    expect(conditionWords({ input: "enemyFlies", op: "=", value: 0 })).toBe("not nearest enemy flies");
  });

  it("sends a unit back to be recycled: it falls back meanwhile, and says so; never as a set's otherwise (#945)", () => {
    const set: RuleSet = { name: "Thrift", kinds: ["tank"], rules: [{ when: [{ input: "life", op: "<", value: 20 }], then: "recycle" }], otherwise: "go" };
    const expert = new RuleExpert(set);
    expect(intentOf(play(expert, 0, { strength: 0.1 }))).toBe("back");
    expect(expert.recycle(1)).toBe(true);
    expect(expert.reason(1)).toBe("send back & recycle (Life < 20 %)");
    play(expert, 1, { strength: 0.9 });
    expect(expert.recycle(1)).toBe(false);
    expect(RuleSetSchema.safeParse(set).success).toBe(true);
    expect(RuleSetSchema.safeParse({ ...set, otherwise: "recycle" }).success).toBe(false);
  });

  it("leaves a unit to its network when no row holds and its otherwise says so (#945: rules on top of a network)", () => {
    const set: RuleSet = {
      name: "Rearm or recycle",
      kinds: ["artillery"],
      rules: [
        { when: [{ input: "ammunition", op: "<", value: 30 }, { input: "supplyKm", op: "<", value: 1.5 }], then: "back", also: ["repair"] },
        { when: [{ input: "ammunition", op: "<", value: 5 }], then: "recycle" },
      ],
      otherwise: "network",
    };
    const expert = new RuleExpert(set);
    const out = new Float32Array(UNIT_OUTPUTS.length);
    expect(expert.decide({ timeS: 0, unitId: 1, input: inputOf({ ammunition: 0.8 }), missileNear: false }, out)).toBe(false);
    expect(expert.reason(1)).toBeNull();
    // short, a truck near: to it; empty, none near: home for a refund
    const rearm = play(expert, 1, { ammunition: 0.2, "supply distance": 0.6 });
    expect(intentOf(rearm)).toBe("back");
    expect(rearm[REPAIR_OUT]).toBe(1);
    play(expert, 2, { ammunition: 0.02, "supply distance": 2 });
    expect(expert.recycle(1)).toBe(true);
    expect(RuleSetSchema.safeParse(set).success).toBe(true);
  });

  it("keeps a row's action as long as it says once it fires, each unit its own", () => {
    const expert = new RuleExpert(APACHE_RULE_SET);
    expect(intentOf(play(expert, 100, { "target in range": 1 }, true))).toBe("back");
    expect(intentOf(play(expert, 119, { "target in range": 1 }))).toBe("back");
    expect(intentOf(play(expert, 121, { "target in range": 1 }))).toBe("hold");
    expect(intentOf(play(expert, 101, { "target in range": 1 }, false, 2))).toBe("hold");
  });

  it("the Apache preset plays as the Apache's rule written in code", () => {
    const cases: [Parameters<typeof inputOf>[0], boolean][] = [
      [{ strength: 0.2, "target in range": 1 }, false],
      [{ "target in range": 1 }, true],
      [{ "target in range": 1, "enemy distance": 0.8 }, false],
      [{ "target in range": 1, "enemy flies": 1, "enemy distance": 0.5 }, false],
      [{ "enemy distance": 1.2 }, false],
      [{ "enemy distance": 2 }, false],
    ];
    cases.forEach(([values, missile], index) => {
      const coded = play(new ApacheExpert(), index, values, missile);
      const built = play(new RuleExpert(APACHE_RULE_SET), index, values, missile);
      expect(intentOf(built)).toBe(intentOf(coded));
      expect(built[REPAIR_OUT]).toBe(coded[REPAIR_OUT]);
    });
  });

  it("is kept with the networks: the presets are valid, a save without rule sets has none", () => {
    expect(RuleSetSchema.parse(APACHE_RULE_SET)).toEqual(APACHE_RULE_SET);
    expect(RuleSetSchema.parse(blankRuleSet())).toEqual(blankRuleSet());
    expect(RuleSetSchema.parse(ARTILLERY_AMMO_RULE_SET)).toEqual(ARTILLERY_AMMO_RULE_SET);
    expect(RuleSetSchema.safeParse({ ...blankRuleSet(), kinds: [] }).success).toBe(false);
    const older: Partial<typeof DEFAULT_CONFIG> = { ...DEFAULT_CONFIG };
    delete older.ruleSets;
    expect(LiteConfigSchema.parse(older).ruleSets).toEqual([]);
    expect(ruleWords({ when: [], then: "engage" })).toBe("engage");
  });
});
