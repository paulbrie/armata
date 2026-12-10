import { describe, expect, it } from "vitest";
import { actionOf, createBrainRunner, FEATURES, features, initParams, INPUTS, paramCount, upgradeParams } from "./brain";
import { seededRandom } from "./map";
import { commanderFeatures, COMMANDER_FEATURES, COMMANDER_NET, COMMAND_STEPS, ordersOf } from "./commander";
import { createWorld, DEFAULT_REWARDS, updateSight, wayToGoal } from "./sim";
import {
  centredRanks,
  createMatch,
  createPopulation,
  createSlots,
  DEFAULT_CONFIG,
  evaluate,
  evaluationJobs,
  opponentRanks,
  planGeneration,
  poolOf,
  rivalsFrom,
  runGeneration,
  saveSlots,
  summarizeEvaluation,
  type LiteConfig,
} from "./trainer";
import type { BattleResult } from "./sim";

const small: LiteConfig = {
  ...DEFAULT_CONFIG,
  population: 8,
  hidden: 8,
  duration: 60,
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

  it("reads its order: the way to its zone and the stance", () => {
    const world = createWorld({ mapSeed: 2, duration: 60, blue: DEFAULT_CONFIG.blue, red: null, rewards: DEFAULT_REWARDS });
    const tank = world.units.find((unit) => unit.kind === "tank")!;
    world.orders.blue[1] = { zone: 2, stance: -0.5 };
    const out = new Float32Array(INPUTS);
    features(world, tank, out);
    expect(out[FEATURES.indexOf("stance")]).toBe(-0.5);
    expect(Math.hypot(out[FEATURES.indexOf("way dx")]!, out[FEATURES.indexOf("way dz")]!)).toBeCloseTo(1, 5);
    const zone = world.zones[2]!;
    // in km, along its way (round blocks, up and down hills): never less than straight
    expect(out[FEATURES.indexOf("way distance")]).toBeGreaterThanOrEqual(Math.hypot(zone.x - tank.x, zone.z - tank.z) / 1000 - 0.03);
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
    expect(upgraded.slice(INPUTS * hidden)).toEqual([...old.slice(before * hidden), ...new Array<number>(hidden + 1).fill(0)]);
    expect(upgradeParams([1, 2, 3], hidden)).toBeNull();
    // a save of then trains on: its weights kept
    const slots = createSlots({ ...small, hidden }, seededRandom(1), [{ kind: "infantry", params: old }]);
    expect(Array.from(slots[0]!.params)).toEqual(upgraded);
  });

  it("knows when its side sees an enemy it could hit from where it stands", () => {
    // without fog, an enemy a kilometre off: in the howitzer's reach (#668: Armata's, 1.3 km)
    const world = createWorld({ mapSeed: 2, duration: 60, blue: { ...DEFAULT_CONFIG.blue }, red: DEFAULT_CONFIG.blue, rewards: DEFAULT_REWARDS, fog: false });
    const out = new Float32Array(INPUTS);
    const gun = world.units.find((unit) => unit.side === "blue" && unit.kind === "artillery")!;
    const enemy = world.units.find((unit) => unit.side === "red" && unit.kind === "tank")!;
    enemy.x = gun.x;
    enemy.z = gun.z + 1000;
    features(world, gun, out);
    expect(out[FEATURES.indexOf("target in range")]).toBe(1);
    // under fog, with nobody of blue's but the gun (its own sight short): no target
    const fogged = createWorld({ mapSeed: 2, duration: 60, blue: { ...DEFAULT_CONFIG.blue }, red: DEFAULT_CONFIG.blue, rewards: DEFAULT_REWARDS });
    const foggedGun = fogged.units.find((unit) => unit.side === "blue" && unit.kind === "artillery")!;
    for (const unit of fogged.units) if (unit.side === "blue" && unit !== foggedGun) unit.alive = false;
    updateSight(fogged);
    features(fogged, foggedGun, out);
    expect(out[FEATURES.indexOf("target in range")]).toBe(0);
  });

  it("answers moves within [-1, 1]", () => {
    const world = createWorld({ mapSeed: 2, duration: 60, blue: DEFAULT_CONFIG.blue, red: null, rewards: DEFAULT_REWARDS });
    const params = initParams(16, seededRandom(1));
    expect(params).toHaveLength(paramCount(16));
    const action = createBrainRunner(16)(world, world.units[0]!, params);
    for (const value of [action.ride, action.hold ?? 0]) expect(Math.abs(value)).toBeLessThanOrEqual(1);
    // go and engage add up: at most 2 long, the sim takes 1
    expect(Math.hypot(action.mx, action.mz)).toBeLessThanOrEqual(2);
  });

  it("goes along its way and towards the enemy, as its outputs say", () => {
    const world = createWorld({ mapSeed: 2, duration: 60, blue: DEFAULT_CONFIG.blue, red: DEFAULT_CONFIG.blue, rewards: DEFAULT_REWARDS, fog: false });
    const tank = world.units.find((unit) => unit.side === "blue" && unit.kind === "tank")!;
    const way = wayToGoal(world, tank);
    const on = actionOf(world, tank, [1, 0, 0, 0]);
    expect([on.mx, on.mz]).toEqual([way.dx, way.dz]);
    const back = actionOf(world, tank, [-1, 0, 0, 0]);
    expect([back.mx, back.mz]).toEqual([-way.dx, -way.dz]);
    // engage: northwards, red is north
    expect(actionOf(world, tank, [0, 1, 0, 0]).mz).toBeGreaterThan(0.5);
    expect(actionOf(world, tank, [0, -1, 0, 0]).mz).toBeLessThan(-0.5);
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
    expect(more.map((slot) => slot.kind)).toEqual(["infantry", "infantry", "tank", "reserve", "reserve", "reserve", "reserve", "reserve", "commander"]);
    expect(Array.from(more[0]!.params)).toEqual(saved[0]!.params);
    expect(Array.from(more[2]!.params)).toEqual(saved[1]!.params);
    expect(Array.from(more[1]!.params)).not.toEqual(saved[0]!.params);
    // the reinforcements' and the commander's kept too, the commander's its own size
    expect(more.slice(3).map((slot) => Array.from(slot.params))).toEqual(saved.slice(2).map((slot) => slot.params));
    expect(more.at(-1)!.params).toHaveLength(paramCount(small.hidden, COMMANDER_NET));
  });

  it("is deterministic from a seed", () => {
    const once = () => {
      const population = createPopulation(small, DEFAULT_REWARDS, { seed: 5 });
      runGeneration(population, () => 0);
      return runGeneration(population, () => 0);
    };
    expect(once()).toEqual(once());
  });

  it("learns to follow its orders (to its zone, faster than it starts out)", () => {
    const population = createPopulation(small, DEFAULT_REWARDS, { seed: 2 });
    const before = evaluate(population).evalReward;
    let after = before;
    for (let generation = 0; generation < 12; generation += 1) after = runGeneration(population).evalReward;
    expect(population.generation).toBe(12);
    expect(after).toBeGreaterThan(before + 2);
  });
});

describe("lite commander", () => {
  it("sees the whole battle as its side does, every input a number", () => {
    const world = createWorld({ mapSeed: 2, duration: 60, blue: DEFAULT_CONFIG.blue, red: DEFAULT_CONFIG.blue, rewards: DEFAULT_REWARDS });
    const out = new Float32Array(COMMANDER_NET.inputs).fill(Number.NaN);
    commanderFeatures(world, "blue", out);
    expect(out.every(Number.isFinite)).toBe(true);
    expect(out[COMMANDER_FEATURES.indexOf("tanks left")]).toBe(1);
    // under fog it sees none of red's at the start
    expect(out[COMMANDER_FEATURES.indexOf("enemies seen")]).toBe(0);
  });

  it("orders each kind to its highest-scored zone, with its stance", () => {
    const out = new Array<number>(COMMANDER_NET.outputs).fill(0);
    // infantry: east, attack; tanks: middle, survival
    out[2] = 0.9;
    out[3] = 0.7;
    out[5] = 0.4;
    out[7] = -1;
    expect(ordersOf(out).slice(0, 2)).toEqual([
      { zone: 2, stance: 0.7 },
      { zone: 1, stance: -1 },
    ]);
  });

  it("gives its orders at the start and every few seconds in a battle", () => {
    const slots = createSlots(small, seededRandom(4));
    const match = createMatch(small, DEFAULT_REWARDS, slots.map((slot) => slot.params), 3);
    match.advance();
    const first = JSON.stringify(match.world.orders.blue);
    expect(match.world.orders.blue).toHaveLength(5);
    // a random commander may say the same: what counts is that it's its own, not the default
    for (let i = 1; i < COMMAND_STEPS; i += 1) match.advance();
    expect(JSON.stringify(match.world.orders.blue)).toBe(first);
    expect(match.world.orders.blue.every((order) => order.stance !== 0)).toBe(true);
  });
});

describe("lite self-play (#474)", () => {
  const selfPlay: LiteConfig = { ...small, opponent: "self", selfEvery: 3, sameMap: true };

  it("lets red see the field mirrored front to back: an enemy ahead reads ahead for either side", () => {
    const world = createWorld({ mapSeed: 2, duration: 60, blue: small.blue, red: small.blue, rewards: DEFAULT_REWARDS, fog: false });
    const blue = world.units.find((unit) => unit.side === "blue" && unit.kind === "tank")!;
    const red = world.units.find((unit) => unit.side === "red" && unit.kind === "tank")!;
    // face to face, 300 m apart, nobody else near
    for (const unit of world.units) if (unit !== blue && unit !== red) unit.alive = false;
    blue.x = red.x = 1000;
    blue.z = 800;
    red.z = 1100;
    updateSight(world);
    const seenByBlue = new Float32Array(INPUTS);
    const seenByRed = new Float32Array(INPUTS);
    features(world, blue, seenByBlue);
    features(world, red, seenByRed);
    const dz = FEATURES.indexOf("enemy dz");
    expect(seenByBlue[dz]).toBeCloseTo(0.3, 5);
    expect(seenByRed[dz]).toBeCloseTo(0.3, 5);
  });

  it("plays red with the networks it's given (its commander's orders too), and red's rules when told to", () => {
    const random = seededRandom(5);
    const slots = createSlots(selfPlay, random).map((slot) => slot.params);
    const rivals = createSlots(selfPlay, seededRandom(6)).map((slot) => slot.params);
    const played = createMatch(selfPlay, DEFAULT_REWARDS, slots, 3, 3, rivals);
    expect(played.world.units.some((unit) => unit.side === "red")).toBe(true);
    for (let step = 0; step < COMMAND_STEPS + 1; step += 1) played.advance();
    // red's commander spoke (not the default order everywhere)
    expect(played.world.orders.red.some((order) => order.zone !== 1 || order.stance !== 0)).toBe(true);
    const ruled = createMatch(selfPlay, DEFAULT_REWARDS, slots, 3, 3, null);
    for (let step = 0; step < COMMAND_STEPS + 1; step += 1) ruled.advance();
    expect(ruled.world.orders.red.every((order) => order.zone === 1 && order.stance === 0)).toBe(true);
  });

  it("evaluates against the networks chosen for it: red's rules, blue's own (mirror), or kept ones, whatever the opponent", () => {
    const scripted: LiteConfig = { ...small, opponent: "scripted" };
    const population = createPopulation(scripted, DEFAULT_REWARDS, { seed: 2 });
    expect(evaluationJobs(population).every((job) => job.rivals === null)).toBe(true);
    const mirror = evaluationJobs(population, [101], "mirror")[0]!;
    expect(mirror.rivals!.map((params) => [...params])).toEqual(mirror.brains.map((params) => [...params]));
    const kept = createSlots(scripted, seededRandom(8)).map((slot) => slot.params);
    expect(evaluationJobs(population, [101, 102], kept).every((job) => job.rivals === kept)).toBe(true);
    // red plays them though the training's red plays its rules: its commander speaks
    const played = createMatch(scripted, DEFAULT_REWARDS, mirror.brains, 3, 3, kept);
    for (let step = 0; step < COMMAND_STEPS + 1; step += 1) played.advance();
    expect(played.world.orders.red.some((order) => order.zone !== 1 || order.stance !== 0)).toBe(true);
  });

  describe("a pool of opponents", () => {
    const SAVE = "save:0343cda3-330f-4a4e-8c47-8bab2ace4884";
    const pooled: LiteConfig = { ...small, opponent: "pool", population: 8, pool: ["ai:hard", "sentinel", SAVE] };
    const kept = () => new Map([[SAVE, createSlots(small, seededRandom(8)).map((slot) => slot.params)]]);

    it("plays a save only once it's loaded, and Armata's AI at the settings' level when nothing else can", () => {
      expect(poolOf(pooled)).toEqual(["ai:hard", "sentinel"]);
      expect(poolOf(pooled, kept())).toEqual(["ai:hard", "sentinel", SAVE]);
      expect(poolOf({ ...pooled, pool: [SAVE] })).toEqual([`ai:${pooled.difficulty}`]);
    });

    it("gives each pair one opponent in turn (both its variations the same), shifted a step each generation", () => {
      const rivals = kept();
      const population = createPopulation(pooled, DEFAULT_REWARDS, { seed: 4 });
      const plan = planGeneration(population, rivals);
      expect(plan.jobs.map((job) => job.opponent)).toEqual(["ai:hard", "ai:hard", "sentinel", "sentinel", SAVE, SAVE, "ai:hard", "ai:hard"]);
      // each as that opponent plays: Armata's AI at its level, the Sentinel's script, the save's networks
      expect(plan.jobs[0]).toMatchObject({ rivals: null, difficulty: "hard" });
      expect(plan.jobs[2]).toMatchObject({ rivals: null, rivalScript: "sentinel" });
      expect(plan.jobs[4]!.rivals).toBe(rivals.get(SAVE));
      population.generation += 1;
      expect(planGeneration(population, rivals).jobs[0]!.opponent).toBe("sentinel");
    });

    it("ranks the variations among those that met the same opponent", () => {
      const jobs = [{ opponent: "a" }, { opponent: "a" }, { opponent: "b" }, { opponent: "b" }];
      // b is far harder: together, its better variation would still rank below a's worse one
      expect(opponentRanks([100, 90, 1, 2], jobs)).toEqual([0.5, -0.5, -0.5, 0.5]);
      expect(opponentRanks([100, 90, 1, 2], [])).toEqual(centredRanks([100, 90, 1, 2]));
      // a pair that did equally (its kind bought in neither battle) gets no weight, whatever their order
      expect(opponentRanks([0, 0, 5, 3], jobs)).toEqual([0, 0, 0.5, -0.5]);
      centredRanks([3, 0, 0, 3]).forEach((rank, index) => expect(rank).toBeCloseTo([1 / 3, -1 / 3, -1 / 3, 1 / 3][index]!, 10));
    });

    it("is evaluated against each opponent on the maps, and tells the wins against each", () => {
      const population = createPopulation(pooled, DEFAULT_REWARDS, { seed: 4 });
      const jobs = evaluationJobs(population, [101, 102], "pool", kept());
      expect(jobs.map((job) => `${job.opponent}@${job.mapSeed}`)).toEqual(["ai:hard@101", "ai:hard@102", "sentinel@101", "sentinel@102", `${SAVE}@101`, `${SAVE}@102`]);
      const result = (outcome: "won" | "lost") =>
        ({ rewards: [], score: { blue: 0, red: 0 }, zones: { blue: 0, red: 0 }, alive: { blue: 0, red: 0 }, start: { blue: 0, red: 0 }, outcome }) as unknown as BattleResult;
      const stats = summarizeEvaluation(population, [result("won"), result("won"), result("lost"), result("won"), result("lost"), result("lost")], jobs);
      expect(stats).toMatchObject({ wins: 3, maps: 6, against: { "ai:hard": { wins: 2, maps: 2 }, sentinel: { wins: 1, maps: 2 }, [SAVE]: { wins: 0, maps: 2 } } });
      // no pool: no breakdown
      expect(summarizeEvaluation(population, [result("won")], evaluationJobs(population, [101])).against).toBeUndefined();
    });
  });

  it("fits a save's networks to these settings as red's: the n-th of each kind, fresh where none fits", () => {
    const bigger: LiteConfig = { ...small, blue: { ...small.blue, tank: 2 } };
    const saved = saveSlots(createSlots(small, seededRandom(3)));
    const { rivals, fitted, of } = rivalsFrom(bigger, saved);
    expect(of).toBe(rivals.length);
    // the second tank's network is new: the rest kept
    expect(fitted).toBe(of - 1);
    expect([...rivals[0]!]).toEqual(saved[0]!.params.map((value) => Math.fround(value)));
    // another hidden size: (almost) none fits (a size may happen to read as a smaller network's, as a load takes it)
    expect(rivalsFrom({ ...small, hidden: 16 }, saved).fitted).toBeLessThan(2);
  });

  it("trains against a copy of its own networks, taken afresh every selfEvery generations", () => {
    const population = createPopulation(selfPlay, DEFAULT_REWARDS, { seed: 9 });
    runGeneration(population);
    const first = population.rivals!;
    expect(population.rivalsAt).toBe(0);
    expect(first.map((params) => params.length)).toEqual(population.slots.map((slot) => slot.params.length));
    runGeneration(population);
    runGeneration(population);
    expect(population.rivals).toBe(first);
    runGeneration(population);
    expect(population.rivals).not.toBe(first);
    expect(population.rivalsAt).toBe(3);
    // a copy, not the networks themselves
    expect(population.rivals![0]).not.toBe(population.slots[0]!.params);
  });
});
