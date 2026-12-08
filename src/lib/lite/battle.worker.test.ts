import { afterEach, describe, expect, it, vi } from "vitest";
import type { FromBattleWorker, ToBattleWorker } from "./protocol";
import { DEFAULT_REWARDS } from "./sim";
import { createPopulation, DEFAULT_CONFIG, playJob, planGeneration } from "./trainer";

const config = { ...DEFAULT_CONFIG, population: 4, duration: 10, blue: { infantry: 1, tank: 1, helicopter: 0, transport: 0, artillery: 0 } };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("lite battle worker", () => {
  it("plays the battles it's handed, as they'd play here", async () => {
    const posted: FromBattleWorker[] = [];
    const scope: { onmessage: ((event: { data: ToBattleWorker }) => void) | null; postMessage: (message: FromBattleWorker) => void } = {
      onmessage: null,
      postMessage: (message) => void posted.push(message),
    };
    vi.stubGlobal("self", scope);
    vi.resetModules();
    await import("./battle.worker");
    const { jobs } = planGeneration(createPopulation(config, DEFAULT_REWARDS, { seed: 3 }));
    scope.onmessage!({ data: { type: "play", id: 7, config, rewards: DEFAULT_REWARDS, jobs: jobs.slice(0, 3) } });
    expect(posted).toEqual([{ type: "played", id: 7, results: jobs.slice(0, 3).map((job) => playJob(config, DEFAULT_REWARDS, job)) }]);
  });
});
