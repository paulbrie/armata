import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { $lite, initialLiteState } from "@/store/subjects";
import {
  backToLiteBest,
  closeLite,
  exportLite,
  importLite,
  LITE_CORES_KEY,
  setLiteKindReward,
  clearLiteKindRewards,
  LITE_STORAGE_KEY,
  liteBridgeState,
  liteCommand,
  liteWatchReport,
  liteNetwork,
  liteWatchEnded,
  liteWatchFrames,
  liteWatchScene,
  newLiteWatchBattle,
  openLite,
  pauseLiteTraining,
  resetLiteTraining,
  selectLiteUnit,
  setLiteCores,
  setLiteSound,
  LITE_SOUND_KEY,
  setLiteDeps,
  setLiteAgainst,
  setLiteWest,
  setLiteRunFor,
  startLiteTraining,
  updateLiteConfig,
  updateLiteRewards,
  refreshLiteServerSaves,
  saveLite,
  saveLiteToServer,
  setLiteServerSaveHome,
  loadLiteFromServer,
  deleteLiteServerSave,
  type BattleWorker,
  type LiteDeps,
  type LeadWorker,
} from "@/store/actions/lite";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import { paramCount } from "@/lib/lite/brain";
import { ARMATA_COMMANDER_NET, ZONES } from "@/lib/lite/armata/commander-net";
import type { ArmataBattleResult } from "@/lib/lite/armata/match";
import { mapKeyOf, type FromArmataWorker, type MapRef, type ToArmataWorker } from "@/lib/lite/armata/protocol";
import { ARMATA_UNIT_NET } from "@/lib/lite/armata/unit-net";
import type { WatchFrame } from "@/lib/lite/armata/watch";
import { createLead } from "@/lib/lite/lead";
import type { FromLead, PortLike, ToLead } from "@/lib/lite/protocol";
import type { BattleJob } from "@/lib/lite/trainer";
import { ARMATA_KINDS as KINDS } from "@/lib/lite/armata/kinds";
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

/** A battle's result, made up from its networks (the same on any core). */
function fakeResult(job: BattleJob): ArmataBattleResult {
  return {
    score: { blue: 10, red: 5 },
    zones: { blue: 1, red: 0 },
    alive: { blue: 3, red: 1 },
    start: { blue: 4, red: 3 },
    rewards: job.brains.map((params) => params.reduce((sum, value) => sum + value, 0) + job.mapSeed),
    time: 10,
    bought: { infantry: 2, tank: 1, helicopter: 0, transport: 1, artillery: 0, airDefense: 0, supply: 0, aircraft: 0 },
    ticks: 100,
    refused: 0,
    outcome: "won",
    decided: true,
  };
}

/** A battle shown: a few seconds of frames, a tank bought at 3 s, the commander's orders every second. */
function fakeFrames(): WatchFrame[] {
  return Array.from({ length: 12 }, (_, second): WatchFrame => {
    const tanks = second >= 3 ? 1 : 0;
    return {
      tick: second * 10,
      timeS: 60 + second,
      fightingS: second,
      phase: "battle",
      units: [
        ...(tanks ? [{ id: 7, side: "blue", kind: "us_m1_abrams_sep_v3_trophy", x: 100, y: 200, health: 100 }] : []),
        { id: 3, side: "red", kind: "eastern_rifle_squad", x: 500, y: 300, health: 80 },
      ],
      holders: { hill: null, bridge: "blue", crossroads: null },
      scores: { blue: second, red: 0 },
      result: null,
      kills: [],
      ledgers: { blue: { credits: 1000 - 480 * tanks, received: 0, reimbursed: 0, spent: 480 * tanks, fills: 0 } },
      sides: {
        blue: {
          orders: KINDS.map(() => ({ zone: second >= 6 ? 2 : 1, stance: 0.5 })),
          zones: [
            { id: "hill", center: [160, 220] },
            { id: "bridge", center: [794, 294] },
            { id: "crossroads", center: [888, 900] },
          ],
          credits: 1000 - 480 * tanks,
          incomePerMinute: 200,
          fielded: tanks,
          cap: 30,
          bought: { infantry: 0, tank: tanks, helicopter: 0, transport: 0, artillery: 0, airDefense: 0, supply: 0, aircraft: 0 },
          resold: { infantry: 0, tank: 0, helicopter: 0, transport: 0, artillery: 0, airDefense: 0, supply: 0, aircraft: 0 },
          counters: [],
          threats: {},
          destroyed: 0,
          lost: 0,
          refused: 1,
          refusals: { "move: blocked": 1 },
          commander: { input: new Array<number>(ARMATA_COMMANDER_NET.inputs).fill(0.1), output: new Array<number>(ARMATA_COMMANDER_NET.outputs).fill(0) },
          units: tanks ? { 7: { kind: "tank", goal: [888, 900], input: new Array<number>(ARMATA_UNIT_NET.inputs).fill(0.2), output: [0.5, 0, 0, 0, 0, 0], intent: "go" } } : {},
        },
      },
    };
  });
}

/**
 * A worker with Armata's engine, here: it plays the battles that come through its port (`fail`: answers that it
 * failed), and a battle to show (its scene, its frames, its end).
 */
class FakeBattle implements BattleWorker {
  port: FakePort | null = null;
  played = 0;
  fail: string | null = null;
  terminated = false;
  started = false;
  watches: Extract<ToArmataWorker, { type: "watch" }>[] = [];
  maps = new Set<string>();
  onmessage: ((event: MessageEvent<FromArmataWorker>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage(message: ToArmataWorker) {
    if (message.type === "init") this.started = true;
    if (message.type === "watch") {
      this.watches.push(structuredClone(message));
      const answer = (data: unknown) => setTimeout(() => !this.terminated && this.onmessage?.({ data } as MessageEvent<FromArmataWorker>), 0);
      answer({ type: "scene", id: message.id, scene: { size: [2000, 1500], roads: [], forests: [], buildings: [], objectives: [], entries: [], sides: ["blue", "red"], kinds: {} } });
      answer({ type: "frames", id: message.id, frames: fakeFrames() });
      answer({ type: "watched", id: message.id, result: { ...fakeResult(message.job), decided: !watchCut } });
    }
    if (message.type !== "port") return;
    const port = message.port as unknown as FakePort;
    this.port = port;
    port.onmessage = (event) => {
      const play = event.data as ToArmataWorker;
      if (play.type !== "play" || this.terminated) return;
      if (play.map) this.maps.add(play.mapKey);
      this.played += 1;
      port.postMessage(
        this.fail
          ? { type: "error", id: play.id, message: this.fail }
          : !this.maps.has(play.mapKey)
            ? { type: "error", id: play.id, message: `no map ${play.mapKey}` }
            : { type: "played", id: play.id, results: play.jobs.map((job) => ({ ...fakeResult(job), ...(losing ? { outcome: "lost" as const } : {}) })) },
      );
    };
  }
  terminate() {
    this.terminated = true;
    this.port?.close();
  }
}

const fakeMap = (map: MapRef): WasmMapSource => ({ key: mapKeyOf(map), side: "blue", player: "blue-1", scenario: "{}", replay: "[]", tick: 0, briefing: {} });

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
    async (map) => fakeMap(map),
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

/** #770: the battle shown is cut at the battle's length (not ended by Armata) */
let watchCut = false;
/** the training's battles all lost */
let losing = false;
let battles: FakeBattle[];
let leads: FakeLead[];
let stored: Map<string, string>;
let downloads: { name: string; text: string }[];
/** the battles the tab reported to the home page's count */
let reported: number[] = [];
let mapsLoaded: MapRef[];

/** The training's battle workers (the battle shown has a worker of its own). */
const trainers = () => battles.filter((battle) => battle.port !== null);
/** The worker that plays the battle shown. */
const watcher = () => battles.find((battle) => battle.port === null && battle.started)!;

/** A small, quick training: 4 battles a generation. */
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
    loadMap: async (map) => {
      mapsLoaded.push(map);
      return fakeMap(map);
    },
    channel,
    storage: () => ({ getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => void stored.set(key, value) }),
    seed: () => seed++,
    download: (name, text) => void downloads.push({ name, text }),
    hardware: () => 8,
    reportBattles: async (count) => void reported.push(count),
    ...(extra.reportBattles ? { reportBattles: extra.reportBattles } : {}),
  });
}

beforeEach(() => {
  watchCut = false;
  losing = false;
  reported = [];
  $lite.next(initialLiteState());
  battles = [];
  leads = [];
  stored = new Map();
  downloads = [];
  mapsLoaded = [];
  fakes();
});

afterEach(() => {
  closeLite();
  setLiteDeps(null);
});

describe("lite actions (#733: Armata's battles)", () => {
  it("opens with fresh networks for Armata, all cores but one, the lead, and a battle to watch on a worker of its own", async () => {
    openLite();
    expect($lite.getValue().training).toBe("idle");
    expect($lite.getValue().cores).toBe(7);
    expect($lite.getValue().coresMax).toBe(8);
    expect(leads).toHaveLength(1);
    expect(trainers()).toHaveLength(0);
    // the battle shown: its worker started, its map asked for (map 1, against Armata's AI as trained)
    expect(watcher().started).toBe(true);
    await until(() => watcher().watches.length === 1);
    expect(mapsLoaded[0]).toEqual({ seed: 1, difficulty: "easy", duel: false, size: "small" });
    expect(watcher().watches[0]!.job.rivals).toBeNull();
    await exportLite();
    const file = LiteSaveSchema.parse(JSON.parse(downloads[0]!.text));
    // one network per kind, then the commander's
    expect(file.slots.map((slot) => slot.kind)).toEqual([...KINDS.map(() => "reserve"), "commander"]);
    expect(file.slots[0]!.params).toHaveLength(paramCount(16, ARMATA_UNIT_NET));
    expect(file.slots[KINDS.length]!.params).toHaveLength(paramCount(16, ARMATA_COMMANDER_NET));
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
    // three battle workers, Armata's engine loaded in each, each played some of the 2 × (4 battles + 3 evaluation ones); idle, they're gone
    expect(trainers()).toHaveLength(3);
    expect(trainers().every((battle) => battle.started && battle.played > 0)).toBe(true);
    expect(trainers().reduce((sum, battle) => sum + battle.played, 0)).toBe(14);
    expect(trainers().every((battle) => battle.terminated)).toBe(true);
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
    await until(() => trainers().every((battle) => battle.terminated));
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
    await until(() => trainers().every((battle) => battle.terminated));
    // opening the page again from the reloaded copy doesn't start a second lead
    reloaded.openLite();
    expect(leads).toHaveLength(1);
    reloaded.closeLite();
    expect(leads[0]!.terminated).toBe(true);
    expect(watcher().terminated).toBe(true);
  });

  it("stops with the reason when a battle worker fails", async () => {
    openLite();
    quick();
    setLiteCores(1);
    setLiteRunFor(0);
    startLiteTraining();
    await until(() => trainers().length === 1);
    trainers()[0]!.fail = "out of memory";
    await until(() => $lite.getValue().error !== null);
    expect($lite.getValue().error).toMatch(/out of memory/);
    expect($lite.getValue().training).toBe("paused");
    // the agent reads why over the bridge
    expect(liteBridgeState(0)).toMatchObject({ training: "paused", error: expect.stringMatching(/out of memory/) });
  });

  it("reports its battles to the home page's count: each generation's training and evaluation ones, when it pauses at the latest", async () => {
    openLite();
    quick();
    setLiteRunFor(2);
    startLiteTraining();
    await until(() => $lite.getValue().training === "paused");
    await settle();
    const { history, config } = $lite.getValue();
    expect(history).toHaveLength(2);
    const played = history.reduce((sum, stats) => sum + config.population + (stats.judged === undefined ? stats.maps : 0), 0);
    expect(reported.reduce((sum, count) => sum + count, 0)).toBe(played);
    // the first generation's at once (nothing reported yet), the rest when it paused
    expect(reported.length).toBeGreaterThanOrEqual(1);
  });

  it("reports the battles counted since the last report as the page closes or reloads", async () => {
    const page = new EventTarget();
    vi.stubGlobal("window", page);
    // a clock that never moves: no report falls due by itself
    fakes(1, { now: () => 0 });
    try {
      openLite();
      quick();
      setLiteRunFor(0);
      startLiteTraining();
      await until(() => $lite.getValue().history.length >= 1);
      expect(reported).toEqual([]);
      page.dispatchEvent(new Event("pagehide"));
      // what was counted went as the page did
      expect(reported).toHaveLength(1);
      expect(reported[0]).toBeGreaterThanOrEqual($lite.getValue().config.population);
    } finally {
      closeLite();
      vi.unstubAllGlobals();
    }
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

  it("keeps the best networks in this browser as they're found, picks them up with the rest, and goes back to them", async () => {
    openLite();
    quick();
    setLiteRunFor(1);
    startLiteTraining();
    await until(() => $lite.getValue().training === "paused");
    await settle();
    // every map won at generation 1: the best, kept with the networks
    const first = saved();
    expect(first.best).toMatchObject({ generation: 1, wins: 3, maps: 3 });
    expect(first.best!.slots).toEqual(first.slots);
    expect($lite.getValue().best).toEqual({ generation: 1, wins: 3, maps: 3 });

    // every map lost at generation 2: the networks moved on, the best is still generation 1's
    losing = true;
    startLiteTraining();
    await until(() => $lite.getValue().training === "paused");
    await settle();
    expect(saved().generation).toBe(2);
    expect(saved().slots).not.toEqual(first.slots);
    expect(saved().best!.generation).toBe(1);

    // a reload: the best comes back with the rest, and the lead holds it (a losing evaluation doesn't beat it)
    closeLite();
    $lite.next(initialLiteState());
    openLite();
    expect($lite.getValue().best).toEqual({ generation: 1, wins: 3, maps: 3 });
    quick();
    setLiteRunFor(1);
    startLiteTraining();
    await until(() => $lite.getValue().training === "paused");
    expect($lite.getValue().history.at(-1)!.best).toEqual({ generation: 1, wins: 3, maps: 3 });

    // back to them: their weights in place of these, the generations go on
    expect(backToLiteBest()).toBeNull();
    expect($lite.getValue().notice).toMatch(/generation 1's networks \(3\/3 maps\)/);
    await settle();
    await exportLite();
    const back = LiteSaveSchema.parse(JSON.parse(downloads.at(-1)!.text));
    expect(back.slots).toEqual(first.slots);
    expect(back.generation).toBe(3);
    // over the bridge too; none kept after a reset
    expect(liteCommand({ do: "best" })).toMatchObject({ best: { generation: 1 } });
    resetLiteTraining();
    expect($lite.getValue().best).toBeNull();
    expect(saved().best).toBeUndefined();
    expect(backToLiteBest()).toMatch(/No best networks/);
  });

  it("keeps the networks for settings of the same shape, and starts afresh for a new hidden size", async () => {
    openLite();
    await exportLite();
    const first = LiteSaveSchema.parse(JSON.parse(downloads[0]!.text)).slots;
    expect(updateLiteConfig({ sigma: 0.05, difficulty: "hard", maps: 4 })).toBeNull();
    expect(updateLiteRewards({ kill: 50 })).toBeNull();
    expect($lite.getValue().rewards.kill).toBe(50);
    await exportLite();
    expect(LiteSaveSchema.parse(JSON.parse(downloads[1]!.text)).slots).toEqual(first);
    // the battle shown takes the new level of Armata's AI
    await until(() => mapsLoaded.some((map) => map.difficulty === "hard"));
    updateLiteConfig({ hidden: 8 });
    expect($lite.getValue().generation).toBe(0);
    await exportLite();
    expect(LiteSaveSchema.parse(JSON.parse(downloads[2]!.text)).slots[0]!.params).toHaveLength(paramCount(8, ARMATA_UNIT_NET));
  });

  it("refuses a setting out of bounds and says why", () => {
    openLite();
    expect(updateLiteConfig({ population: 7 })).toMatch(/population/);
    expect($lite.getValue().config.population).toBe(24);
    expect(updateLiteConfig({ maps: 0 })).toMatch(/maps/);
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

  it("says when the battle shown was cut at the battle's length, which goes up to 45 min (#770)", async () => {
    expect(updateLiteConfig({ duration: 2700 })).toBeNull();
    expect(updateLiteConfig({ duration: 2730 })).toMatch(/duration/);
    watchCut = true;
    openLite();
    await until(() => $lite.getValue().watch.over);
    expect($lite.getValue().watch.cut).toBe(10);
    // the next battle isn't cut until it ends
    watchCut = false;
    newLiteWatchBattle(true);
    expect($lite.getValue().watch.cut).toBeNull();
    await until(() => $lite.getValue().watch.over);
    expect($lite.getValue().watch.cut).toBeNull();
  });

  it("shows the battle as its frames come: its map, the score, the commander's orders and purchases, its end", async () => {
    openLite();
    // what it waits for, step by step (the card shows it): the map from the server, then Armata's engine
    expect($lite.getValue().watch).toMatchObject({ loading: "map", loadingSince: expect.any(Number) });
    const worker = watcher();
    const post = worker.postMessage.bind(worker);
    const steps: unknown[] = [];
    vi.spyOn(worker, "postMessage").mockImplementation((message) => {
      if (message.type === "watch") steps.push($lite.getValue().watch.loading);
      post(message);
    });
    await until(() => steps.length === 1);
    expect(steps).toEqual(["engine"]);
    await until(() => $lite.getValue().watch.over);
    const watch = $lite.getValue().watch;
    expect(watch.loading).toBeNull();
    expect(liteWatchScene()?.size).toEqual([2000, 1500]);
    expect(liteWatchFrames()).toHaveLength(12);
    expect(watch.refused).toEqual({ "move: blocked": 1 });
    expect(watch).toMatchObject({ ready: true, frames: 12, time: 11, score: { blue: 11, red: 0 }, zones: [null, "blue", null], alive: { blue: 1, red: 1 }, credits: { blue: 520 }, bought: { blue: 1, red: 0 } });
    // the commander's word every 5 s: its zones (the middle, then the right) and what it bought
    expect(watch.orders.map((entry) => entry.time)).toEqual([0, 5, 10]);
    expect(watch.orders.map((entry) => entry.orders[0]!.zone)).toEqual([1, 1, 2]);
    // the next map, among the training's (1 to `maps`), and round again
    updateLiteConfig({ maps: 2 });
    newLiteWatchBattle(true);
    newLiteWatchBattle(true);
    expect($lite.getValue().watch.mapSeed).toBe(1);
    expect($lite.getValue().watch.frames).toBe(0);
    expect($lite.getValue().watch.orders).toEqual([]);
    // #947: another army list: another battle on screen, in its army
    const shown = $lite.getValue().watch.battle;
    expect(updateLiteConfig({ armies: ["europe"] })).toBeNull();
    expect($lite.getValue().watch.battle).toBe(shown + 1);
  });

  it("moves on to the next map with the latest networks when the replay ends, unless another battle is on screen by then", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      openLite();
      updateLiteConfig({ maps: 3 });
      const ended = $lite.getValue().watch.battle;
      liteWatchEnded(ended);
      vi.advanceTimersByTime(3000);
      expect($lite.getValue().watch.battle).toBe(ended + 1);
      expect($lite.getValue().watch.mapSeed).toBe(2);
      // the end of a battle no longer on screen: nothing
      const shown = $lite.getValue().watch.battle;
      liteWatchEnded(ended);
      vi.advanceTimersByTime(3000);
      expect($lite.getValue().watch.battle).toBe(shown);
    } finally {
      vi.useRealTimers();
    }
  });

  it("plays East as a copy of these networks under self-play, on a duel's map", async () => {
    openLite();
    expect(updateLiteConfig({ opponent: "self", selfEvery: 5 })).toBeNull();
    expect($lite.getValue().config).toMatchObject({ opponent: "self", selfEvery: 5 });
    // (the first battle's map may still be on its way: only the latest battle is played)
    await until(() => watcher().watches.at(-1)?.job.rivals?.length === KINDS.length + 1);
    expect(mapsLoaded.at(-1)).toMatchObject({ duel: true });
    expect(updateLiteConfig({ selfEvery: 0 })).toMatch(/selfEvery/);
  });

  it("shows a kind's network and its last decision in the battle on screen, and the commander's", async () => {
    openLite();
    await until(() => $lite.getValue().watch.over);
    selectLiteUnit(1);
    expect($lite.getValue().selected).toBe(1);
    selectLiteUnit(99);
    expect($lite.getValue().selected).toBe(1);
    const tanks = liteNetwork(1)!;
    expect(tanks).toMatchObject({ kind: "tank", unitKind: "tank", alive: true, unitId: 7, count: 1, intent: "go" });
    expect(tanks.params).toHaveLength(paramCount(16, ARMATA_UNIT_NET));
    expect(tanks.activity!.input).toHaveLength(ARMATA_UNIT_NET.inputs);
    for (const value of tanks.activity!.output) expect(Math.abs(value)).toBeLessThanOrEqual(1);
    // a kind with none on the field: its weights alone
    expect(liteNetwork(0)).toMatchObject({ kind: "infantry", alive: false, activity: null });
    const commander = liteNetwork(KINDS.length)!;
    expect(commander.kind).toBe("commander");
    expect(commander.params).toHaveLength(paramCount(16, ARMATA_COMMANDER_NET));
    expect(commander.activity!.output).toHaveLength(ARMATA_COMMANDER_NET.outputs);
    expect(commander.orders).toHaveLength(KINDS.length);
    expect(commander.zones).toEqual(["hill", "bridge", "crossroads"]);
    expect(commander.orders[0]!.zone).toBeLessThan(ZONES);
    expect(commander.economy).toMatchObject({ cap: 30, sides: { blue: { credits: 520, fielded: 1 }, red: null }, bought: [{ side: "blue", kind: "tank", time: 3 }] });
    expect(commander.economy!.wants).not.toBeNull();
    expect(tanks.economy!.wants).toBeNull();
  });
});

describe("a kind's own unit rewards (#733)", () => {
  it("set on its knob, kept in the copy, taken back to the shared weight", () => {
    openLite();
    // #930: a new training starts with artillery's and supply's own (the standoff)
    const standoff = { artillery: { take: 0, support: 0, loiter: 0, cover: 0.1 }, supply: { take: 0, support: 0 } };
    expect($lite.getValue().rewards.byKind).toEqual(standoff);
    expect(setLiteKindReward("tank", "death", -5)).toBeNull();
    expect($lite.getValue().rewards.byKind).toEqual({ ...standoff, tank: { death: -5 } });
    saveLite();
    expect(saved().rewards.byKind).toEqual({ ...standoff, tank: { death: -5 } });
    // the shared weight itself: the override goes
    setLiteKindReward("tank", "death", $lite.getValue().rewards.death);
    expect($lite.getValue().rewards.byKind).toEqual(standoff);
    setLiteKindReward("artillery", "steady", 0.5);
    clearLiteKindRewards("artillery");
    expect($lite.getValue().rewards.byKind).toEqual({ supply: standoff.supply });
  });
});

describe("one simulator, Armata's engine (#945: Lite Sim is gone)", () => {
  it("reads a copy kept on Lite Sim as Armata's, leaves Lite Sim's own copy unread, and loads the engine", () => {
    openLite();
    updateLiteConfig({ maps: 5 });
    closeLite();
    // a copy from the days of Lite Sim: its `sim` is left out as it's read
    stored.set(LITE_STORAGE_KEY, JSON.stringify({ ...JSON.parse(stored.get(LITE_STORAGE_KEY)!), config: { ...JSON.parse(stored.get(LITE_STORAGE_KEY)!).config, sim: "lite" } }));
    stored.set("armata_lite_sim", JSON.stringify({ broken: true }));
    const before = battles.length;
    openLite();
    expect($lite.getValue().config).toMatchObject({ maps: 5 });
    expect($lite.getValue().config).not.toHaveProperty("sim");
    expect($lite.getValue().notice ?? "").not.toMatch(/couldn't be read/);
    // Armata's engine loaded at once by every worker
    expect(battles.slice(before).every((battle) => battle.started)).toBe(true);
    closeLite();
    expect(LiteSaveSchema.parse(JSON.parse(stored.get(LITE_STORAGE_KEY)!)).config).not.toHaveProperty("sim");
  });
});

describe("lite over the bridge", () => {
  it("refuses while /training isn't open in the tab", () => {
    expect(() => liteCommand({ do: "state" })).toThrow(/isn't open/);
  });

  it("reads, sets, trains and pauses", async () => {
    openLite();
    const state = liteCommand({ do: "state", history: 0 }) as { open: boolean; generation: number; cores: number; engine: string };
    expect(state).toMatchObject({ open: true, generation: 0, cores: 7, engine: "armata" });
    expect(() => liteCommand({ do: "set", config: { population: 3 } })).toThrow(/population/);
    liteCommand({ do: "set", config: { population: 4, duration: 10, difficulty: "medium" }, rewards: { follow: 2 }, cores: 2 });
    expect($lite.getValue().config).toMatchObject({ population: 4, difficulty: "medium" });
    // focus: the networks that learn, by name (an unknown one refused)
    liteCommand({ do: "set", config: { train: ["helicopter", "commander"] } });
    expect($lite.getValue().config.train).toEqual(["helicopter", "commander"]);
    expect(() => liteCommand({ do: "set", config: { train: ["dragon"] } })).toThrow(/train/);
    liteCommand({ do: "set", config: { train: [] } });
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

  it("hands the agent the battle on screen to study, and starts one on the map it asks for (#733)", async () => {
    openLite();
    await until(() => $lite.getValue().watch.over);
    const report = liteCommand({ do: "watch", every: 5 }) as { over: boolean; frames: number; timeline: { t: number; units: unknown[][]; orders: Record<string, { zone: string }> }[]; purchases: unknown[]; columns: string[] };
    expect(report.over).toBe(true);
    expect(report.frames).toBe(12);
    // a line every 5 s of battle (and the last)
    expect(report.timeline.map((line) => line.t)).toEqual([0, 5, 10, 11]);
    expect(report.columns[0]).toBe("side");
    expect(report.timeline.at(-1)!.units).toContainEqual(["blue", 7, "tank", 100, 200, 100, null, "go", []]);
    expect(report.timeline.at(-1)!.orders.tank!.zone).toBe("crossroads");
    expect(report.purchases).toEqual([{ side: "blue", kind: "tank", time: 3 }]);
    expect(liteCommand({ do: "watch", map: 101 })).toMatchObject({ mapSeed: 101, started: true });
    await until(() => mapsLoaded.some((map) => map.seed === 101));
    expect($lite.getValue().watch.mapSeed).toBe(101);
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
        const network = { id, name, generation: save.generation, hidden: save.config.hidden, units: 10, wins: null, maps: null, createdAt: new Date().toISOString(), home: false, exposed: false, version: save.version };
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

  it("shows saves on the home page, several at once, and stops showing one (#667, #669)", async () => {
    const api = fakeServer();
    openLite();
    quick();
    expect(await saveLiteToServer("A")).toBe(true);
    expect(await saveLiteToServer("B")).toBe(true);
    const [b, a] = $lite.getValue().serverSaves!;
    await setLiteServerSaveHome(a!.id, true);
    expect($lite.getValue().serverSaves!.map((save) => [save.name, save.home])).toEqual([["B", false], ["A", true]]);
    expect($lite.getValue().notice).toMatch(/“A” is on the home page now/);
    await setLiteServerSaveHome(b!.id, true);
    expect($lite.getValue().serverSaves!.map((save) => [save.name, save.home])).toEqual([["B", true], ["A", true]]);
    await setLiteServerSaveHome(b!.id, false);
    expect($lite.getValue().serverSaves!.map((save) => save.home)).toEqual([false, true]);
    expect($lite.getValue().notice).toMatch(/“B” is off the home page/);
    expect(api.setHome).toHaveBeenLastCalledWith(b!.id, false);
    api.setHome.mockRejectedValueOnce(new Error("Only admins choose the home page's networks"));
    await setLiteServerSaveHome(a!.id, true);
    expect($lite.getValue().notice).toMatch(/Not changed: Only admins/);
    expect($lite.getValue().serverBusy).toBeNull();
  });

  it("plays East as a save, West's own networks or Armata's AI in the battle shown, the evaluation as in training", async () => {
    const api = fakeServer();
    openLite();
    expect(await saveLiteToServer("Rival")).toBe(true);
    const id = $lite.getValue().serverSaves![0]!.id;
    const sent = vi.spyOn(leads[0]!, "postMessage");
    const against = () => sent.mock.calls.map(([message]) => message).filter((message): message is Extract<ToLead, { type: "against" }> => message.type === "against");

    await setLiteAgainst(`save:${id}`);
    expect(api.load).toHaveBeenCalledWith(id);
    expect($lite.getValue().against).toEqual({ choice: "save", script: "sentinel", saveId: id, name: "Rival", busy: false });
    expect($lite.getValue().notice).toMatch(/East plays “Rival” \(generation \d+\) in the battle shown/);
    // the battle shown: East by the save's networks (a network per kind, the commander), on a duel's map
    await until(() => watcher().watches.at(-1)?.job.rivals?.length === KINDS.length + 1);
    expect(mapsLoaded.at(-1)).toMatchObject({ duel: true });

    await setLiteAgainst("mirror");
    await setLiteAgainst("rules");
    await until(() => watcher().watches.at(-1)?.job.rivals === null);
    // the evaluation stays as in training whoever East plays on screen: the lead isn't told of any of them
    expect(against()).toEqual([]);

    await setLiteAgainst("save:00000000-0000-4000-8000-000000000099");
    expect($lite.getValue().notice).toMatch(/Not loaded/);
    expect($lite.getValue().against).toMatchObject({ choice: "rules", busy: false });
  });

  it("plays East as the Sentinel (#772): chosen for the battle shown, or as in training when it's the training's opponent (the evaluation too)", async () => {
    openLite();
    const sent = vi.spyOn(leads[0]!, "postMessage");
    const against = () => sent.mock.calls.map(([message]) => message).filter((message): message is Extract<ToLead, { type: "against" }> => message.type === "against");

    await setLiteAgainst("script");
    expect($lite.getValue().against).toMatchObject({ choice: "script", busy: false });
    // the battle shown only: the evaluation stays as in training
    expect(against()).toEqual([]);
    // the battle shown: East by the script, on a duel's map, no networks for it
    await until(() => watcher().watches.at(-1)?.job.rivalScript === "sentinel");
    expect(watcher().watches.at(-1)!.job.rivals).toBeNull();
    expect(mapsLoaded.at(-1)).toMatchObject({ duel: true });

    // #931: the Phalanx, by name
    await setLiteAgainst("script:phalanx");
    expect($lite.getValue().against).toMatchObject({ choice: "script", script: "phalanx", busy: false });
    await until(() => watcher().watches.at(-1)?.job.rivalScript === "phalanx");
    await setLiteAgainst("script:nobody");
    expect($lite.getValue().notice).toMatch(/Not an opponent/);
    expect($lite.getValue().against).toMatchObject({ choice: "script", script: "phalanx" });

    await setLiteAgainst("training");
    expect(against()).toEqual([]);
    expect(updateLiteConfig({ opponent: "sentinel" })).toBeNull();
    expect(against().at(-1)!.against).toBe("sentinel");
    await until(() => watcher().watches.at(-1)?.job.rivalScript === "sentinel");
  });

  it("trains against a pool: its saves loaded and handed to the lead, the evaluation and the battle shown against each in turn", async () => {
    const api = fakeServer();
    openLite();
    expect(await saveLiteToServer("Champion")).toBe(true);
    const id = $lite.getValue().serverSaves![0]!.id;
    const sent = vi.spyOn(leads[0]!, "postMessage");
    const of = <T extends ToLead["type"]>(type: T) => sent.mock.calls.map(([message]) => message).filter((message): message is Extract<ToLead, { type: T }> => message.type === type);

    expect(updateLiteConfig({ opponent: "pool", pool: ["ai:hard", "sentinel", `save:${id}`] })).toBeNull();
    expect(of("against").at(-1)!.against).toBe("pool");
    await until(() => of("pool").some((message) => message.saves.length === 1));
    expect(api.load).toHaveBeenCalledWith(id);
    expect(of("pool").at(-1)!.saves[0]).toMatchObject({ entry: `save:${id}` });
    // the battles shown: the pool's opponents in turn (Armata's AI at its level, the Sentinel, the save)
    const opponents = new Set<string>();
    for (let n = 0; n < 3; n += 1) {
      const before = watcher().watches.length;
      newLiteWatchBattle(false);
      await until(() => watcher().watches.length > before);
      const job = watcher().watches.at(-1)!.job;
      opponents.add(job.rivalScript ?? (job.rivals ? "save" : `ai:${mapsLoaded.at(-1)?.difficulty}`));
    }
    expect([...opponents].sort()).toEqual(["ai:hard", "save", "sentinel"]);
    expect(updateLiteConfig({ pool: ["nobody"] })).toMatch(/pool/);
  });

  it("plays West as a save in the battle shown, the training's networks again on request (#733)", async () => {
    const api = fakeServer();
    openLite();
    expect(await saveLiteToServer("Champion")).toBe(true);
    const id = $lite.getValue().serverSaves![0]!.id;
    await until(() => watcher().watches.length >= 1);
    const training = watcher().watches.at(-1)!.job.brains;

    await setLiteWest(`save:${id}`);
    expect(api.load).toHaveBeenCalledWith(id);
    expect($lite.getValue().west).toEqual({ saveId: id, name: "Champion", generation: 0, busy: false });
    expect($lite.getValue().notice).toMatch(/West plays “Champion”/);
    // the battle shown: West by the save's networks (a network per kind, the commander), East still Armata's AI
    await until(() => watcher().watches.length >= 2);
    expect(watcher().watches.at(-1)!.job.brains).toHaveLength(KINDS.length + 1);
    expect(watcher().watches.at(-1)!.job.rivals).toBeNull();

    // East the training's networks while West is the save: a duel's map
    await setLiteAgainst("mirror");
    await until(() => watcher().watches.at(-1)?.job.rivals !== null && watcher().watches.length >= 3);
    expect(watcher().watches.at(-1)!.job.rivals!.map((brain) => Array.from(brain))).toEqual(training.map((brain) => Array.from(brain)));

    // the bridge says who West is
    expect(liteBridgeState(0).west).toEqual({ saveId: id, name: "Champion", generation: 0 });
    expect(liteWatchReport().west).toEqual({ saveId: id, name: "Champion", generation: 0 });

    await setLiteWest("training");
    expect($lite.getValue().west).toMatchObject({ saveId: null, name: null });
    expect(liteBridgeState(0).west).toBeNull();

    // over the bridge: the saves, then both sides at once
    expect(await liteCommand({ do: "saves" })).toEqual({ saves: [{ id, name: "Champion", generation: 0 }] });
    const sides = (await liteCommand({ do: "sides", west: `save:${id}`, east: "rules" })) as { west: unknown; east: { choice: string } };
    expect(sides.west).toEqual({ saveId: id, name: "Champion", generation: 0 });
    expect(sides.east.choice).toBe("rules");
    // a save that can't be had: the agent hears it, the side stays as it was
    await expect(liteCommand({ do: "sides", west: "save:00000000-0000-4000-8000-000000000099", east: "mirror" }) as Promise<unknown>).rejects.toThrow(/West not changed: Not loaded/);
    expect($lite.getValue().west.saveId).toBe(id);
    api.list.mockRejectedValueOnce(new Error("Down for a moment"));
    await expect(liteCommand({ do: "saves" }) as Promise<unknown>).rejects.toThrow(/couldn't be read: Down for a moment/);
    await setLiteWest("training");
    await setLiteWest("save:00000000-0000-4000-8000-000000000099");
    expect($lite.getValue().notice).toMatch(/Not loaded/);
    expect($lite.getValue().west).toMatchObject({ saveId: null, busy: false });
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
