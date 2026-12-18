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
  eliteFromSaved,
  applyGeneration,
  DEFAULT_CONFIG,
  evalMapsOf,
  evaluate,
  evaluationJobs,
  evaluationPool,
  judgeElite,
  learningSlots,
  opponentRanks,
  planGeneration,
  poolJob,
  poolOf,
  poolWeight,
  REVERT_DROP,
  rivalsFrom,
  runGeneration,
  savedBestOf,
  saveSlots,
  summarizeEvaluation,
  type LiteConfig,
} from "./trainer";
import type { BattleResult } from "./sim";
import { ARMATA_LAYOUT } from "./armata/trainer";
import { LiteConfigSchema, PoolEntrySchema } from "@/schemas/entities/lite";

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

    it("uses each saved opponent's own link mode", () => {
      const settings = { links: "peers" as const, filterRequests: false };
      const pool = new Map([[SAVE, { brains: [], settings }]]);
      expect(poolJob(SAVE, { brains: [], mapSeed: 101, seed: 101 }, pool)).toMatchObject({ rivalLinks: "peers", rivalFilterRequests: false });
    });

    it("plays a save only once it's loaded, and Armata's AI at the settings' level when nothing else can", () => {
      expect(poolOf(pooled)).toEqual(["ai:hard", "sentinel"]);
      expect(poolOf(pooled, kept())).toEqual(["ai:hard", "sentinel", SAVE]);
      expect(poolOf({ ...pooled, pool: [SAVE] })).toEqual([`ai:${pooled.difficulty}`]);
    });

    it("plays each of our scripts by its name (#931: the Phalanx beside the Sentinel), as a fixed opponent of the evaluation", () => {
      const scripted: LiteConfig = { ...pooled, pool: ["phalanx", "sentinel", SAVE] };
      expect(poolOf(scripted, kept())).toEqual(["phalanx", "sentinel", SAVE]);
      expect(evaluationPool(scripted, kept())).toEqual(["phalanx", "sentinel"]);
      expect(poolJob("phalanx", { brains: [], mapSeed: 101, seed: 101 })).toMatchObject({ rivals: null, rivalScript: "phalanx", opponent: "phalanx" });
      expect(PoolEntrySchema.safeParse("phalanx").success).toBe(true);
      expect(PoolEntrySchema.safeParse("battery").success).toBe(true);
      expect(PoolEntrySchema.safeParse("phalanx2").success).toBe(false);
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

    const result = (outcome: "won" | "lost") =>
      ({ rewards: [], score: { blue: 0, red: 0 }, zones: { blue: 0, red: 0 }, alive: { blue: 0, red: 0 }, start: { blue: 0, red: 0 }, outcome }) as unknown as BattleResult;

    it("is evaluated against each of its fixed opponents on the maps (its saves only when it holds nothing else), and tells the wins against each", () => {
      const population = createPopulation(pooled, DEFAULT_REWARDS, { seed: 4 });
      const jobs = evaluationJobs(population, [101, 102], "pool", kept());
      expect(jobs.map((job) => `${job.opponent}@${job.mapSeed}`)).toEqual(["ai:hard@101", "ai:hard@102", "sentinel@101", "sentinel@102"]);
      const onlySaves = createPopulation({ ...pooled, pool: [SAVE] }, DEFAULT_REWARDS, { seed: 4 });
      expect(evaluationJobs(onlySaves, [101], "pool", kept()).map((job) => job.opponent)).toEqual([SAVE]);
      const stats = summarizeEvaluation(population, [result("won"), result("won"), result("lost"), result("won")], jobs);
      expect(stats).toMatchObject({ wins: 3, maps: 4, against: { "ai:hard": { wins: 2, maps: 2 }, sentinel: { wins: 1, maps: 2 } } });
      // no pool: no breakdown
      expect(summarizeEvaluation(population, [result("won")], evaluationJobs(population, [101])).against).toBeUndefined();
    });
  });

  describe("a pool's focus", () => {
    const SAVE = "save:0343cda3-330f-4a4e-8c47-8bab2ace4884";
    const kept = () => new Map([[SAVE, createSlots(small, seededRandom(8)).map((slot) => slot.params)]]);
    const focused: LiteConfig = { ...small, opponent: "pool", population: 40, pool: ["ai:hard", "sentinel", SAVE], poolFocus: true };
    const result = (outcome: "won" | "lost") =>
      ({ rewards: [1, 2], score: { blue: 0, red: 0 }, zones: { blue: 0, red: 0 }, alive: { blue: 0, red: 0 }, start: { blue: 0, red: 0 }, outcome }) as unknown as BattleResult;

    it("weighs an opponent by the share of its battles lost lately: never beaten ~1, always beaten a little, unknown half", () => {
      expect(poolWeight()).toBeCloseTo(0.55, 10);
      expect(poolWeight({ wins: 0, maps: 20 })).toBeGreaterThan(0.95);
      expect(poolWeight({ wins: 20, maps: 20 })).toBeLessThan(0.1);
      expect(poolWeight({ wins: 20, maps: 20 })).toBeGreaterThan(0);
    });

    it("gives the pairs to the opponents by their weights, each one's side by side; off, each in turn", () => {
      const population = createPopulation(focused, DEFAULT_REWARDS, { seed: 4 });
      population.poolRecord.set("sentinel", { wins: 0, maps: 10 });
      population.poolRecord.set(SAVE, { wins: 10, maps: 10 });
      const pairs = planGeneration(population, kept()).jobs.filter((_, index) => index % 2 === 0).map((job) => job.opponent);
      const count = (entry: string) => pairs.filter((each) => each === entry).length;
      // weights ~1.0 (Sentinel), 0.55 (hard, unknown), 0.1 (the save): of 20 pairs ~12, ~7, ~1
      expect(count("sentinel")).toBeGreaterThanOrEqual(11);
      expect(count("ai:hard")).toBeGreaterThanOrEqual(6);
      expect(count(SAVE)).toBeLessThanOrEqual(2);
      expect(pairs.length).toBe(20);
      // side by side: an opponent's pairs in one run
      expect(pairs.filter((each, index) => index === 0 || pairs[index - 1] !== each).length).toBeLessThanOrEqual(3);
      const even = planGeneration(createPopulation({ ...focused, poolFocus: false }, DEFAULT_REWARDS, { seed: 4 }), kept()).jobs.filter((_, index) => index % 2 === 0).map((job) => job.opponent);
      expect(even.slice(0, 3)).toEqual(["ai:hard", "sentinel", SAVE]);
    });

    it("keeps each opponent's training battles won, the earlier ones fading", () => {
      const population = createPopulation({ ...focused, population: 4 }, DEFAULT_REWARDS, { seed: 4 });
      population.poolRecord.set(SAVE, { wins: 10, maps: 10 });
      const plan = planGeneration(population, kept());
      applyGeneration(population, plan, plan.jobs.map((job) => result(job.opponent === "sentinel" ? "lost" : "won")));
      const played = new Set(plan.jobs.map((job) => job.opponent!));
      for (const entry of played) {
        const games = plan.jobs.filter((job) => job.opponent === entry).length;
        const before = entry === SAVE ? 10 * 0.95 : 0;
        expect(population.poolRecord.get(entry)).toEqual({ maps: before + games, wins: entry === "sentinel" ? 0 : before + games });
      }
      if (!played.has(SAVE)) expect(population.poolRecord.get(SAVE)!.maps).toBeCloseTo(9.5, 10);
    });
  });

  describe("focus: only the networks listed learn", () => {
    const armata: LiteConfig = { ...small, population: 6, hidden: 16, sameMap: false, maps: 4 };
    // every slot's reward differs from battle to battle: each network would learn
    const results = (count: number, random: () => number) =>
      Array.from({ length: count }, () => ({ rewards: Array.from({ length: 9 }, () => random()), outcome: "won" }) as unknown as BattleResult);
    const changed = (config: LiteConfig) => {
      const population = createPopulation(config, DEFAULT_REWARDS, { seed: 5, layout: ARMATA_LAYOUT });
      const before = population.slots.map((slot) => Float32Array.from(slot.params));
      const plan = planGeneration(population);
      applyGeneration(population, plan, results(plan.jobs.length, seededRandom(6)));
      return { plan, moved: population.slots.map((slot, index) => slot.params.some((value, i) => value !== before[index]![i])) };
    };

    it("names Armata's slots by kind, then the commander; none listed (or none known) means all", () => {
      expect(ARMATA_LAYOUT.slotNames(armata)).toEqual(["infantry", "tank", "helicopter", "transport", "artillery", "airDefense", "supply", "aircraft", "commander"]);
      const population = createPopulation(armata, DEFAULT_REWARDS, { seed: 5, layout: ARMATA_LAYOUT });
      expect(learningSlots(population).every(Boolean)).toBe(true);
      expect(learningSlots({ ...population, config: { ...armata, train: ["helicopter", "commander"] } })).toEqual([false, false, true, false, false, false, false, false, true]);
    });

    it("plays the others unperturbed and leaves them (and their Adam moments) as they are", () => {
      const { plan, moved } = changed({ ...armata, train: ["helicopter", "artillery"] });
      expect(moved).toEqual([false, false, true, false, true, false, false, false, false]);
      // the frozen play their own weights in every battle; the learning ones a nudge each way
      const population = createPopulation({ ...armata, train: ["helicopter", "artillery"] }, DEFAULT_REWARDS, { seed: 5, layout: ARMATA_LAYOUT });
      for (const job of plan.jobs) {
        expect(job.brains[0]).toEqual(population.slots[0]!.params);
        expect(job.brains[8]).toEqual(population.slots[8]!.params);
      }
      expect(plan.jobs[0]!.brains[2]).not.toEqual(population.slots[2]!.params);
      expect(changed(armata).moved.every(Boolean)).toBe(true);
    });

    it("is a setting saves from before it read as all networks learning, and only known names", () => {
      expect(LiteConfigSchema.parse({ ...armata, train: undefined }).train).toEqual([]);
      expect(LiteConfigSchema.safeParse({ ...armata, train: ["dragon"] }).success).toBe(false);
    });
  });

  describe("the evaluation's maps and the best networks so far", () => {
    it("is judged on the settings' number of maps, from 101 on without 104", () => {
      expect(evalMapsOf(5)).toEqual([101, 102, 103, 105, 106]);
      expect(evalMapsOf(99)).toHaveLength(20);
      const population = createPopulation({ ...small, sameMap: false, evalMaps: 4 }, DEFAULT_REWARDS, { seed: 1 });
      expect(evaluationJobs(population).map((job) => job.mapSeed)).toEqual([101, 102, 103, 105]);
    });

    it("keeps the best evaluation's networks and, asked to, goes back to them on a drop of REVERT_DROP or more", () => {
      const population = createPopulation({ ...small, keepBest: true }, DEFAULT_REWARDS, { seed: 1 });
      population.generation = 10;
      let { elite } = judgeElite(population, null, "k", 30, 40);
      expect(elite).toMatchObject({ generation: 10, wins: 30, maps: 40 });
      const best = Float32Array.from(population.slots[0]!.params);
      const bestM = Float32Array.from(population.slots[0]!.m);
      // the networks move on
      population.generation = 15;
      population.slots[0]!.params[0]! += 1;
      population.slots[0]!.m[0] = 0.5;
      // a small drop: kept as they are
      let verdict = judgeElite(population, elite, "k", 30 - Math.ceil(REVERT_DROP * 40) + 1, 40);
      expect(verdict).toMatchObject({ reverted: false, elite: { generation: 10 } });
      expect(population.slots[0]!.params[0]).not.toBe(best[0]);
      // a large one: back to the best, its moments too
      verdict = judgeElite(population, elite, "k", 22, 40);
      expect(verdict.reverted).toBe(true);
      expect([...population.slots[0]!.params]).toEqual([...best]);
      expect([...population.slots[0]!.m]).toEqual([...bestM]);
      // a drop of REVERT_DROP exactly (33 → 27 of 40): back too, whatever the rounding
      const exact = judgeElite(population, null, "exact", 33, 40).elite;
      population.slots[0]!.params[0]! += 1;
      expect(judgeElite(population, exact, "exact", 27, 40).reverted).toBe(true);
      // not asked to: kept
      population.config = { ...population.config, keepBest: false };
      population.slots[0]!.params[0]! += 1;
      expect(judgeElite(population, elite, "k", 0, 40).reverted).toBe(false);
      // as good or better: the best now
      population.generation = 20;
      ({ elite } = judgeElite(population, elite, "k", 30, 40));
      expect(elite.generation).toBe(20);
      // another evaluation: the best starts over
      population.generation = 21;
      expect(judgeElite(population, elite, "other", 1, 40)).toMatchObject({ reverted: false, elite: { generation: 21, wins: 1 } });
    });

    it("keeps the best networks as a save does, and takes them back only where they fit", () => {
      const population = createPopulation({ ...small, keepBest: true }, DEFAULT_REWARDS, { seed: 1 });
      population.generation = 7;
      const { elite } = judgeElite(population, null, "k", 9, 10);
      const saved = savedBestOf(elite, population);
      expect(saved).toEqual({ key: "k", generation: 7, wins: 9, maps: 10, slots: saveSlots(population.slots) });
      // read back: the same weights, fresh Adam moments; judged as the best still
      const back = eliteFromSaved(population, structuredClone(saved))!;
      expect(back.slots.map((slot) => [...slot.params])).toEqual(population.slots.map((slot) => [...slot.params]));
      expect(back.slots.every((slot) => slot.m.every((value) => value === 0) && slot.v.every((value) => value === 0))).toBe(true);
      population.slots[0]!.params[0]! += 1;
      expect(judgeElite(population, back, "k", 1, 10)).toMatchObject({ reverted: true, elite: { generation: 7 } });
      expect(population.slots[0]!.params[0]).toBe(saved.slots[0]!.params[0]);
      // networks of another shape, or none kept: nothing
      const other = createPopulation({ ...small, hidden: 16 }, DEFAULT_REWARDS, { seed: 1 });
      expect(eliteFromSaved(other, saved)).toBeNull();
      expect(eliteFromSaved(population, undefined)).toBeNull();
    });

    it("keeps a best saved before inputs were added at the end, with zero weights for them (#930)", () => {
      const population = createPopulation({ ...small, keepBest: true }, DEFAULT_REWARDS, { seed: 1, layout: ARMATA_LAYOUT });
      const { elite } = judgeElite(population, null, "k", 9, 10);
      const now = savedBestOf(elite, population);
      // the same networks as a save from before them kept them: each unit network two inputs short
      const hidden = small.hidden;
      const short = (params: number[], inputs: number) =>
        params.filter((_, index) => index >= inputs * hidden || index % inputs < inputs - 2);
      const before = {
        ...now,
        slots: now.slots.map((slot) => {
          const inputs = ARMATA_LAYOUT.shapeOf(slot.kind).inputs;
          return slot.kind === "commander" ? slot : { ...slot, params: short(slot.params, inputs).map((value, index) => value + (index % 7) * 0.01) };
        }),
      };
      const back = eliteFromSaved(population, before)!;
      expect(back).toMatchObject({ key: "k", wins: 9, maps: 10 });
      back.slots.forEach((slot, index) => {
        const kind = population.slots[index]!.kind;
        expect(slot.params.length).toBe(population.slots[index]!.params.length);
        if (kind === "commander") return;
        const inputs = ARMATA_LAYOUT.shapeOf(kind).inputs;
        // the added inputs' weights are 0, the others as saved
        for (let h = 0; h < hidden; h += 1) expect([slot.params[h * inputs + inputs - 2], slot.params[h * inputs + inputs - 1]]).toEqual([0, 0]);
        expect(short([...slot.params], inputs)).toEqual(before.slots[index]!.params.map((value) => Math.fround(value)));
      });
      // without the layout (an old caller), as before: not these networks' shape
      expect(eliteFromSaved({ slots: population.slots }, before)).toBeNull();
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
