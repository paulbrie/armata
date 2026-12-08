import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { $lite, initialLiteState } from "@/store/subjects";
import {
  advanceLiteWatch,
  closeLite,
  exportLite,
  importLite,
  LITE_STORAGE_KEY,
  liteWatchWorld,
  openLite,
  pauseLiteTraining,
  resetLiteTraining,
  liteNetwork,
  selectLiteUnit,
  setLiteDeps,
  setLiteRunFor,
  startLiteTraining,
  updateLiteConfig,
  updateLiteRewards,
  type LiteWorker,
} from "@/store/actions/lite";
import { INPUTS, OUTPUTS, paramCount } from "@/lib/lite/brain";
import type { FromTrainer, ToTrainer } from "@/lib/lite/protocol";
import type { GenerationStats } from "@/lib/lite/trainer";
import { LiteSaveSchema } from "@/schemas/entities/lite";

class FakeWorker implements LiteWorker {
  sent: ToTrainer[] = [];
  terminated = false;
  onmessage: ((event: MessageEvent<FromTrainer>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage(message: ToTrainer) {
    // what a real worker does to it (and refuses for a proxy)
    this.sent.push(structuredClone(message));
  }
  terminate() {
    this.terminated = true;
  }
  answer(message: FromTrainer) {
    this.onmessage?.({ data: message } as MessageEvent<FromTrainer>);
  }
  last<T extends ToTrainer["type"]>(type: T) {
    return this.sent.filter((message): message is Extract<ToTrainer, { type: T }> => message.type === type).at(-1);
  }
}

const stats = (generation: number): GenerationStats => ({
  generation,
  meanReward: 1,
  evalReward: 2,
  scoreBlue: 3,
  scoreRed: 4,
  zonesBlue: 1,
  zonesRed: 1,
  aliveBlue: 5,
  aliveRed: 6,
  wins: 1,
  maps: 3,
  slots: [],
  ms: 100,
});

let worker: FakeWorker;
let stored: Map<string, string>;
let downloads: { name: string; text: string }[];

beforeEach(() => {
  $lite.next(initialLiteState());
  worker = new FakeWorker();
  stored = new Map();
  downloads = [];
  let seed = 1;
  setLiteDeps({
    spawn: () => worker,
    storage: () => ({ getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => void stored.set(key, value) }),
    seed: () => seed++,
    download: (name, text) => void downloads.push({ name, text }),
  });
});

afterEach(() => {
  closeLite();
  setLiteDeps(null);
});

describe("lite actions", () => {
  it("opens with fresh networks, the trainer paused, and a battle to watch", () => {
    openLite();
    const init = worker.last("init")!;
    expect(init.slots).toHaveLength(9);
    expect(init.slots![0]!.params).toHaveLength(paramCount(16));
    expect(worker.last("run")).toBeUndefined();
    expect($lite.getValue().training).toBe("idle");
    expect(liteWatchWorld()?.units).toHaveLength(18);
  });

  it("trains, takes each generation's networks, and keeps them in this browser every ten", () => {
    openLite();
    startLiteTraining();
    expect(worker.last("run")).toBeDefined();
    expect($lite.getValue().training).toBe("running");
    const slots = worker.last("init")!.slots!.map((slot) => ({ ...slot, params: slot.params.map(() => 0.5) }));
    for (let generation = 1; generation <= 10; generation += 1) worker.answer({ type: "generation", stats: stats(generation), slots });
    expect($lite.getValue().generation).toBe(10);
    expect($lite.getValue().history).toHaveLength(10);
    const saved = LiteSaveSchema.parse(JSON.parse(stored.get(LITE_STORAGE_KEY)!));
    expect(saved.generation).toBe(10);
    expect(saved.slots[0]!.params[0]).toBe(0.5);
    pauseLiteTraining();
    expect(worker.last("pause")).toBeDefined();
    expect($lite.getValue().training).toBe("paused");
  });

  it("picks up where this browser left off", () => {
    openLite();
    const slots = worker.last("init")!.slots!.map((slot) => ({ ...slot, params: slot.params.map(() => 0.25) }));
    worker.answer({ type: "generation", stats: stats(7), slots });
    closeLite();
    expect(worker.terminated).toBe(true);
    $lite.next(initialLiteState());
    worker = new FakeWorker();
    openLite();
    expect($lite.getValue().generation).toBe(7);
    expect($lite.getValue().notice).toMatch(/generation 7/);
    expect(worker.last("init")!.slots![3]!.params[0]).toBe(0.25);
    expect(worker.last("init")!.generation).toBe(7);
  });

  it("tunes the trainer for settings that keep the networks, and re-shapes them for a new roster", () => {
    openLite();
    const first = worker.last("init")!.slots!;
    updateLiteConfig({ sigma: 0.05 });
    expect(worker.last("tune")!.config.sigma).toBe(0.05);
    updateLiteRewards({ capture: 50 });
    expect(worker.last("tune")!.rewards.capture).toBe(50);
    const inits = worker.sent.filter((message) => message.type === "init").length;
    updateLiteConfig({ blue: { tank: 3 } });
    const reshaped = worker.last("init")!.slots!;
    expect(worker.sent.filter((message) => message.type === "init")).toHaveLength(inits + 1);
    expect(reshaped).toHaveLength(10);
    // the two tanks kept theirs; the third is new
    expect(reshaped.filter((slot) => slot.kind === "tank").slice(0, 2)).toEqual(first.filter((slot) => slot.kind === "tank"));
    expect(liteWatchWorld()?.units.filter((unit) => unit.side === "blue")).toHaveLength(10);
  });

  it("refuses a setting out of bounds and says why", () => {
    openLite();
    updateLiteConfig({ population: 7 });
    expect($lite.getValue().config.population).toBe(24);
    expect($lite.getValue().notice).toBeTruthy();
    expect(worker.last("tune")).toBeUndefined();
  });

  it("starts afresh on reset", () => {
    openLite();
    worker.answer({ type: "generation", stats: stats(3), slots: worker.last("init")!.slots! });
    resetLiteTraining();
    expect($lite.getValue().generation).toBe(0);
    expect($lite.getValue().history).toEqual([]);
    expect(worker.last("init")!.generation).toBe(0);
  });

  it("exports a file that imports back, and refuses one that isn't", async () => {
    openLite();
    worker.answer({ type: "generation", stats: stats(4), slots: worker.last("init")!.slots! });
    exportLite();
    expect(downloads[0]!.name).toBe("armata-lite-gen4.json");
    resetLiteTraining();
    await importLite({ name: "nets.json", text: async () => downloads[0]!.text });
    expect($lite.getValue().generation).toBe(4);
    expect(worker.last("init")!.generation).toBe(4);
    await importLite({ name: "other.json", text: async () => '{"hello":1}' });
    expect($lite.getValue().notice).toMatch(/other\.json isn't a lite save/);
    expect($lite.getValue().generation).toBe(4);
  });

  it("plays the watched battle at its speed, and the next one after a pause at the end", () => {
    openLite();
    updateLiteConfig({ duration: 10 });
    const world = liteWatchWorld()!;
    advanceLiteWatch(0.25); // 4×: one second of battle
    expect(world.time).toBeCloseTo(1, 5);
    for (let frame = 0; frame < 20; frame += 1) advanceLiteWatch(0.25);
    expect(world.over).toBe(true);
    expect($lite.getValue().watch.over).toBe(true);
    for (let frame = 0; frame < 13; frame += 1) advanceLiteWatch(0.25);
    expect(liteWatchWorld()).not.toBe(world);
    expect($lite.getValue().watch.mapSeed).toBe(102);
  });

  it("trains for the number of generations asked, then pauses by itself", () => {
    openLite();
    setLiteRunFor(3);
    startLiteTraining();
    expect(worker.last("run")!.generations).toBe(3);
    expect($lite.getValue().runUntil).toBe(3);
    for (let generation = 1; generation <= 3; generation += 1) worker.answer({ type: "generation", stats: stats(generation), slots: worker.last("init")!.slots! });
    worker.answer({ type: "paused", finished: true });
    expect($lite.getValue().training).toBe("paused");
    expect($lite.getValue().runUntil).toBeNull();
    expect($lite.getValue().notice).toMatch(/generation 3/);
    expect(LiteSaveSchema.parse(JSON.parse(stored.get(LITE_STORAGE_KEY)!)).generation).toBe(3);
    // 0: until Pause
    setLiteRunFor(0);
    startLiteTraining();
    expect(worker.last("run")!.generations).toBeNull();
    setLiteRunFor(-2);
    expect($lite.getValue().runFor).toBe(0);
  });

  it("pauses the same trainer from a copy of this module reloaded in the tab (hot reload)", async () => {
    openLite();
    startLiteTraining();
    vi.resetModules();
    const reloaded = await import("@/store/actions/lite");
    reloaded.pauseLiteTraining();
    expect(worker.last("pause")).toBeDefined();
    // and it doesn't start a second trainer when the page opens again from it
    const spawned = worker.sent.length;
    reloaded.openLite();
    expect(worker.sent.length).toBe(spawned);
    reloaded.closeLite();
    expect(worker.terminated).toBe(true);
  });

  it("shows a unit's network and what it does in the battle on screen", () => {
    openLite();
    selectLiteUnit(4);
    expect($lite.getValue().selected).toBe(4);
    selectLiteUnit(99);
    expect($lite.getValue().selected).toBe(4);
    const view = liteNetwork(4)!;
    expect(view.kind).toBe("tank");
    expect(view.params).toHaveLength(paramCount(16));
    expect(view.activity!.input).toHaveLength(INPUTS);
    expect(view.activity!.output).toHaveLength(OUTPUTS);
    for (const value of view.activity!.output) expect(Math.abs(value)).toBeLessThanOrEqual(1);
    // a smaller roster: the unit shown is gone, the first one is shown
    updateLiteConfig({ blue: { tank: 0, helicopter: 0, transport: 0, artillery: 0 } });
    expect($lite.getValue().selected).toBe(0);
  });
});
