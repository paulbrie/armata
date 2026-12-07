import { describe, expect, it } from "vitest";
import { browserEvaluator, inLanes, type ResizableLanes } from "@/lib/armata/lab/evaluate";
import type { LabPool } from "@/lib/armata/lab/pool";
import type { GameJob } from "@/lib/armata/lab/protocol";
import type { EpisodeResult } from "@/lib/armata/sim/episode";

/** Lanes whose size the test sets. */
function lanes(size: number) {
  const listeners = new Set<() => void>();
  let now = size;
  const lanes: ResizableLanes & { resize(next: number): void } = {
    get size() {
      return now;
    },
    onResize(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    resize(next) {
      now = next;
      for (const listener of listeners) listener();
    },
  };
  return { lanes, listeners };
}

/** Jobs that end when the test says so; who runs where. */
function jobs(count: number) {
  const started: { job: number; slot: number; done: (value: number) => void }[] = [];
  const run = (job: number, slot: number) => new Promise<number>((resolve) => started.push({ job, slot, done: resolve }));
  return { list: Array.from({ length: count }, (_, index) => index), started, run };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("inLanes (the lab's games, as many at once as the pool's size now)", () => {
  it("runs a job a lane, in the jobs' order, and follows the size as it changes", async () => {
    const { lanes: pool, listeners } = lanes(2);
    const work = jobs(6);
    const all = inLanes(work.list, pool, work.run);
    await tick();
    expect(work.started.map(({ job, slot }) => [job, slot])).toEqual([
      [0, 0],
      [1, 1],
    ]);

    pool.resize(4);
    await tick();
    expect(work.started.map(({ job, slot }) => [job, slot]).slice(2)).toEqual([
      [2, 2],
      [3, 3],
    ]);

    // smaller: lanes 1 … 3 finish their jobs and take no more
    pool.resize(1);
    for (const item of work.started.slice(1)) item.done(item.job * 10);
    await tick();
    expect(work.started).toHaveLength(4);
    work.started[0]!.done(0);
    await tick();
    expect(work.started.slice(4).map(({ job, slot }) => [job, slot])).toEqual([[4, 0]]);
    work.started[4]!.done(40);
    await tick();
    work.started[5]!.done(50);
    await expect(all).resolves.toEqual([0, 10, 20, 30, 40, 50]);
    expect(listeners.size).toBe(0);
  });

  it("answers no jobs at once, and rejects with the first failure", async () => {
    const { lanes: pool, listeners } = lanes(3);
    await expect(inLanes([], pool, async () => 1)).resolves.toEqual([]);
    await expect(
      inLanes([1, 2, 3], pool, async (job) => {
        if (job === 2) throw new Error("worker gone");
        return job;
      }),
    ).rejects.toThrow("worker gone");
    expect(listeners.size).toBe(0);
  });
});

describe("browserEvaluator's duels (#416)", () => {
  const result: EpisodeResult = {
    ticks: 1,
    timeS: 1,
    finished: true,
    result: "won",
    scores: { us: 10, them: 0 },
    held: { us: 3, them: 0 },
    own: 1,
    enemies: 0,
    decisions: 1,
    refused: 0,
    ms: 1,
  };
  function setup(options: { mixed?: boolean; side?: string }) {
    const jobs: GameJob[] = [];
    const maps: [string, boolean][] = [];
    const pool = { size: 2, onResize: () => () => {}, play: async (_slot: number, job: GameJob) => (jobs.push(job), result) } as unknown as LabPool;
    const evaluate = browserEvaluator({
      pool,
      map: async (seed, _difficulty, duel) => {
        maps.push([seed, Boolean(duel)]);
        return { key: seed, side: "blue", player: "blue-1", scenario: "", replay: "", tick: 0, briefing: {} };
      },
      hidden: 2,
      decideEveryS: 20,
      maxS: 600,
      difficulty: "hard",
      rival: { weights: [1], hidden: 0 },
      ...options,
    });
    return { evaluate, jobs, maps };
  }

  it("a training's: “101@red” is a duel on 101 as red; a plain map is against the built-in AI", async () => {
    const { evaluate, jobs, maps } = setup({ mixed: true });
    await evaluate([
      { weights: [0], seed: "101" },
      { weights: [0], seed: "101@red" },
    ]);
    expect(maps).toEqual([
      ["101", false],
      ["101", true],
    ]);
    expect(jobs[0]).toMatchObject({ seed: "101" });
    expect(jobs[0]!.rival).toBeUndefined();
    expect(jobs[1]).toMatchObject({ seed: "101", side: "red", rival: { weights: [1] } });
  });

  it("a test's: every game is a duel, on its side", async () => {
    const { evaluate, jobs } = setup({ side: "red" });
    await evaluate([{ weights: [0], seed: "7" }]);
    expect(jobs[0]).toMatchObject({ seed: "7", side: "red", rival: { hidden: 0 } });
  });
});
