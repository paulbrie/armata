import { describe, expect, it } from "vitest";
import { APACHE, ApacheExpert, EXPERTS, airMissilesInFlight, missilesNear } from "./experts";
import { REPAIR_OUT, UNIT_FEATURES, UNIT_OUTPUTS, intentOf } from "./unit-net";

const inputOf = (values: Partial<Record<(typeof UNIT_FEATURES)[number], number>>) => {
  const input = new Float32Array(UNIT_FEATURES.length);
  input[UNIT_FEATURES.indexOf("strength")] = 1;
  input[UNIT_FEATURES.indexOf("enemy distance")] = 2;
  for (const [name, value] of Object.entries(values)) input[UNIT_FEATURES.indexOf(name as (typeof UNIT_FEATURES)[number])] = value;
  return input;
};
const decide = (expert: ApacheExpert, timeS: number, values: Parameters<typeof inputOf>[0], missileNear = false, unitId = 1) => {
  const out = new Float32Array(UNIT_OUTPUTS.length);
  expert.decide({ timeS, unitId, input: inputOf(values), missileNear }, out);
  return out;
};

describe("the Apache's rule (#945): close to the front line, pulling back from missiles", () => {
  it("holds and fires at what's in reach, closes on the front, else goes to its zone", () => {
    const apache = new ApacheExpert();
    expect(intentOf(decide(apache, 10, { "target in range": 1, "enemy distance": 1.2 }))).toBe("hold");
    expect(apache.reason(1)).toMatch(/firing/);
    expect(intentOf(decide(apache, 11, { "enemy distance": APACHE.frontKm - 0.5 }))).toBe("engage");
    // the inputs read 2 km for anything farther and for no enemy known: to its zone then
    expect(intentOf(decide(apache, 12, { "enemy distance": 2 }))).toBe("go");
    expect(apache.reason(1)).toMatch(/zone/);
    expect(intentOf(decide(apache, 13, { "enemy distance": APACHE.frontKm + 0.05 }))).toBe("go");
    // what flies isn't its business: no chase, no standing to fire at a jet
    expect(intentOf(decide(apache, 14, { "enemy flies": 1, "target in range": 1, "enemy distance": 0.5 }))).toBe("go");
  });

  it("pulls back from a missile, and keeps pulling back a while after; each helicopter its own", () => {
    const apache = new ApacheExpert();
    expect(intentOf(decide(apache, 100, { "target in range": 1 }, true))).toBe("back");
    expect(apache.reason(1)).toMatch(/missile/);
    expect(intentOf(decide(apache, 100 + APACHE.pullBackS - 1, { "target in range": 1 }))).toBe("back");
    expect(intentOf(decide(apache, 100 + APACHE.pullBackS + 1, { "target in range": 1 }))).toBe("hold");
    // another helicopter, no missile near it: fights on
    expect(intentOf(decide(apache, 101, { "target in range": 1 }, false, 2))).toBe("hold");
  });

  it("badly hurt, goes to be repaired", () => {
    const apache = new ApacheExpert();
    const out = decide(apache, 5, { strength: APACHE.repairBelow - 0.1, "target in range": 1 });
    expect(out[REPAIR_OUT]).toBe(1);
    expect(intentOf(out)).toBe("back");
    expect(EXPERTS.apache().kinds).toEqual(["helicopter"]);
  });
});

describe("the enemy missiles in flight near a unit (#945)", () => {
  const airMissiles = new Set(["stinger", "igla_s"]);
  it("reads the view's projectiles: the enemy's steering anti-air rounds, where each is now", () => {
    const raw = {
      projectiles: [
        { own: false, kind: "igla_s", path: [[0, 0, 5], [900, 1000, 60]] },
        { own: true, kind: "stinger", path: [[10, 10, 0], [20, 20, 30]] },
        { own: false, kind: "advanced_tank_ap", path: [[0, 0, 2], [950, 1000, 2]] },
        { own: false, kind: "stinger", path: [] },
      ],
    };
    const missiles = airMissilesInFlight(raw, airMissiles);
    expect(missiles).toEqual([[900, 1000]]);
    expect(missilesNear(missiles, [1000, 1100, 40])).toBe(true);
    expect(missilesNear(missiles, [2000, 2000, 40])).toBe(false);
  });

  it("finds none in a view without projectiles", () => {
    expect(airMissilesInFlight({ own: [] }, airMissiles)).toEqual([]);
    expect(airMissilesInFlight(null, airMissiles)).toEqual([]);
  });
});
