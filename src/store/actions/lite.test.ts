import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { $lite, initialLiteState } from "@/store/subjects";
import {
  advanceLiteWatch,
  closeLite,
  exportLite,
  importLite,
  LITE_CORES_KEY,
  LITE_STORAGE_KEY,
  liteCommand,
  liteNetwork,
  liteWatchWorld,
  openLite,
  pauseLiteTraining,
  resetLiteTraining,
  selectLiteUnit,
  setLiteCores,
  setLiteDeps,
  setLiteRunFor,
  startLiteTraining,
  updateLiteConfig,
  updateLiteRewards,
  type LiteWorker,
} from "@/store/actions/lite";
import { INPUTS, OUTPUTS, paramCount } from "@/lib/lite/brain";
import type { FromBattleWorker, ToBattleWorker } from "@/lib/lite/protocol";
import { playJob } from "@/lib/lite/trainer";
import { LiteSaveSchema, type LiteSave } from "@/schemas/entities/lite";

/** A battle worker played here: it answers each batch a moment later, with the real battles' results. */
class FakeWorker implements LiteWorker {
  sent: ToBattleWorker[] = [];
  terminated = false;
  fail: string | null = null;
  onmessage: ((event: MessageEvent<FromBattleWorker>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage(message: ToBattleWorker) {
    // what a real worker gets (and refuses for a proxy)
    const copy = structuredClone(message);
    this.sent.push(copy);
    setTimeout(() => {
      if (this.terminated) return;
      const answer: FromBattleWorker = this.fail
        ? { type: "error", id: copy.id, message: this.fail }
        : { type: "played", id: copy.id, results: copy.jobs.map((job) => playJob(copy.config, copy.rewards, job)) };
      this.onmessage?.({ data: answer } as MessageEvent<FromBattleWorker>);
    }, 0);
  }
  terminate() {
    this.terminated = true;
  }
}

let workers: FakeWorker[];
let stored: Map<string, string>;
let downloads: { name: string; text: string }[];

/** A small, quick training: 9 against 9 for 10 s, 4 battles a generation. */
const quick = () => updateLiteConfig({ population: 4, duration: 10 });
const saved = (): LiteSave => LiteSaveSchema.parse(JSON.parse(stored.get(LITE_STORAGE_KEY)!));
const until = (done: () => boolean) => vi.waitFor(() => expect(done()).toBe(true), { timeout: 20_000, interval: 5 });

beforeEach(() => {
  $lite.next(initialLiteState());
  workers = [];
  stored = new Map();
  downloads = [];
  let seed = 1;
  setLiteDeps({
    spawn: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
    storage: () => ({ getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => void stored.set(key, value) }),
    seed: () => seed++,
    download: (name, text) => void downloads.push({ name, text }),
    hardware: () => 8,
  });
});

afterEach(() => {
  closeLite();
  setLiteDeps(null);
});

describe("lite actions", () => {
  it("opens with fresh networks, all cores but one, no worker yet, and a battle to watch", () => {
    openLite();
    expect($lite.getValue().training).toBe("idle");
    expect($lite.getValue().cores).toBe(7);
    expect($lite.getValue().coresMax).toBe(8);
    expect(workers).toHaveLength(0);
    expect(liteWatchWorld()?.units).toHaveLength(18);
    exportLite();
    const file = LiteSaveSchema.parse(JSON.parse(downloads[0]!.text));
    expect(file.slots).toHaveLength(9);
    expect(file.slots[0]!.params).toHaveLength(paramCount(16));
  });

  it("trains the generations asked for, sharing the battles between its cores, then pauses by itself", async () => {
    openLite();
    quick();
    setLiteCores(3);
    setLiteRunFor(2);
    startLiteTraining();
    expect($lite.getValue().training).toBe("running");
    expect($lite.getValue().runUntil).toBe(2);
    await until(() => $lite.getValue().training === "paused");
    expect($lite.getValue().generation).toBe(2);
    expect($lite.getValue().history.map((line) => line.generation)).toEqual([1, 2]);
    expect($lite.getValue().notice).toMatch(/generation 2/);
    expect(saved().generation).toBe(2);
    // three workers, each played some of the 2 × (4 battles + 3 evaluation ones)
    expect(workers).toHaveLength(3);
    expect(workers.every((worker) => worker.sent.length > 0)).toBe(true);
    expect(workers.reduce((sum, worker) => sum + worker.sent.length, 0)).toBe(14);
    expect(stored.get(LITE_CORES_KEY)).toBe("3");
  });

  it("learns the same on one core as on four", async () => {
    const run = async (cores: number) => {
      $lite.next(initialLiteState());
      stored.clear();
      let seed = 1;
      setLiteDeps({
        spawn: () => new FakeWorker(),
        storage: () => ({ getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => void stored.set(key, value) }),
        seed: () => seed++,
        hardware: () => 8,
      });
      openLite();
      quick();
      setLiteCores(cores);
      setLiteRunFor(2);
      startLiteTraining();
      await until(() => $lite.getValue().training === "paused");
      const history = $lite.getValue().history.map(({ ms: _ms, ...line }) => line);
      closeLite();
      return history;
    };
    expect(await run(1)).toEqual(await run(4));
  });

  it("stops at Pause once the generation under way is in", async () => {
    openLite();
    quick();
    setLiteRunFor(0);
    startLiteTraining();
    await until(() => $lite.getValue().generation >= 1);
    pauseLiteTraining();
    expect($lite.getValue().training).toBe("paused");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const after = $lite.getValue().generation;
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect($lite.getValue().generation).toBe(after);
  });

  it("pauses the same training from a copy of this module reloaded in the tab (hot reload)", async () => {
    openLite();
    quick();
    setLiteRunFor(0);
    startLiteTraining();
    await until(() => $lite.getValue().generation >= 1);
    vi.resetModules();
    const reloaded = await import("@/store/actions/lite");
    const subjects = await import("@/store/subjects");
    reloaded.pauseLiteTraining();
    expect(subjects.$lite.getValue().training).toBe("paused");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const after = $lite.getValue().generation;
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect($lite.getValue().generation).toBe(after);
    // opening the page again from the reloaded copy doesn't start a second one
    reloaded.openLite();
    reloaded.closeLite();
    expect(workers.every((worker) => worker.terminated)).toBe(true);
  });

  it("stops with the reason when a battle worker fails", async () => {
    openLite();
    quick();
    setLiteCores(1);
    setLiteRunFor(0);
    startLiteTraining();
    await until(() => workers.length === 1);
    workers[0]!.fail = "out of memory";
    await until(() => $lite.getValue().error !== null);
    expect($lite.getValue().error).toMatch(/out of memory/);
    expect($lite.getValue().training).toBe("paused");
  });

  it("picks up where this browser left off", async () => {
    openLite();
    quick();
    setLiteRunFor(1);
    startLiteTraining();
    await until(() => $lite.getValue().training === "paused");
    exportLite();
    closeLite();
    $lite.next(initialLiteState());
    openLite();
    expect($lite.getValue().generation).toBe(1);
    expect($lite.getValue().notice).toMatch(/generation 1/);
    exportLite();
    expect(downloads[1]!.text).toBe(downloads[0]!.text);
  });

  it("keeps the networks for settings of the same shape, and re-shapes them for a new roster", () => {
    openLite();
    exportLite();
    const first = LiteSaveSchema.parse(JSON.parse(downloads[0]!.text)).slots;
    expect(updateLiteConfig({ sigma: 0.05 })).toBeNull();
    expect(updateLiteRewards({ capture: 50 })).toBeNull();
    expect($lite.getValue().rewards.capture).toBe(50);
    updateLiteConfig({ blue: { tank: 3 } });
    exportLite();
    const reshaped = LiteSaveSchema.parse(JSON.parse(downloads[1]!.text)).slots;
    expect(reshaped).toHaveLength(10);
    // the two tanks kept theirs; the third is new
    expect(reshaped.filter((slot) => slot.kind === "tank").slice(0, 2)).toEqual(first.filter((slot) => slot.kind === "tank"));
    expect(liteWatchWorld()?.units.filter((unit) => unit.side === "blue")).toHaveLength(10);
  });

  it("refuses a setting out of bounds and says why", () => {
    openLite();
    expect(updateLiteConfig({ population: 7 })).toMatch(/population/);
    expect($lite.getValue().config.population).toBe(24);
    expect(setLiteCores(9)).toMatch(/Between 1 and 8/);
    expect($lite.getValue().cores).toBe(7);
    setLiteRunFor(-2);
    expect($lite.getValue().runFor).toBe(100);
  });

  it("starts afresh on reset", async () => {
    openLite();
    quick();
    setLiteRunFor(1);
    startLiteTraining();
    await until(() => $lite.getValue().training === "paused");
    resetLiteTraining();
    expect($lite.getValue().generation).toBe(0);
    expect($lite.getValue().history).toEqual([]);
  });

  it("exports a file that imports back, and refuses one that isn't", async () => {
    openLite();
    quick();
    setLiteRunFor(1);
    startLiteTraining();
    await until(() => $lite.getValue().training === "paused");
    exportLite();
    expect(downloads[0]!.name).toBe("armata-lite-gen1.json");
    resetLiteTraining();
    await importLite({ name: "nets.json", text: async () => downloads[0]!.text });
    expect($lite.getValue().generation).toBe(1);
    exportLite();
    expect(LiteSaveSchema.parse(JSON.parse(downloads[1]!.text)).slots).toEqual(LiteSaveSchema.parse(JSON.parse(downloads[0]!.text)).slots);
    await importLite({ name: "other.json", text: async () => '{"hello":1}' });
    expect($lite.getValue().notice).toMatch(/other\.json isn't a lite save/);
    expect($lite.getValue().generation).toBe(1);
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

describe("lite over the bridge", () => {
  it("refuses while /lite isn't open in the tab", () => {
    expect(() => liteCommand({ do: "state" })).toThrow(/isn't open/);
  });

  it("reads, sets, trains and pauses", async () => {
    openLite();
    const state = liteCommand({ do: "state", history: 0 }) as { open: boolean; generation: number; cores: number };
    expect(state).toMatchObject({ open: true, generation: 0, cores: 7 });
    expect(() => liteCommand({ do: "set", config: { population: 3 } })).toThrow(/population/);
    liteCommand({ do: "set", config: { population: 4, duration: 10 }, rewards: { hold: 2 }, cores: 2 });
    expect($lite.getValue().config.population).toBe(4);
    expect($lite.getValue().rewards.hold).toBe(2);
    expect($lite.getValue().cores).toBe(2);
    expect(liteCommand({ do: "train", generations: 1 })).toMatchObject({ training: "running", runUntil: 1 });
    await until(() => $lite.getValue().training === "paused");
    const after = liteCommand({ do: "state", history: 1 }) as { generation: number; last: unknown[] };
    expect(after.generation).toBe(1);
    expect(after.last).toHaveLength(1);
    liteCommand({ do: "train", generations: 0 });
    expect(liteCommand({ do: "pause" })).toMatchObject({ training: "paused" });
    expect(liteCommand({ do: "reset" })).toEqual({ generation: 0 });
  });
});
