import { describe, expect, it } from "vitest";
import { createBrainRunner, FEATURES, features, initParams, INPUTS, paramCount, upgradeParams } from "./brain";
import { seededRandom } from "./map";
import { createWorld, DEFAULT_REWARDS } from "./sim";
import { centredRanks, createPopulation, createSlots, DEFAULT_CONFIG, evaluate, runGeneration, saveSlots, type LiteConfig } from "./trainer";

const small: LiteConfig = {
  ...DEFAULT_CONFIG,
  population: 8,
  hidden: 8,
  duration: 40,
  blue: { infantry: 1, tank: 1, helicopter: 0, transport: 0, artillery: 0 },
  opponent: "none",
  sameMap: true,
  mapSeed: 3,
};

describe("lite brain", () => {
  it("fills every input, with numbers", () => {
    const world = createWorld({ mapSeed: 2, duration: 60, blue: DEFAULT_CONFIG.blue, red: DEFAULT_CONFIG.blue, rewards: DEFAULT_REWARDS });
    const out = new Float32Array(INPUTS).fill(Number.NaN);
    for (const unit of world.units) {
      features(world, unit, out);
      expect(out.every(Number.isFinite)).toBe(true);
    }
  });

  it("sees no enemy it doesn't see (fog of war)", () => {
    const world = createWorld({ mapSeed: 2, duration: 60, blue: DEFAULT_CONFIG.blue, red: DEFAULT_CONFIG.blue, rewards: DEFAULT_REWARDS });
    const out = new Float32Array(INPUTS);
    // at the start the sides are 160 m apart: out of every unit's sight
    features(world, world.units[0]!, out);
    expect(out[FEATURES.indexOf("enemy distance")]).toBe(2);
    const clear = createWorld({ mapSeed: 2, duration: 60, blue: DEFAULT_CONFIG.blue, red: DEFAULT_CONFIG.blue, rewards: DEFAULT_REWARDS, fog: false });
    features(clear, clear.units[0]!, out);
    expect(out[FEATURES.indexOf("enemy distance")]).toBeLessThan(2);
  });

  it("keeps a network from before an input and an output were added, the new ones' weights 0", () => {
    const hidden = 8;
    const before = INPUTS - 1;
    const old = Array.from({ length: before * hidden + (hidden + 1) * 3 }, (_, index) => index + 1);
    const upgraded = upgradeParams(old, hidden)!;
    expect(upgraded).toHaveLength(paramCount(hidden));
    for (let h = 0; h < hidden; h += 1) {
      expect(upgraded.slice(h * INPUTS, h * INPUTS + before)).toEqual(old.slice(h * before, (h + 1) * before));
      expect(upgraded[h * INPUTS + before]).toBe(0);
    }
    // its 3 outputs as they were, then "hold" (added after) all 0: off
    expect(upgraded.slice(INPUTS * hidden)).toEqual([...old.slice(before * hidden), ...new Array<number>(hidden + 1).fill(0)]);
    expect(upgradeParams([1, 2, 3], hidden)).toBeNull();
    // two inputs behind (a network from before both): it fits as well
    expect(upgradeParams(Array.from({ length: (INPUTS - 2) * hidden + (hidden + 1) * 3 }, () => 1), hidden)).toHaveLength(paramCount(hidden));
    // and a save of then trains on: its weights kept
    const slots = createSlots({ ...small, hidden }, seededRandom(1), [{ kind: "infantry", params: old }]);
    expect(Array.from(slots[0]!.params)).toEqual(upgraded);
  });

  it("knows when its side sees an enemy it could hit from where it stands", () => {
    const world = createWorld({ mapSeed: 2, duration: 60, blue: { ...DEFAULT_CONFIG.blue }, red: DEFAULT_CONFIG.blue, rewards: DEFAULT_REWARDS, fog: false });
    const out = new Float32Array(INPUTS);
    const gun = world.units.find((unit) => unit.side === "blue" && unit.kind === "artillery")!;
    // at the start red's front row is 167 m off: out of its 160
    features(world, gun, out);
    expect(out[FEATURES.indexOf("target in range")]).toBe(0);
    const tank = world.units.find((unit) => unit.side === "red" && unit.kind === "tank")!;
    tank.x = gun.x;
    tank.z = gun.z + 150;
    features(world, gun, out);
    expect(out[FEATURES.indexOf("target in range")]).toBe(1);
    // under fog, nobody of blue's sees it there: no target
    const fogged = createWorld({ mapSeed: 2, duration: 60, blue: { ...DEFAULT_CONFIG.blue }, red: DEFAULT_CONFIG.blue, rewards: DEFAULT_REWARDS });
    const foggedGun = fogged.units.find((unit) => unit.side === "blue" && unit.kind === "artillery")!;
    const foggedTank = fogged.units.find((unit) => unit.side === "red" && unit.kind === "tank")!;
    foggedTank.x = foggedGun.x;
    foggedTank.z = foggedGun.z + 150;
    features(fogged, foggedGun, out);
    expect(out[FEATURES.indexOf("target in range")]).toBe(0);
  });

  it("answers moves within [-1, 1]", () => {
    const world = createWorld({ mapSeed: 2, duration: 60, blue: DEFAULT_CONFIG.blue, red: null, rewards: DEFAULT_REWARDS });
    const params = initParams(16, seededRandom(1));
    expect(params).toHaveLength(paramCount(16));
    const action = createBrainRunner(16)(world, world.units[0]!, params);
    for (const value of [action.mx, action.mz, action.ride]) expect(Math.abs(value)).toBeLessThanOrEqual(1);
  });
});

describe("lite trainer", () => {
  it("ranks rewards from -0.5 to 0.5 whatever their scale", () => {
    centredRanks([10, -3, 1000, 5]).forEach((rank, index) => expect(rank).toBeCloseTo([1 / 6, -0.5, 0.5, -1 / 6][index]!, 9));
  });

  it("keeps saved networks of the right shape and starts afresh otherwise", () => {
    const slots = createSlots(small, seededRandom(1));
    const saved = saveSlots(slots);
    expect(createSlots(small, seededRandom(9), saved).map((slot) => Array.from(slot.params))).toEqual(saved.map((slot) => slot.params));
    const bigger = createSlots({ ...small, hidden: 16 }, seededRandom(9), saved);
    expect(bigger[0]!.params).toHaveLength(paramCount(16));
    // one more infantry: the tank keeps its network, the second infantry starts fresh
    const more = createSlots({ ...small, blue: { ...small.blue, infantry: 2 } }, seededRandom(9), saved);
    expect(more.map((slot) => slot.kind)).toEqual(["infantry", "infantry", "tank"]);
    expect(Array.from(more[0]!.params)).toEqual(saved[0]!.params);
    expect(Array.from(more[2]!.params)).toEqual(saved[1]!.params);
    expect(Array.from(more[1]!.params)).not.toEqual(saved[0]!.params);
  });

  it("is deterministic from a seed", () => {
    const once = () => {
      const population = createPopulation(small, DEFAULT_REWARDS, { seed: 5 });
      runGeneration(population, () => 0);
      return runGeneration(population, () => 0);
    };
    expect(once()).toEqual(once());
  });

  it("learns to get closer to the zones", () => {
    const population = createPopulation(small, DEFAULT_REWARDS, { seed: 2 });
    const before = evaluate(population).evalReward;
    let after = before;
    for (let generation = 0; generation < 12; generation += 1) after = runGeneration(population).evalReward;
    expect(population.generation).toBe(12);
    expect(after).toBeGreaterThan(before + 20);
  });
});
