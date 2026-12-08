import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { $lite, initialLiteState } from "@/store/subjects";
import {
  advanceLiteWatch,
  closeLite,
  exportLite,
  importLite,
  LITE_CORES_KEY,
  LITE_ENGINE_KEY,
  LITE_STORAGE_KEY,
  liteCommand,
  liteNetwork,
  liteWatchWorld,
  openLite,
  pauseLiteTraining,
  resetLiteTraining,
  selectLiteUnit,
  setLiteCores,
  setLiteEngine,
  setLiteSound,
  LITE_SOUND_KEY,
  setLiteDeps,
  setLiteShowOrders,
  setLiteAgainst,
  setLiteRunFor,
  startLiteTraining,
  updateLiteConfig,
  updateLiteRewards,
  refreshLiteServerSaves,
  saveLiteToServer,
  setLiteServerSaveHome,
  loadLiteFromServer,
  deleteLiteServerSave,
  updateLiteUnits,
  resetLiteUnits,
  type BattleWorker,
  type LiteDeps,
  type LeadWorker,
} from "@/store/actions/lite";
import { INPUTS, OUTPUTS, paramCount } from "@/lib/lite/brain";
import { COMMANDER_NET } from "@/lib/lite/commander";
import { createLead } from "@/lib/lite/lead";
import type { FromLead, PortLike, ToBattleWorker, ToLead } from "@/lib/lite/protocol";
import { playJob } from "@/lib/lite/trainer";
import { LiteSaveSchema, type LiteSave } from "@/schemas/entities/lite";
import type { LiteNetworkSummary } from "@/schemas/api/lite";

/** A MessageChannel's end, here: what's posted arrives at the other end a moment later. */
class FakePort implements PortLike {
  peer: FakePort | null = null;
  closed = false;
  onmessage: ((event: MessageEvent) => void) | null = null;
  postMessage(message: unknown) {
    if (this.closed) return;
    const data = structuredClone(message);
    setTimeout(() => {
      if (this.peer && !this.peer.closed) this.peer.onmessage?.({ data } as MessageEvent);
    }, 0);
  }
  close() {
    this.closed = true;
  }
}

function channel() {
  const port1 = new FakePort();
  const port2 = new FakePort();
  port1.peer = port2;
  port2.peer = port1;
  return { port1, port2 };
}

/** A battle worker, here: plays the battles that come through its port (`fail`: answers that it failed). */
class FakeBattle implements BattleWorker {
  port: FakePort | null = null;
  played = 0;
  fail: string | null = null;
  terminated = false;
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage(message: ToBattleWorker) {
    if (message.type !== "port") return;
    const port = message.port as FakePort;
    this.port = port;
    port.onmessage = (event) => {
      const play = event.data as ToBattleWorker;
      if (play.type !== "play" || this.terminated) return;
      this.played += 1;
      port.postMessage(
        this.fail
          ? { type: "error", id: play.id, message: this.fail }
          : { type: "played", id: play.id, results: play.jobs.map((job) => playJob(play.config, play.rewards, job)) },
      );
    };
  }
  terminate() {
    this.terminated = true;
    this.port?.close();
  }
}

/** The lead worker, here: the real lead (lead.ts), its messages as a worker's (copied, a moment later). */
class FakeLead implements LeadWorker {
  terminated = false;
  onmessage: ((event: MessageEvent<FromLead>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  lead = createLead(
    (message) => {
      const data = structuredClone(message);
      setTimeout(() => {
        if (!this.terminated) this.onmessage?.({ data } as MessageEvent<FromLead>);
      }, 0);
    },
    () => 0,
    // a GPU here plays the battles on the CPU (the real one needs a browser's WebGPU)
    gpuInWorkers ? async () => ({ label: "a fake GPU", play: async (config, rewards, jobs) => ((gpuBatches += 1), jobs.map((job) => playJob(config, rewards, job))), destroy: () => {} }) : undefined,
  );
  postMessage(message: ToLead) {
    // ports travel as they are (transferred); the rest is copied, as a worker's message is (a proxy would throw)
    const data = message.type === "helpers" ? message : structuredClone(message);
    setTimeout(() => {
      if (!this.terminated) this.lead.receive(data);
    }, 0);
  }
  terminate() {
    this.terminated = true;
    this.lead.receive({ type: "helpers", ports: [] });
  }
}

let gpuInWorkers = false;
let gpuBatches = 0;
let battles: FakeBattle[];
let leads: FakeLead[];
let stored: Map<string, string>;
let downloads: { name: string; text: string }[];

/** A small, quick training: 9 against 9 for 10 s, 4 battles a generation. */
const quick = () => updateLiteConfig({ population: 4, duration: 10 });
const saved = (): LiteSave => LiteSaveSchema.parse(JSON.parse(stored.get(LITE_STORAGE_KEY)!));
const until = (done: () => boolean) => vi.waitFor(() => expect(done()).toBe(true), { timeout: 20_000, interval: 5 });
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

function fakes(seedFrom = 1, extra: Partial<LiteDeps> = {}) {
  let seed = seedFrom;
  setLiteDeps({
    ...extra,
    spawnLead: () => {
      const lead = new FakeLead();
      leads.push(lead);
      return lead;
    },
    spawnBattle: () => {
      const battle = new FakeBattle();
      battles.push(battle);
      return battle;
    },
    channel,
    storage: () => ({ getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => void stored.set(key, value) }),
    seed: () => seed++,
    download: (name, text) => void downloads.push({ name, text }),
    hardware: () => 8,
    webgpu: () => gpuInWorkers,
  });
}

beforeEach(() => {
  gpuInWorkers = false;
  gpuBatches = 0;
  $lite.next(initialLiteState());
  battles = [];
  leads = [];
  stored = new Map();
  downloads = [];
  fakes();
});

afterEach(() => {
  closeLite();
  setLiteDeps(null);
});

describe("lite actions", () => {
  it("opens with fresh networks, all cores but one, the lead and no battle worker yet, and a battle to watch", async () => {
    openLite();
    expect($lite.getValue().training).toBe("idle");
    expect($lite.getValue().cores).toBe(7);
    expect($lite.getValue().coresMax).toBe(8);
    expect(leads).toHaveLength(1);
    expect(battles).toHaveLength(0);
    // 10 a side, and 12 reinforcements a side kept ready (the credits)
    expect(liteWatchWorld()?.units).toHaveLength(44);
    await exportLite();
    const file = LiteSaveSchema.parse(JSON.parse(downloads[0]!.text));
    expect(file.slots).toHaveLength(16); // 10 units, the reinforcements' 5, the commander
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
    // three battle workers, each played some of the 2 × (4 battles + 3 evaluation ones); idle, they're gone
    expect(battles).toHaveLength(3);
    expect(battles.every((battle) => battle.played > 0)).toBe(true);
    expect(battles.reduce((sum, battle) => sum + battle.played, 0)).toBe(14);
    expect(battles.every((battle) => battle.terminated)).toBe(true);
    expect(stored.get(LITE_CORES_KEY)).toBe("3");
  });

  it("learns the same on one core as on four", async () => {
    const run = async (cores: number) => {
      $lite.next(initialLiteState());
      stored.clear();
      fakes();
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
    await until(() => battles.every((battle) => battle.terminated));
    await settle();
    const after = $lite.getValue().generation;
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect($lite.getValue().generation).toBe(after);
    expect(saved().generation).toBe(after);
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
    await until(() => battles.every((battle) => battle.terminated));
    // opening the page again from the reloaded copy doesn't start a second lead
    reloaded.openLite();
    expect(leads).toHaveLength(1);
    reloaded.closeLite();
    expect(leads[0]!.terminated).toBe(true);
  });

  it("stops with the reason when a battle worker fails", async () => {
    openLite();
    quick();
    setLiteCores(1);
    setLiteRunFor(0);
    startLiteTraining();
    await until(() => battles.length === 1);
    battles[0]!.fail = "out of memory";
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
    await settle();
    await exportLite();
    closeLite();
    $lite.next(initialLiteState());
    openLite();
    expect($lite.getValue().generation).toBe(1);
    expect($lite.getValue().notice).toMatch(/generation 1/);
    await exportLite();
    expect(downloads[1]!.text).toBe(downloads[0]!.text);
  });

  it("keeps the networks for settings of the same shape, and re-shapes them for a new roster", async () => {
    openLite();
    await exportLite();
    const first = LiteSaveSchema.parse(JSON.parse(downloads[0]!.text)).slots;
    expect(updateLiteConfig({ sigma: 0.05 })).toBeNull();
    expect(updateLiteRewards({ kill: 50 })).toBeNull();
    expect($lite.getValue().rewards.kill).toBe(50);
    updateLiteConfig({ blue: { tank: 3 } });
    await exportLite();
    const reshaped = LiteSaveSchema.parse(JSON.parse(downloads[1]!.text)).slots;
    // 11 units, the reinforcements' 5, the commander
    expect(reshaped).toHaveLength(17);
    expect(reshaped.at(-1)).toEqual(first.at(-1));
    // the two tanks kept theirs; the third is new
    expect(reshaped.filter((slot) => slot.kind === "tank").slice(0, 2)).toEqual(first.filter((slot) => slot.kind === "tank"));
    expect(liteWatchWorld()?.units.filter((unit) => unit.side === "blue" && !unit.reserve)).toHaveLength(11);
  });

  it("changes an army's machine for the training and the battle watched, keeps the networks, and puts it back (#473)", async () => {
    openLite();
    await exportLite();
    const before = LiteSaveSchema.parse(JSON.parse(downloads[0]!.text)).slots;
    expect(updateLiteUnits("blue", "helicopter", { seats: 2 })).toBeNull();
    expect($lite.getValue().config.units).toEqual({ blue: { helicopter: { seats: 2 } } });
    expect(liteWatchWorld()?.units.find((unit) => unit.side === "blue" && unit.kind === "helicopter")?.stats.seats).toBe(2);
    await exportLite();
    const saved = LiteSaveSchema.parse(JSON.parse(downloads[1]!.text));
    expect(saved.slots).toEqual(before);
    expect(saved.config.units).toEqual({ blue: { helicopter: { seats: 2 } } });
    expect(updateLiteUnits("red", "tank", { seats: 99 })).toMatch(/units/);
    expect(updateLiteUnits("blue", "helicopter", null)).toBeNull();
    updateLiteUnits("red", "tank", { hp: 300 });
    expect(resetLiteUnits()).toBeNull();
    expect($lite.getValue().config.units).toEqual({});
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
    await exportLite();
    expect(downloads[0]!.name).toBe("armata-lite-gen1.json");
    resetLiteTraining();
    await importLite({ name: "nets.json", text: async () => downloads[0]!.text });
    expect($lite.getValue().generation).toBe(1);
    await exportLite();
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

  it("plays red as a copy of these networks under self-play, and says how often the copy is taken (#474)", () => {
    openLite();
    expect(updateLiteConfig({ opponent: "self", selfEvery: 5 })).toBeNull();
    expect($lite.getValue().config).toMatchObject({ opponent: "self", selfEvery: 5 });
    // the battle on screen: red fielded, by networks
    expect(liteWatchWorld()!.units.some((unit) => unit.side === "red")).toBe(true);
    expect(updateLiteConfig({ selfEvery: 0 })).toMatch(/selfEvery/);
  });

  it("draws the orders over the units, or not", () => {
    expect($lite.getValue().watch.showOrders).toBe(true);
    setLiteShowOrders(false);
    expect($lite.getValue().watch.showOrders).toBe(false);
  });

  it("logs every order the commander gives in the battle on screen, and starts afresh with the next battle", () => {
    openLite();
    updateLiteConfig({ duration: 12 });
    expect($lite.getValue().watch.orders).toEqual([]);
    // 4×: 12 s of battle in 3 s, published as it ends
    for (let frame = 0; frame < 12; frame += 1) advanceLiteWatch(0.25);
    const orders = $lite.getValue().watch.orders;
    expect(orders.map((entry) => entry.time)).toEqual([0, 5, 10]);
    for (const entry of orders) {
      expect(entry.orders).toHaveLength(5);
      for (const order of entry.orders) {
        expect([0, 1, 2]).toContain(order.zone);
        expect(Math.abs(order.stance)).toBeLessThanOrEqual(1);
      }
    }
    expect(orders.at(-1)!.orders).toEqual(liteWatchWorld()!.orders.blue);
    for (let frame = 0; frame < 13; frame += 1) advanceLiteWatch(0.25);
    expect($lite.getValue().watch.mapSeed).toBe(102);
    expect($lite.getValue().watch.orders.length).toBeLessThanOrEqual(1);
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
    // a reinforcement network (tanks bought): none bought yet, its weights
    expect(liteNetwork(11)).toMatchObject({ kind: "reserve", activity: null });
    // the commander's: the slot after the units' and the reinforcements', its own inputs and outputs, the orders it gave
    selectLiteUnit(15);
    const commander = liteNetwork(15)!;
    expect(commander.kind).toBe("commander");
    expect(commander.params).toHaveLength(paramCount(16, COMMANDER_NET));
    expect(commander.activity!.input).toHaveLength(COMMANDER_NET.inputs);
    expect(commander.orders).toHaveLength(5);
    // #470: the credits and purchases, on every network; what the commander would buy, on its own
    expect(commander.economy).toMatchObject({ cap: 30, sides: { blue: { credits: 1000, fielded: 10 }, red: { credits: 1000 } }, bought: [] });
    expect(commander.economy!.wants).not.toBeNull();
    expect(view.economy!.wants).toBeNull();
    // a smaller roster: the commander shown stays shown
    updateLiteConfig({ blue: { helicopter: 0 } });
    expect($lite.getValue().selected).toBe(14);
    expect(liteNetwork(14)!.kind).toBe("commander");
    // and a unit shown that's gone: the first one is shown
    selectLiteUnit(7);
    updateLiteConfig({ blue: { tank: 0, transport: 0, artillery: 0 } });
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
    liteCommand({ do: "set", config: { population: 4, duration: 10 }, rewards: { follow: 2 }, cores: 2 });
    expect($lite.getValue().config.population).toBe(4);
    expect($lite.getValue().rewards.follow).toBe(2);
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

  it("hands the agent the networks and settings, and puts them back after a reset (#474)", async () => {
    openLite();
    quick();
    liteCommand({ do: "train", generations: 1 });
    await until(() => $lite.getValue().training === "paused");
    const save = (await liteCommand({ do: "export" })) as { generation: number; slots: { params: number[] }[]; config: { population: number } };
    expect(save).toMatchObject({ generation: 1, config: { population: 4 } });
    // what the bridge carries: plain JSON
    const carried = JSON.parse(JSON.stringify(save));
    liteCommand({ do: "set", config: { hidden: 8 } });
    liteCommand({ do: "reset" });
    expect(() => liteCommand({ do: "import", save: { generation: "x" } })).toThrow(/Not a lite save/);
    expect(liteCommand({ do: "import", save: carried })).toMatchObject({ generation: 1, config: { hidden: 16 } });
    const back = (await liteCommand({ do: "export" })) as typeof save;
    expect(back.slots).toEqual(save.slots);
  });
});

describe("lite on the GPU (#470)", () => {
  it("plays the battles on the GPU when this browser has WebGPU, and remembers a choice of the CPU", async () => {
    gpuInWorkers = true;
    fakes();
    openLite();
    quick();
    expect($lite.getValue().engine).toBe("gpu");
    await until(() => $lite.getValue().engineActive === "gpu");
    expect($lite.getValue().engineLabel).toBe("a fake GPU");
    setLiteRunFor(1);
    startLiteTraining();
    await until(() => $lite.getValue().training === "paused");
    expect(gpuBatches).toBe(2);
    expect(setLiteEngine("cpu")).toBeNull();
    expect(stored.get(LITE_ENGINE_KEY)).toBe("cpu");
    expect($lite.getValue().engineActive).toBe("cpu");
    startLiteTraining();
    await until(() => $lite.getValue().training === "paused");
    expect(gpuBatches).toBe(2);
    expect($lite.getValue().generation).toBe(2);
  });

  it("stays on the CPU without WebGPU, and says so", async () => {
    openLite();
    expect($lite.getValue().engine).toBe("cpu");
    expect($lite.getValue().engineNote).toMatch(/no WebGPU/);
    expect(setLiteEngine("gpu")).toMatch(/no WebGPU/);
    expect($lite.getValue().engine).toBe("cpu");
  });
});

describe("lite sounds (#470)", () => {
  it("makes sounds unless this browser was told not to, and remembers it", () => {
    openLite();
    expect($lite.getValue().watch.sound).toBe(true);
    setLiteSound(false);
    expect($lite.getValue().watch.sound).toBe(false);
    expect(stored.get(LITE_SOUND_KEY)).toBe("off");
    closeLite();
    $lite.next(initialLiteState());
    openLite();
    expect($lite.getValue().watch.sound).toBe(false);
  });
});

describe("lite networks saved on the server (#474)", () => {
  /** an in-memory server: what the API would keep */
  function fakeServer() {
    const kept = new Map<string, { network: LiteNetworkSummary; save: LiteSave }>();
    let next = 0;
    const api = {
      list: vi.fn(async () => ({ networks: [...kept.values()].map((entry) => entry.network).reverse() })),
      save: vi.fn(async (name: string, save: LiteSave) => {
        const id = `00000000-0000-4000-8000-${String(++next).padStart(12, "0")}`;
        const network = { id, name, generation: save.generation, hidden: save.config.hidden, units: 10, wins: null, maps: null, createdAt: new Date().toISOString(), home: false };
        kept.set(id, { network, save: JSON.parse(JSON.stringify(save)) });
        return { network };
      }),
      load: vi.fn(async (id: string) => {
        const entry = kept.get(id);
        if (!entry) throw new Error("Saved networks not found");
        return entry;
      }),
      remove: vi.fn(async (id: string) => {
        kept.delete(id);
        return { ok: true as const };
      }),
      setHome: vi.fn(async (id: string, home: boolean) => {
        if (home) for (const entry of kept.values()) entry.network = { ...entry.network, home: false };
        const entry = kept.get(id);
        if (!entry) throw new Error("Saved networks not found");
        entry.network = { ...entry.network, home };
        return { network: entry.network };
      }),
    };
    fakes(1, { api: () => api });
    return api;
  }

  it("saves the networks as they are under a name, lists them, loads one back in place of these, and deletes it", async () => {
    const api = fakeServer();
    openLite();
    quick();
    await refreshLiteServerSaves();
    expect($lite.getValue().serverSaves).toEqual([]);
    liteCommand({ do: "train", generations: 1 });
    await until(() => $lite.getValue().training === "paused");
    await exportLite();
    const trained = LiteSaveSchema.parse(JSON.parse(downloads[0]!.text));
    expect(await saveLiteToServer("  ")).toBe(false);
    expect(await saveLiteToServer(" First ")).toBe(true);
    expect(api.save).toHaveBeenCalledWith("First", expect.objectContaining({ generation: 1 }));
    expect($lite.getValue().serverSaves!.map((save) => save.name)).toEqual(["First"]);
    expect($lite.getValue().notice).toMatch(/Saved “First” \(generation 1\)/);

    // other networks in the page; the saved ones put back
    updateLiteConfig({ hidden: 8 });
    expect($lite.getValue().generation).toBe(0);
    await loadLiteFromServer($lite.getValue().serverSaves![0]!.id);
    expect($lite.getValue().generation).toBe(1);
    expect($lite.getValue().config.hidden).toBe(16);
    await exportLite();
    expect(LiteSaveSchema.parse(JSON.parse(downloads[1]!.text)).slots).toEqual(trained.slots);

    await deleteLiteServerSave($lite.getValue().serverSaves![0]!.id);
    expect($lite.getValue().serverSaves).toEqual([]);
    expect($lite.getValue().serverBusy).toBeNull();
  });

  it("shows one save on the home page at a time, and stops showing it (#667)", async () => {
    const api = fakeServer();
    openLite();
    quick();
    expect(await saveLiteToServer("A")).toBe(true);
    expect(await saveLiteToServer("B")).toBe(true);
    const [b, a] = $lite.getValue().serverSaves!;
    await setLiteServerSaveHome(a!.id, true);
    expect($lite.getValue().serverSaves!.map((save) => [save.name, save.home])).toEqual([["B", false], ["A", true]]);
    expect($lite.getValue().notice).toMatch(/“A” plays on the home page now/);
    await setLiteServerSaveHome(b!.id, true);
    expect($lite.getValue().serverSaves!.map((save) => [save.name, save.home])).toEqual([["B", true], ["A", false]]);
    await setLiteServerSaveHome(b!.id, false);
    expect($lite.getValue().serverSaves!.map((save) => save.home)).toEqual([false, false]);
    expect(api.setHome).toHaveBeenLastCalledWith(b!.id, false);
    api.setHome.mockRejectedValueOnce(new Error("Only admins choose the home page's networks"));
    await setLiteServerSaveHome(a!.id, true);
    expect($lite.getValue().notice).toMatch(/Not changed: Only admins/);
    expect($lite.getValue().serverBusy).toBeNull();
  });

  it("plays red as a save, blue's own networks or the rules in the evaluation and the battle shown", async () => {
    const api = fakeServer();
    openLite();
    expect(await saveLiteToServer("Rival")).toBe(true);
    const id = $lite.getValue().serverSaves![0]!.id;
    const sent = vi.spyOn(leads[0]!, "postMessage");
    const against = () => sent.mock.calls.map(([message]) => message).filter((message): message is Extract<ToLead, { type: "against" }> => message.type === "against");

    await setLiteAgainst(`save:${id}`);
    expect(api.load).toHaveBeenCalledWith(id);
    expect($lite.getValue().against).toEqual({ choice: "save", saveId: id, name: "Rival", busy: false });
    expect($lite.getValue().notice).toMatch(/Red plays “Rival”/);
    // the save as kept: 10 units, a reinforcement network per kind, the commander
    expect(against().at(-1)!.against).toHaveLength(16);
    // the battle shown: red's commander by the save's network (its rules leave the default order)
    advanceLiteWatch(0.25);
    expect(liteWatchWorld()!.orders.red.some((order) => order.zone !== 1 || order.stance !== 0)).toBe(true);

    await setLiteAgainst("mirror");
    expect(against().at(-1)!.against).toBe("mirror");
    await setLiteAgainst("rules");
    expect(against().at(-1)!.against).toBeNull();
    advanceLiteWatch(0.25);
    expect(liteWatchWorld()!.orders.red.every((order) => order.zone === 1 && order.stance === 0)).toBe(true);

    await setLiteAgainst("save:00000000-0000-4000-8000-000000000099");
    expect($lite.getValue().notice).toMatch(/Not loaded/);
    expect($lite.getValue().against).toMatchObject({ choice: "rules", busy: false });
  });

  it("says what went wrong, and stays usable", async () => {
    const api = fakeServer();
    api.save.mockRejectedValueOnce(new Error("At most 100 saves: delete one first"));
    openLite();
    expect(await saveLiteToServer("One")).toBe(false);
    expect($lite.getValue().notice).toMatch(/Not saved: At most 100 saves/);
    await loadLiteFromServer("00000000-0000-4000-8000-000000000099");
    expect($lite.getValue().notice).toMatch(/Not loaded: Saved networks not found/);
    expect($lite.getValue().serverBusy).toBeNull();
  });
});
