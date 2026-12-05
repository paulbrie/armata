import { describe, expect, it } from "vitest";
import { LabPool, WorkerFailedError, type WorkerLike } from "@/lib/armata/lab/pool";
import type { EpisodeResult } from "@/lib/armata/sim/episode";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import type { FromWorker, GameJob, ToWorker } from "@/lib/armata/lab/protocol";

const engine = { glue: "https://game.test/assets/module-a.js", wasm: "https://game.test/assets/game_wasm_bg-a.wasm" };
const map = { key: "seed-1-small-mixed", side: "blue", player: "blue-1", scenario: "{}", replay: "{}", tick: 0, briefing: {} } satisfies WasmMapSource;
const job: GameJob = { seed: "1", weights: [0.1], hidden: 0, decideEveryS: 20, maxS: 120 };
const result = (ticks: number) => ({ ticks }) as EpisodeResult;

/** A fake worker: answers init with ready (or `initError`), and each game with a result after `respond()`. */
class FakeWorker implements WorkerLike {
  static all: FakeWorker[] = [];
  received: ToWorker[] = [];
  terminated = false;
  onmessage: ((event: MessageEvent<FromWorker>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  constructor(private readonly initError: string | null = null) {
    FakeWorker.all.push(this);
  }
  postMessage(message: ToWorker): void {
    this.received.push(message);
    queueMicrotask(() => {
      if (message.type === "init") this.send(this.initError ? { type: "error", id: null, message: this.initError } : { type: "ready", ms: 5 });
    });
  }
  respond(ticks: number): void {
    const game = this.received.findLast((message) => message.type === "game");
    if (game?.type === "game") this.send({ type: "result", id: game.id, result: result(ticks) });
  }
  fail(message: string): void {
    const game = this.received.findLast((item) => item.type === "game");
    if (game?.type === "game") this.send({ type: "error", id: game.id, message });
  }
  send(message: FromWorker): void {
    this.onmessage?.({ data: message } as MessageEvent<FromWorker>);
  }
  terminate(): void {
    this.terminated = true;
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("LabPool (the page's game workers)", () => {
  it("starts a worker per lane on first use, sends each map once per worker, and answers each game's result", async () => {
    FakeWorker.all = [];
    const ready: number[] = [];
    const pool = new LabPool({ size: 2, spawn: () => new FakeWorker(), engine, onReady: (ms) => ready.push(ms) });
    const first = pool.play(0, job, "k1", map);
    await tick();
    FakeWorker.all[0]!.respond(100);
    await expect(first).resolves.toEqual({ ticks: 100 });

    const second = pool.play(0, job, "k1", map);
    const other = pool.play(1, job, "k1", map);
    await tick();
    FakeWorker.all[0]!.respond(200);
    FakeWorker.all[1]!.respond(300);
    await expect(second).resolves.toEqual({ ticks: 200 });
    await expect(other).resolves.toEqual({ ticks: 300 });

    expect(FakeWorker.all).toHaveLength(2);
    expect(ready).toEqual([5, 5]);
    const games = FakeWorker.all[0]!.received.filter((message) => message.type === "game");
    expect(FakeWorker.all[0]!.received[0]).toEqual({ type: "init", engine });
    expect(games.map((message) => message.type === "game" && message.map !== null)).toEqual([true, false]);
    pool.close();
    expect(FakeWorker.all.every((worker) => worker.terminated)).toBe(true);
  });

  it("cuts a game by terminating its worker; the lane's next game gets a fresh one (and the map again)", async () => {
    FakeWorker.all = [];
    const pool = new LabPool({ size: 1, spawn: () => new FakeWorker(), engine });
    const controller = new AbortController();
    const cut = pool.play(0, job, "k1", map, controller.signal);
    await tick();
    controller.abort();
    await expect(cut).rejects.toThrow();
    expect(FakeWorker.all[0]!.terminated).toBe(true);

    const next = pool.play(0, job, "k1", map);
    await tick();
    FakeWorker.all[1]!.respond(7);
    await expect(next).resolves.toEqual({ ticks: 7 });
    const game = FakeWorker.all[1]!.received.find((message) => message.type === "game");
    expect(game?.type === "game" && game.map).toEqual(map);
  });

  it("fails a game with the worker's reason, and the lane with a worker that couldn't start", async () => {
    FakeWorker.all = [];
    const pool = new LabPool({ size: 1, spawn: () => new FakeWorker(), engine });
    const failing = pool.play(0, job, "k1", map);
    await tick();
    FakeWorker.all[0]!.fail("the engine refused the map");
    await expect(failing).rejects.toThrow("the engine refused the map");

    const broken = new LabPool({ size: 1, spawn: () => new FakeWorker("built without Armata's decoder"), engine });
    await expect(broken.play(0, job, "k1", map)).rejects.toBeInstanceOf(WorkerFailedError);
    expect(FakeWorker.all.at(-1)!.terminated).toBe(true);
  });

  it("resizes while it plays: new lanes start at once; lanes beyond a smaller size finish their game, then close", async () => {
    FakeWorker.all = [];
    const pool = new LabPool({ size: 2, spawn: () => new FakeWorker(), engine });
    const sizes: number[] = [];
    const off = pool.onResize(() => sizes.push(pool.size));
    const zero = pool.play(0, job, "k1", map);
    const one = pool.play(1, job, "k1", map);
    await tick();

    pool.resize(1);
    expect(pool.size).toBe(1);
    expect(FakeWorker.all[1]!.terminated).toBe(false);
    FakeWorker.all[1]!.respond(7);
    await expect(one).resolves.toEqual({ ticks: 7 });
    expect(FakeWorker.all[1]!.terminated).toBe(true);
    expect(FakeWorker.all[0]!.terminated).toBe(false);

    pool.resize(99);
    expect(pool.size).toBe(16);
    pool.resize(0);
    expect(pool.size).toBe(1);
    off();
    pool.resize(3);
    expect(sizes).toEqual([1, 16, 1]);

    FakeWorker.all[0]!.respond(1);
    await expect(zero).resolves.toEqual({ ticks: 1 });
    pool.close();
  });
});
