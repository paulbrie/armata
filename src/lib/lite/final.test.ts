import { mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkFinalSeeds, finalMatches, FINAL_SEEDS, reportFinal, writeWinner } from "../../../scripts/lite-final";
import { keepFinalist, readFinalists, writeRun } from "../../../scripts/lite-finalists";
import { ARMATA_LAYOUT } from "./armata/trainer";
import { DEFAULT_CONFIG, EVAL_SEEDS } from "./defaults";
import { DEFAULT_REWARDS } from "./sim";
import { createPopulation, saveSlots, type SavedBest } from "./trainer";
import { LITE_MAX_MAPS, LITE_SAVE_VERSION, LiteSaveSchema, type LiteSave } from "@/schemas/entities/lite";
import { ARMIES } from "@/schemas/entities/tnn";

vi.mock("node:fs/promises", { spy: true });

const candidate = (generation: number, wins: number, key = "ordinary evaluation"): SavedBest => ({
  key, generation, wins, maps: 20, slots: [{ kind: "commander", params: [generation] }],
});

const dirs: string[] = [];
async function savePath() {
  const dir = await mkdtemp(join(tmpdir(), "lite-final-test-"));
  dirs.push(dir);
  return join(dir, "run.json");
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const current = createPopulation(DEFAULT_CONFIG, DEFAULT_REWARDS, { seed: 4, layout: ARMATA_LAYOUT });
const save: LiteSave = LiteSaveSchema.parse({
  version: LITE_SAVE_VERSION, config: DEFAULT_CONFIG, rewards: DEFAULT_REWARDS, generation: 6, slots: saveSlots(current.slots), history: [],
});

describe("headless finalists", () => {
  it("keeps fewer than five when that's all it has, then replaces its lowest scores with later ties first", () => {
    const first = keepFinalist([], candidate(1, 9), 5);
    expect(first.map((each) => each.generation)).toEqual([1]);
    const finalists = [13, 12, 12, 8, 8, 12, 4].reduce((kept, wins, index) => keepFinalist(kept, candidate(index + 2, wins), 5), first);
    expect(finalists.map((each) => each.generation)).toEqual([2, 7, 4, 3, 1]);
  });

  it("resumes from the sidecar and starts over on a different evaluation", async () => {
    const out = await savePath();
    const finalists = keepFinalist([candidate(1, 9)], candidate(2, 6), 5);
    await writeRun(out, save, { config: save.config, rewards: save.rewards, finalists });
    expect(JSON.parse(await readFile(out, "utf8"))).toEqual(save);
    const resumed = (await readFinalists(out))!.finalists;
    expect(resumed).toEqual(finalists);
    expect(keepFinalist(resumed, candidate(7, 8), 5).map((each) => each.generation)).toEqual([1, 7, 2]);
    const changed = candidate(7, 1, "new maps");
    expect(keepFinalist(resumed, changed, 5)).toEqual([changed]);
  });

  it("writes the same save payload and no sidecar in ordinary mode", async () => {
    const out = await savePath();
    await writeRun(out, save);
    expect(await readFile(out, "utf8")).toBe(JSON.stringify(save));
    expect(await readFinalists(out)).toBeUndefined();
  });
});

describe("the headless final", () => {
  it("plans every army on every map for every opponent and entrant", () => {
    const seeds = [3001, 3002];
    const opponents = ["script:sentinel", "ai"];
    const jobs = finalMatches(seeds, opponents, 6);
    expect(jobs).toHaveLength(2 * 3 * 2 * 6);
    for (const seed of seeds) for (const opponent of opponents) for (let entrant = 0; entrant < 6; entrant++) {
      expect(jobs.filter((job) => job.seed === seed && job.opponent === opponent && job.entrant === entrant).map((job) => job.army)).toEqual(ARMIES);
    }
    expect(finalMatches(FINAL_SEEDS, ["script:sentinel", "script:battery", "script:phalanx"], 5)).toHaveLength(1800);
  });

  it("keeps its seeds distinct and outside training, evaluation and historical panels", () => {
    const config = { maps: LITE_MAX_MAPS, sameMap: false, mapSeed: 1 };
    expect(() => checkFinalSeeds(FINAL_SEEDS, config)).not.toThrow();
    const reserved = [...EVAL_SEEDS, 104, 1, LITE_MAX_MAPS, 301, 364, 401, 464, 701, 764, 801, 928, 1601, 1616, 2001, 2142, 2201, 2599];
    for (const seed of reserved) expect(() => checkFinalSeeds([3000, seed], config)).toThrow(/overlaps/);
    expect(() => checkFinalSeeds([3000, 3000], config)).toThrow(/distinct/);
    expect(() => checkFinalSeeds([3000, 3001], { ...config, sameMap: true, mapSeed: 3001 })).toThrow(/overlaps/);
  });

  it("ranks only finalists, reports paired uncertainty and flags a reference or runner-up army gap", () => {
    const seeds = [3001, 3002, 3003, 3004];
    const results = finalMatches(seeds, ["script:battery", "script:phalanx"], 3).map((job) => ({
      ...job,
      won: job.entrant === 2 || (job.entrant === 1 ? job.army !== "eastern" || job.seed === 3002 : job.army === "eastern" || job.seed === 3001),
    }));
    const final = reportFinal(results, ["generation 1", "generation 2"], "reference");
    expect(final.winner).toBe(1);
    expect(final.lines.join("\n")).toContain("eastern  25.0%  script:battery 1/4  script:phalanx 1/4");
    expect(final.lines).toEqual(expect.arrayContaining([
      expect.stringMatching(/vs generation 1.*paired map bootstrap.*includes zero/),
      expect.stringMatching(/vs reference.*paired map bootstrap/),
      expect.stringMatching(/WARNING.*trailed reference as eastern by \+75.0 pp/),
    ]));
    const without = reportFinal(results.filter((job) => job.entrant < 2), ["generation 1", "generation 2"]);
    expect(without.lines).toContainEqual(expect.stringMatching(/WARNING.*trailed generation 1 as eastern/));
  });

  it("breaks final ties by the run ranking and keeps the map pairing even when battle order changes", () => {
    const results = finalMatches([3001, 3002], ["ai"], 2).map((job) => ({ ...job, won: job.seed === 3001 }));
    const final = reportFinal(results.reverse(), ["run first", "run second"]);
    expect(final.winner).toBe(0);
    expect(final.lines).toContain("Winner run first (tied on the final, ahead in the run ranking)");
    expect(final.lines).toContainEqual(expect.stringMatching(/\[0.0 pp, 0.0 pp\].*includes zero/));
  });

  it("leaves an existing winner intact when publishing the replacement is interrupted", async () => {
    const out = await savePath();
    await writeWinner(out, save);
    const replacement = { ...save, generation: 7 };
    vi.mocked(rename).mockRejectedValueOnce(new Error("interrupted before publish"));
    await expect(writeWinner(out, replacement)).rejects.toThrow("interrupted before publish");
    expect(JSON.parse(await readFile(out, "utf8"))).toEqual(save);
    await writeWinner(out, replacement);
    expect(LiteSaveSchema.parse(JSON.parse(await readFile(out, "utf8")))).toEqual(replacement);
  });
});
