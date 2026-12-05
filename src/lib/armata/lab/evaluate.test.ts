import { describe, expect, it } from "vitest";
import { inLanes, type ResizableLanes } from "@/lib/armata/lab/evaluate";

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
