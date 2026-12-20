import { describe, expect, it } from "vitest";
import { keepFinalist } from "../../../scripts/lite-finalists";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import type { ArmataBattleResult } from "./armata/match";
import { armyOf, mapKeyOf, mapOfJob, mapQueryOf, type MapRef, type ToArmataWorker } from "./armata/protocol";
import { ARMATA_KINDS } from "./armata/kinds";
import { ARMATA_LAYOUT } from "./armata/trainer";
import { createLead } from "./lead";
import type { FromLead, PortLike } from "./protocol";
import { DEFAULT_REWARDS } from "./sim";
import { applyGeneration, createPopulation, DEFAULT_CONFIG, evaluationJobs, planGeneration, saveSlots, summarizeEvaluation, type BattleJob, type LiteConfig, type SavedBest } from "./trainer";

const config: LiteConfig = { ...DEFAULT_CONFIG, population: 4, duration: 10, hidden: 8, maps: 3 };

/** A battle's result, made up from its networks (the same anywhere): enough for the evolution to have ranks. */
function fakeResult(job: BattleJob): ArmataBattleResult {
  const rewards = job.brains.map((params) => params.reduce((sum, value) => sum + value, 0) + job.mapSeed);
  return {
    score: { blue: 10, red: 5 },
    zones: { blue: 1, red: 0 },
    alive: { blue: 3, red: 1 },
    start: { blue: 4, red: 3 },
    rewards,
    time: 10,
    bought: { infantry: 2, tank: 1, helicopter: 0, transport: 1, artillery: 0, airDefense: 0, supply: 0, aircraft: 0 },
    ticks: 100,
    refused: 0,
    outcome: "won",
    decided: true,
  };
}

const fakeMap = (map: MapRef): WasmMapSource => ({ key: mapKeyOf(map), side: "blue", player: "blue-1", scenario: "{}", replay: "[]", tick: 0, briefing: {} });

/** A battle worker's port, played here a moment later (`stall`: it never answers; `lose`: every battle lost). It keeps the maps it was sent. */
function helperPort(options: { stall?: boolean; fail?: string; lose?: boolean } = {}) {
  const port: PortLike & { played: number; closed: boolean; maps: Set<string>; mapsSent: number } = {
    played: 0,
    closed: false,
    maps: new Set(),
    mapsSent: 0,
    onmessage: null,
    postMessage(message) {
      const play = structuredClone(message) as ToArmataWorker;
      if (play.type !== "play" || options.stall) return;
      if (play.map) {
        port.mapsSent += 1;
        port.maps.add(play.mapKey);
      }
      for (const key of play.drop ?? []) port.maps.delete(key);
      setTimeout(() => {
        if (port.closed) return;
        port.played += 1;
        const data = options.fail
          ? { type: "error", id: play.id, message: options.fail }
          : !port.maps.has(play.mapKey)
            ? { type: "error", id: play.id, message: `no map ${play.mapKey}` }
            : { type: "played", id: play.id, results: play.jobs.map((job) => ({ ...fakeResult(job), ...(options.lose ? { outcome: "lost" } : {}) })) };
        port.onmessage?.({ data } as MessageEvent);
      }, 0);
    },
    close() {
      port.closed = true;
    },
  };
  return port;
}

function lead(loadMap: (map: MapRef) => Promise<WasmMapSource> = async (map) => fakeMap(map), onJudged?: (candidate: SavedBest) => void) {
  const posted: FromLead[] = [];
  const loads: string[] = [];
  const it = createLead(
    (message) => posted.push(structuredClone(message)),
    () => 0,
    (map) => {
      loads.push(mapKeyOf(map));
      return loadMap(map);
    },
    onJudged,
  );
  const until = async (done: () => boolean) => {
    for (let tries = 0; tries < 4000 && !done(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 1));
    expect(done()).toBe(true);
  };
  const of = <T extends FromLead["type"]>(type: T) => posted.filter((message): message is Extract<FromLead, { type: T }> => message.type === type);
  return { lead: it, posted, loads, until, of };
}

describe("lite lead (#733: Armata's battles)", () => {
  it("keeps the judged weights through a rollback and a pause, without changing any messages", async () => {
    let finalists: SavedBest[] = [];
    async function run(onJudged?: (candidate: SavedBest) => void) {
      const { lead: it, until, of, posted } = lead(undefined, onJudged);
      it.receive({ type: "init", epoch: 1, config: { ...config, keepBest: true }, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 4 });
      it.receive({ type: "helpers", ports: [helperPort()] });
      it.receive({ type: "run", generations: 1 });
      await until(() => of("paused").length === 1);
      it.receive({ type: "helpers", ports: [helperPort({ lose: true })] });
      it.receive({ type: "run", generations: 1 });
      await until(() => of("paused").length === 2);
      return { posted, paused: of("paused"), last: of("generation").at(-1)!.stats };
    }

    const observed = await run((candidate) => {
      finalists = keepFinalist(finalists, candidate, 5);
    });
    expect(observed.last.reverted).toBe(1);
    expect(finalists.map(({ generation, wins }) => [generation, wins])).toEqual([[1, 3], [2, 0]]);
    expect(finalists[0]!.slots).toEqual(observed.paused[1]!.slots);
    expect(finalists[1]!.slots).not.toEqual(observed.paused[1]!.slots);
    expect(observed.posted).toEqual((await run()).posted);
  });

  it("trains as the evolution does here, its battles shared between its workers, each map loaded once", async () => {
    const { lead: it, loads, until, of } = lead();
    const ports = [helperPort(), helperPort(), helperPort()];
    it.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 4 });
    it.receive({ type: "helpers", ports });
    it.receive({ type: "run", generations: 2 });
    await until(() => of("paused").length === 1);
    expect(of("paused")[0]!.finished).toBe(true);
    expect(of("generation").map((message) => message.stats.generation)).toEqual([1, 2]);
    expect(ports.every((port) => port.played > 0)).toBe(true);
    // the training maps (1 to 3) and the evaluation's (101 to 103), each loaded once, against the built-in AI
    expect(new Set(loads).size).toBe(loads.length);
    expect(loads.every((key) => key.endsWith(":easy"))).toBe(true);
    expect(loads).toEqual(expect.arrayContaining(["101:easy", "102:easy", "103:easy"]));
    // a worker is sent a map once, however many battles it plays there
    for (const port of ports) expect(port.mapsSent).toBe(port.maps.size);

    const here = createPopulation(config, DEFAULT_REWARDS, { seed: 4, layout: ARMATA_LAYOUT });
    const expected = [1, 2].map(() => {
      const plan = planGeneration(here);
      const meanReward = applyGeneration(here, plan, plan.jobs.map(fakeResult));
      const evaluation = summarizeEvaluation(here, evaluationJobs(here).map(fakeResult));
      // every map won: each evaluation as good as the best, the best now
      return { generation: here.generation, meanReward, ...evaluation, best: { generation: here.generation, wins: evaluation.wins, maps: evaluation.maps }, ms: 0 };
    });
    expect(of("generation").map((message) => message.stats)).toEqual(expected);
    expect(of("paused")[0]!.slots).toEqual(saveSlots(here.slots));
  });

  it("judges every evalEvery generations, and a run's first and last; those between show the last evaluation", async () => {
    const { lead: it, until, of } = lead();
    it.receive({ type: "init", epoch: 1, config: { ...config, evalEvery: 3 }, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 4 });
    it.receive({ type: "helpers", ports: [helperPort(), helperPort()] });
    it.receive({ type: "run", generations: 5 });
    await until(() => of("paused").length === 1);
    expect(of("generation").map((message) => message.stats.judged)).toEqual([undefined, 1, undefined, 3, undefined]);
  });

  it("says when an evaluation beats the best, with its networks, and keeps the best it's started with", async () => {
    const { lead: it, until, of } = lead();
    it.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 4 });
    it.receive({ type: "helpers", ports: [helperPort(), helperPort()] });
    it.receive({ type: "run", generations: 1 });
    await until(() => of("paused").length === 1);
    const best = of("best")[0]!.best;
    expect(best).toMatchObject({ generation: 1, wins: 3, maps: 3 });
    expect(best.slots).toEqual(of("paused")[0]!.slots);

    // the page starts it again (a reload) from other networks and the best it kept: they lose every map now
    it.receive({ type: "init", epoch: 2, config: { ...config, keepBest: true }, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 1, seed: 9, best });
    it.receive({ type: "helpers", ports: [helperPort({ lose: true }), helperPort({ lose: true })] });
    it.receive({ type: "run", generations: 1 });
    await until(() => of("paused").length === 2);
    const stats = of("generation").at(-1)!.stats;
    expect(stats).toMatchObject({ generation: 2, wins: 0, best: { generation: 1, wins: 3, maps: 3 }, reverted: 1 });
    expect(of("best")).toHaveLength(1);
    // back to the best kept: their weights
    expect(of("paused")[1]!.slots).toEqual(best.slots);
  });

  it("judges the next generation afresh when the evaluation changes", async () => {
    let finalists: SavedBest[] = [];
    const { lead: it, until, of } = lead(undefined, (candidate) => {
      finalists = keepFinalist(finalists, candidate, 5);
    });
    const every = { ...config, evalEvery: 10 };
    it.receive({ type: "init", epoch: 1, config: every, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 4 });
    it.receive({ type: "helpers", ports: [helperPort(), helperPort()] });
    it.receive({ type: "run", generations: 1 });
    await until(() => of("paused").length === 1);
    it.receive({ type: "tune", config: { ...every, evalMaps: 2 }, rewards: DEFAULT_REWARDS });
    it.receive({ type: "run", generations: 2 });
    await until(() => of("paused").length === 2);
    const stats = of("generation").map((message) => message.stats);
    expect(stats.map((each) => each.judged)).toEqual([undefined, undefined, undefined]);
    expect(stats.map((each) => each.maps)).toEqual([3, 2, 2]);
    expect(finalists.map(({ generation, maps }) => [generation, maps])).toEqual([[3, 2], [2, 2]]);
  });

  it("judges the next generation afresh when the armies change (#947: each seed's map is another army's)", async () => {
    const { lead: it, until, of } = lead();
    const every = { ...config, evalEvery: 10 };
    it.receive({ type: "init", epoch: 1, config: every, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 4 });
    it.receive({ type: "helpers", ports: [helperPort(), helperPort()] });
    it.receive({ type: "run", generations: 1 });
    await until(() => of("paused").length === 1);
    it.receive({ type: "tune", config: { ...every, armies: ["us", "europe"] }, rewards: DEFAULT_REWARDS });
    it.receive({ type: "run", generations: 2 });
    await until(() => of("paused").length === 2);
    // none shows generation 1's wins, measured on US maps alone
    expect(of("generation").map((message) => message.stats.judged)).toEqual([undefined, undefined, undefined]);
  });

  it("keeps its evaluation and its best across a change of rewards (#930: the standoff's are no part of what's judged)", async () => {
    const { lead: it, until, of } = lead();
    const every = { ...config, evalEvery: 10 };
    // the rewards a training kept from before the standoff, then a new training's
    const before = { ...DEFAULT_REWARDS, steady: 0.5, exposed: 0, fire: 0, byKind: {} };
    it.receive({ type: "init", epoch: 1, config: every, rewards: before, slots: null, keep: false, generation: 0, seed: 4 });
    it.receive({ type: "helpers", ports: [helperPort(), helperPort()] });
    it.receive({ type: "run", generations: 1 });
    await until(() => of("paused").length === 1);
    it.receive({ type: "tune", config: every, rewards: DEFAULT_REWARDS });
    it.receive({ type: "run", generations: 2 });
    await until(() => of("paused").length === 2);
    // generation 2 shows generation 1's evaluation (another evaluation would judge it afresh), the run's last its own
    expect(of("generation").map((message) => message.stats.judged)).toEqual([undefined, 1, undefined]);
    // a best kept under the old rewards is the best under the new: networks that lose go back to it
    const best = of("best")[0]!.best;
    it.receive({ type: "init", epoch: 2, config: { ...config, keepBest: true }, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 3, seed: 9, best });
    it.receive({ type: "helpers", ports: [helperPort({ lose: true }), helperPort({ lose: true })] });
    it.receive({ type: "run", generations: 1 });
    await until(() => of("paused").length === 3);
    expect(of("generation").at(-1)!.stats).toMatchObject({ wins: 0, best: { generation: best.generation }, reverted: best.generation });
  });

  it("lays its networks out for Armata: one per kind, then the commander", () => {
    const { lead: it, of } = lead();
    it.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 3, seed: 1 });
    expect(of("networks").at(-1)!.slots.map((slot) => slot.kind)).toEqual([...ARMATA_KINDS.map(() => "reserve"), "commander"]);
  });

  it("plays self-play's battles on a duel's maps", async () => {
    const { lead: it, loads, until, of } = lead();
    it.receive({ type: "init", epoch: 1, config: { ...config, opponent: "self" }, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 2 });
    it.receive({ type: "helpers", ports: [helperPort(), helperPort()] });
    it.receive({ type: "run", generations: 1 });
    await until(() => of("paused").length === 1);
    // training against its own copy: duels; the evaluation stays against the built-in AI
    expect(loads.filter((key) => key.endsWith(":duel")).length).toBeGreaterThan(0);
    expect(loads).toEqual(expect.arrayContaining(["101:easy"]));
  });

  it("stops at pause once the generation under way is in, and says so", async () => {
    const { lead: it, until, of } = lead();
    it.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 1 });
    it.receive({ type: "helpers", ports: [helperPort(), helperPort()] });
    it.receive({ type: "run", generations: null });
    await until(() => of("generation").length >= 1);
    it.receive({ type: "pause" });
    await until(() => of("paused").length === 1);
    const count = of("generation").length;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(of("generation")).toHaveLength(count);
    expect(of("paused")[0]).toMatchObject({ finished: false, generation: count });
  });

  it("hands a battle under way to the new workers when they're replaced (and sends them its map)", async () => {
    const { lead: it, until, of } = lead();
    it.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 1 });
    const stuck = helperPort({ stall: true });
    it.receive({ type: "helpers", ports: [stuck] });
    it.receive({ type: "run", generations: 1 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(of("generation")).toHaveLength(0);
    it.receive({ type: "helpers", ports: [helperPort(), helperPort()] });
    await until(() => of("paused").length === 1);
    expect(stuck.closed).toBe(true);
    expect(of("generation")).toHaveLength(1);
  });

  it("stops with the reason when a battle fails, a map can't be had, or there's no worker", async () => {
    const { lead: it, until, of } = lead();
    it.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 1 });
    it.receive({ type: "run", generations: null });
    await until(() => of("error").length === 1);
    expect(of("error")[0]!.message).toMatch(/No battle worker/);
    it.receive({ type: "helpers", ports: [helperPort({ fail: "out of memory" })] });
    it.receive({ type: "run", generations: null });
    await until(() => of("error").length === 2);
    expect(of("error")[1]!.message).toBe("out of memory");

    const noMaps = lead(async () => {
      throw new Error("The server has no Armata simulation");
    });
    noMaps.lead.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 1 });
    noMaps.lead.receive({ type: "helpers", ports: [helperPort()] });
    noMaps.lead.receive({ type: "run", generations: 1 });
    await noMaps.until(() => noMaps.of("error").length === 1);
    expect(noMaps.of("error")[0]!.message).toMatch(/couldn't be had: The server has no Armata simulation/);
  });
});

describe("lite lead's progress (#733: each core on the Training card)", () => {
  it("tells the generation's phase, the battles done and each core's battle as its workers report it", async () => {
    const posted: FromLead[] = [];
    const it = createLead((message) => posted.push(structuredClone(message)), () => Date.now(), async (map) => fakeMap(map));
    // two workers that report 120 s of fighting into their first battle, and never finish it
    const reporting = () => {
      const port: PortLike = {
        onmessage: null,
        postMessage(message) {
          const play = structuredClone(message) as ToArmataWorker;
          if (play.type === "play") setTimeout(() => port.onmessage?.({ data: { type: "progress", id: play.id, fightingS: 120 } } as MessageEvent), 0);
        },
        close() {},
      };
      return port;
    };
    it.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 4 });
    it.receive({ type: "helpers", ports: [reporting(), reporting()] });
    it.receive({ type: "run", generations: 1 });
    const latest = () => posted.filter((message): message is Extract<FromLead, { type: "progress" }> => message.type === "progress").at(-1)?.progress;
    for (let tries = 0; tries < 200 && !latest()?.cores.every((core) => core.fightingS === 120); tries += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(latest()).toMatchObject({ generation: 1, phase: "training", done: 0, total: config.population });
    expect(latest()!.cores).toHaveLength(2);
    for (const core of latest()!.cores) expect(core).toMatchObject({ fightingS: 120, duration: config.duration, played: 0, mapSeed: expect.any(Number) });
    it.receive({ type: "pause" });
  });
});

describe("lite lead's map size (#733)", () => {
  it("asks for the maps of the settings' size, each its own (small: the keys as before)", async () => {
    const { lead: it, loads, until, of } = lead();
    it.receive({ type: "init", epoch: 1, config: { ...config, mapSize: "medium" }, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 4 });
    it.receive({ type: "helpers", ports: [helperPort(), helperPort()] });
    it.receive({ type: "run", generations: 1 });
    await until(() => of("paused").length === 1);
    expect(loads.length).toBeGreaterThan(0);
    expect(loads.every((key) => key.endsWith(":easy:medium"))).toBe(true);
    expect(mapKeyOf({ seed: 7, difficulty: "easy", duel: false })).toBe("7:easy");
    expect(mapKeyOf({ seed: 7, difficulty: "easy", duel: false, size: "small" })).toBe("7:easy");
    expect(mapKeyOf({ seed: 7, difficulty: "easy", duel: true, size: "large" })).toBe("7:duel:large");
    // the lead worker's request asks for that size (the page's client does the same)
    expect(mapQueryOf({ seed: 7, difficulty: "easy", duel: false })).toBe("");
    expect(mapQueryOf({ seed: 7, difficulty: "medium", duel: false, size: "large" })).toBe("?difficulty=medium&size=large");
    expect(mapQueryOf({ seed: 7, difficulty: "hard", duel: true, size: "medium" })).toBe("?duel=1&size=medium");
  });

  it("plays each map in one of the settings' armies, by its seed: the same map, the same army (#945)", async () => {
    const all = { ...config, armies: ["us", "europe", "eastern"] as const };
    expect([0, 1, 2, 3, 4, 5].map((seed) => armyOf({ armies: [...all.armies] }, seed))).toEqual(["us", "europe", "eastern", "us", "europe", "eastern"]);
    expect(armyOf({ armies: ["us"] }, 5)).toBe("us");
    // US (Armata's own) is left out of the map's key and query: the caches' maps until then
    expect(mapOfJob({ ...config, armies: ["us", "europe"] }, { mapSeed: 4 })).not.toHaveProperty("army");
    expect(mapOfJob({ ...config, armies: ["us", "europe"] }, { mapSeed: 5 })).toMatchObject({ army: "europe" });
    expect(mapKeyOf({ seed: 5, difficulty: "hard", duel: false, army: "europe" })).toBe("5:hard:europe");
    expect(mapQueryOf({ seed: 5, difficulty: "hard", duel: true, army: "eastern" })).toBe("?duel=1&army=eastern");
    // a training over the armies asks for each map in its army
    const { lead: it, loads, until, of } = lead();
    it.receive({ type: "init", epoch: 1, config: { ...all, armies: [...all.armies] }, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 4 });
    it.receive({ type: "helpers", ports: [helperPort(), helperPort()] });
    it.receive({ type: "run", generations: 1 });
    await until(() => of("paused").length === 1);
    for (const key of loads) {
      const seed = Number(key.split(":")[0]);
      const army = armyOf({ armies: [...all.armies] }, seed);
      expect(key.endsWith(army === "us" ? ":easy" : `:${army}`)).toBe(true);
    }
  });
});

