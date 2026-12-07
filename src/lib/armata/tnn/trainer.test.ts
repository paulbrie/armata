import { describe, expect, it, vi } from "vitest";
import pino from "pino";
import { runTraining, type TrainingStore } from "@/lib/armata/tnn/trainer";
import { fitnessOf, inParallel, simEvaluator } from "@/lib/armata/tnn/evaluate";
import type { EsState, Evaluate, GenerationLine } from "@/lib/armata/tnn/es";
import { TrainingConfigSchema, type TrainingProgress, type TrainingStatus } from "@/schemas/entities/tnn";
import { sampleContext } from "@/lib/armata/fixtures";
import type { SimBackend } from "@/lib/armata/sim/types";
import { rawSampleViews } from "@/lib/armata/fixtures";
import { shapeOf, TnnCommander } from "@/lib/armata/tnn/commander";
import { INPUT_VERSION } from "@/lib/armata/tnn/features";
import { weightCount } from "@/lib/armata/tnn/net";

const N = weightCount(shapeOf(2));
import type { EpisodeResult } from "@/lib/armata/sim/episode";

const log = pino({ level: "silent" });
const config = TrainingConfigSchema.parse({ hidden: 2, pop: 4, generations: 3, examMaps: ["9"], mapPool: ["1"] });

function memoryStore(statusOf: () => TrainingStatus | null = () => "running") {
  const saved: { start: EsState | null; lines: GenerationLine[]; progress: (TrainingProgress | null)[]; end: string[] } = {
    start: null,
    lines: [],
    progress: [],
    end: [],
  };
  const store: TrainingStore = {
    saveStart: async (state) => void (saved.start = structuredClone(state)),
    saveGeneration: async (_state, line) => void saved.lines.push(line),
    progress: async (progress) => void saved.progress.push(progress),
    status: async () => statusOf(),
    end: async (status, error) => void saved.end.push(error ? `${status}: ${error}` : status),
  };
  return { store, saved };
}

const fair: Evaluate = async (games) => games.map((game) => ({ fitness: -Math.abs(game.weights[0]!), won: false, lost: false, lead: 0 }));

describe("runTraining", () => {
  it("plays its generations from random weights, saving each, and finishes", async () => {
    const { store, saved } = memoryStore();
    const end = await runTraining({
      job: { config, state: null, from: null },
      store,
      evaluator: (_signal, onGame) => async (games) => {
        for (const game of games) onGame({ seed: game.seed, us: 1, them: 2, result: null, seconds: 1 });
        return fair(games);
      },
      log,
      signal: new AbortController().signal,
    });
    expect(end).toBe("finished");
    expect(saved.start!.gen).toBe(0);
    expect(saved.lines.map((line) => line.gen)).toEqual([1, 2, 3]);
    expect(saved.end).toEqual(["finished"]);
    // per generation: 4 variations × 1 map + 1 exam game
    expect(saved.progress.find((progress) => progress?.played === 5)).toMatchObject({ games: 5 });
  });

  it("starts from a network of an older version (fewer outputs) widened with zeros", async () => {
    const { store, saved } = memoryStore();
    const older = new Array(weightCount(shapeOf(2, 2))).fill(0.3);
    expect(older.length).toBeLessThan(N);
    const end = await runTraining({ job: { config: { ...config, generations: 1 }, state: null, from: older }, store, evaluator: () => fair, log, signal: new AbortController().signal });
    expect(end).toBe("finished");
    expect(saved.start!.w).toHaveLength(N);
    expect(saved.start!.w.filter((weight) => weight === 0.3)).toHaveLength(older.length);
  });

  it("from a network, first sits its exam as generation 0's best: what it gives back is never worse (#416)", async () => {
    const { store, saved } = memoryStore();
    // the start (all 0.3) wins its exam; every nudge loses
    const start = new Array(N).fill(0.3);
    const evaluate: Evaluate = async (games) =>
      games.map((game) => {
        const same = game.weights.every((weight) => weight === 0.3);
        return { fitness: same ? 1 : -1, won: same, lost: !same, lead: 0 };
      });
    const end = await runTraining({ job: { config: { ...config, generations: 2 }, state: null, from: start }, store, evaluator: () => evaluate, log, signal: new AbortController().signal });
    expect(end).toBe("finished");
    expect(saved.start!.best).toMatchObject({ gen: 0, exam: { wins: 1, losses: 0 }, w: start });
    expect(saved.lines.map((line) => line.exam.wins)).toEqual([0, 0]);
  });

  it("with a rival (#416): each map is also a duel on each side, in the generations and the exam", async () => {
    const { store } = memoryStore();
    const seen: string[][] = [];
    const end = await runTraining({
      job: { config: { ...config, generations: 1, maps: 3, rival: "00000000-0000-4000-8000-000000000000" }, state: null, from: null },
      store,
      evaluator: () => async (games) => {
        seen.push(games.map((game) => game.seed));
        return fair(games);
      },
      log,
      signal: new AbortController().signal,
    });
    expect(end).toBe("finished");
    // the generation: 3 of "1", "1@blue", "1@red" for every variation; the exam: "9" in all three
    expect(new Set(seen[0])).toEqual(new Set(["1", "1@blue", "1@red"]));
    expect(seen[1]).toEqual(["9", "9@blue", "9@red"]);
  });

  it("with a rival and aiWeight 2: a generation's draws are half against the built-in AI; the exam stays one of each", async () => {
    const { store } = memoryStore();
    const seen: string[][] = [];
    await runTraining({
      job: { config: { ...config, generations: 1, maps: 4, aiWeight: 2, rival: "00000000-0000-4000-8000-000000000000" }, state: null, from: null },
      store,
      evaluator: () => async (games) => {
        seen.push(games.map((game) => game.seed));
        return fair(games);
      },
      log,
      signal: new AbortController().signal,
    });
    // 4 draws of "1", "1", "1@blue", "1@red": each once, "1" twice
    const variation = seen[0]!.slice(0, 4);
    expect(variation.filter((seed) => seed === "1")).toHaveLength(2);
    expect(seen[1]).toEqual(["9", "9@blue", "9@red"]);
  });

  it("carries on from a saved state, and stops when asked (keeping the last whole generation)", async () => {
    const { store, saved } = memoryStore(() => "stopping");
    const start: EsState = { w: new Array(N).fill(0), m: new Array(N).fill(0), v: new Array(N).fill(0), k: 1, gen: 1, rnd: 5, best: null, since: 0 };
    const end = await runTraining({
      job: { config, state: start, from: null },
      store,
      evaluator: (signal) => () =>
        new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))),
      log,
      signal: new AbortController().signal,
      statusPollMs: 5,
    });
    expect(end).toBe("stopped");
    expect(saved.start).toBeNull();
    expect(saved.lines).toEqual([]);
    expect(saved.end).toEqual(["stopped"]);
  });

  it("is interrupted by the trainer's shutdown (nothing ended), and fails on an error", async () => {
    const shutdown = new AbortController();
    const first = memoryStore();
    const interrupted = runTraining({
      job: { config, state: null, from: null },
      store: first.store,
      evaluator: (signal) => () => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("cut")))),
      log,
      signal: shutdown.signal,
    });
    setTimeout(() => shutdown.abort(), 5);
    await expect(interrupted).resolves.toBe("interrupted");
    expect(first.saved.end).toEqual([]);

    const second = memoryStore();
    const failed = await runTraining({
      job: { config, state: null, from: null },
      store: second.store,
      evaluator: () => async () => {
        throw new Error("armata tick failed: another build");
      },
      log,
      signal: new AbortController().signal,
    });
    expect(failed).toBe("failed");
    expect(second.saved.end).toEqual(["failed: armata tick failed: another build"]);
  });
});

describe("the games", () => {
  const result = (overrides: Partial<EpisodeResult>): EpisodeResult => ({
    ticks: 9000,
    timeS: 300,
    finished: false,
    result: null,
    scores: { us: 50, them: 20 },
    held: { us: 2, them: 1 },
    own: 5,
    enemies: 2,
    decisions: 15,
    refused: 0,
    ms: 1000,
    ...overrides,
  });

  it("count the lead, the objectives held and the result", () => {
    expect(fitnessOf(result({}))).toEqual({ fitness: 0.8, won: false, lost: false, lead: 30, battleS: 300 });
    expect(fitnessOf(result({ result: "won" }))).toMatchObject({ fitness: 3.8, won: true });
    expect(fitnessOf(result({ result: "lost", scores: { us: 0, them: 100 }, held: { us: 0, them: 3 } }))).toMatchObject({ fitness: -5.5, lost: true });
  });

  it("run at most n at once, in order", async () => {
    let open = 0;
    let most = 0;
    const out = await inParallel([5, 1, 3, 2, 4], 2, async (value) => {
      open += 1;
      most = Math.max(most, open);
      await new Promise((resolve) => setTimeout(resolve, value));
      open -= 1;
      return value * 10;
    });
    expect(out).toEqual([50, 10, 30, 20, 40]);
    expect(most).toBe(2);
  });

  it("are played by a tiny net per variation, each on its own slot, against red at the training's level", async () => {
    const context = { ...sampleContext(), tickHz: 30 };
    const slots: number[] = [];
    const prepared: unknown[] = [];
    const backend: SimBackend = {
      prepare: async (settings) => {
        prepared.push(settings);
        return { key: "m", context, player: "blue-1", side: "blue" };
      },
      open: async (_map, slot) => {
        slots.push(slot);
        const observation = structuredClone(rawSampleViews[1]) as { skirmish: { result?: string } };
        observation.skirmish.result = "red";
        const view = { tick: 0, digest: "d", finished: true, acks: [], observation };
        return { look: async () => view, step: async () => view };
      },
    };
    const evaluate = simEvaluator({ backend, hidden: 2, parallel: 2, decideEveryS: 10, maxS: 60, difficulty: "medium" });
    const scores = await evaluate([
      { weights: new Array(N).fill(0), seed: "1" },
      { weights: new Array(N).fill(0), seed: "2" },
      { weights: new Array(N).fill(0), seed: "3" },
    ]);
    expect(scores.every((score) => score.lost)).toBe(true);
    expect(new Set(slots)).toEqual(new Set([0, 1]));
    expect(prepared).toContainEqual({ map: { seed: "2" }, difficulty: "medium" });
  });

  it("play the network as the training's version when it has one (#416)", async () => {
    const versions: number[] = [];
    const spy = vi.spyOn(TnnCommander.prototype, "decide").mockImplementation(async function (this: TnnCommander) {
      versions.push((this as unknown as { network: { inputVersion: number } }).network.inputVersion);
      return { plan: "", rationale: "", reply: "", orders: [] };
    });
    const context = { ...sampleContext(), tickHz: 30 };
    const backend: SimBackend = {
      prepare: async () => ({ key: "m", context, player: "blue-1", side: "blue" }),
      open: async () => {
        // the clock runs on with each step (the episode ends at maxS)
        let tick = 0;
        const view = () => {
          const observation = structuredClone(rawSampleViews[1]) as { tick: number; skirmish: { phase: string } };
          observation.tick = tick;
          observation.skirmish.phase = "active";
          return { tick, digest: "d", finished: false, acks: [], observation };
        };
        return { look: async () => view(), step: async (_orders, ticks) => ((tick += ticks), view()) };
      },
    };
    const game = { weights: new Array(N).fill(0), seed: "1" };
    await simEvaluator({ backend, hidden: 2, parallel: 1, decideEveryS: 10, maxS: 20, version: 3 })([game]);
    await simEvaluator({ backend, hidden: 2, parallel: 1, decideEveryS: 10, maxS: 20 })([game]);
    spy.mockRestore();
    expect(new Set(versions.slice(0, 2))).toEqual(new Set([3]));
    expect(versions.at(-1)).toBe(INPUT_VERSION);
  });
});
