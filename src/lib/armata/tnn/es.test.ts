import { describe, expect, it } from "vitest";
import { betterExam, DEFAULT_ES, generation, meanBattleS, pickMaps, startState, type Evaluate } from "@/lib/armata/tnn/es";
import { dice } from "@/lib/armata/tnn/net";

// A stand-in for the games: the fitness is how near the weights are to a target (the same on every map).
const target = [0.8, -0.5, 0.3, 0.1];
const toy: Evaluate = async (games) =>
  games.map((game) => {
    const distance = game.weights.reduce((sum, value, index) => sum + (value - target[index]!) ** 2, 0);
    const fitness = -distance;
    return { fitness, won: distance < 0.05, lost: distance > 1, lead: fitness * 100 };
  });

describe("evolution strategy", () => {
  it("moves the network towards better games, and keeps the best exam", async () => {
    const state = startState([0, 0, 0, 0], 7);
    const settings = { ...DEFAULT_ES, pop: 8, sigma: 0.1, lr: 0.05 };
    const lines = [];
    for (let gen = 0; gen < 60; gen++) lines.push(await generation(state, settings, ["1", "2"], ["9"], toy));
    expect(state.gen).toBe(60);
    expect(lines[0]!.exam.fitness).toBeLessThan(-0.7); // from −0.99 at the start
    expect(state.best!.exam.fitness).toBeGreaterThan(-0.05);
    expect(state.best!.exam.wins).toBe(1);
    expect(lines.at(-1)).toMatchObject({ gen: 60, exam: { games: 1 } });
  });

  it("is deterministic for a seed (a training resumed from its state goes the same way)", async () => {
    const run = async () => {
      const state = startState([0.1, 0.2, 0.3, 0.4], 3);
      for (let gen = 0; gen < 3; gen++) await generation(state, DEFAULT_ES, ["1"], ["9"], toy);
      return state;
    };
    const [a, b] = [await run(), await run()];
    expect(a.w).toEqual(b.w);

    const half = startState([0.1, 0.2, 0.3, 0.4], 3);
    await generation(half, DEFAULT_ES, ["1"], ["9"], toy);
    const resumed = structuredClone(half);
    for (let gen = 0; gen < 2; gen++) await generation(resumed, DEFAULT_ES, ["1"], ["9"], toy);
    expect(resumed.w).toEqual(a.w);
  });

  it("tells how long the games lasted in battle time: the variations' and the exam's, on average", async () => {
    // a variation's game lasts 100 s on map 1, 300 s on map 2; the exam's 600 s
    const timed: Evaluate = async (games) =>
      (await toy(games)).map((score, index) => ({ ...score, battleS: games[index]!.seed === "9" ? 600 : games[index]!.seed === "1" ? 100 : 300 }));
    const line = await generation(startState([0, 0, 0, 0], 1), { ...DEFAULT_ES, pop: 4, maps: 2 }, ["1", "2"], ["9"], timed);
    expect(line.exam.battleS).toBe(600);
    expect(line.battleS).toBeGreaterThanOrEqual(100);
    expect(line.battleS).toBeLessThanOrEqual(300);
    // games that don't say (a toy, or an older line) give none
    expect((await generation(startState([0, 0, 0, 0], 1), DEFAULT_ES, ["1"], ["9"], toy)).battleS).toBeUndefined();
    expect(meanBattleS([{ fitness: 0, won: false, lost: false, lead: 0, battleS: 100 }, { fitness: 0, won: false, lost: false, lead: 0, battleS: 201 }])).toBe(151);
  });

  it("plays each variation on the same maps, and the exam on its own", async () => {
    const seen: string[][] = [];
    const recording: Evaluate = async (games) => {
      seen.push(games.map((game) => game.seed));
      return toy(games);
    };
    await generation(startState([0, 0, 0, 0], 1), { ...DEFAULT_ES, pop: 4, maps: 2 }, ["1", "2", "3"], ["90", "91"], recording);
    const [variations, exam] = seen;
    expect(variations).toHaveLength(4 * 2);
    for (let v = 0; v < 4; v++) expect(variations!.slice(v * 2, v * 2 + 2)).toEqual(variations!.slice(0, 2));
    expect(exam).toEqual(["90", "91"]);
  });

  it("draws a generation's maps without replacement: as many as the pool plays each once", () => {
    const pool = ["101", "102", "103", "104", "105", "106", "107", "108"];
    for (const seed of [1, 2, 3]) expect(pickMaps(pool, 8, dice(seed)).sort()).toEqual(pool);
    // more than the pool: a second pass
    const twice = pickMaps(["1", "2"], 4, dice(9));
    expect(twice.filter((map) => map === "1")).toHaveLength(2);
    expect(pickMaps(["1", "2", "3"], 2, dice(4))).toHaveLength(2);
    expect(new Set(pickMaps(["1", "2", "3"], 2, dice(4))).size).toBe(2);
    expect(pickMaps([], 3, dice(1))).toEqual([]);
  });

  it("ranks exams by wins, then losses, then fitness", () => {
    const exam = (wins: number, losses: number, fitness: number) => ({ games: 2, wins, losses, lead: 0, fitness });
    expect(betterExam(exam(1, 1, -5), exam(0, 0, 9))).toBe(true);
    expect(betterExam(exam(1, 0, -5), exam(1, 1, 9))).toBe(true);
    expect(betterExam(exam(1, 1, 2), exam(1, 1, 3))).toBe(false);
    expect(betterExam(exam(0, 2, -9), null)).toBe(true);
  });
});
