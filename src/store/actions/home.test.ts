import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "@/lib/lite/defaults";
import { LITE_SAVE_VERSION, type LiteSave } from "@/schemas/entities/lite";
import { $home, initialHomeState } from "@/store/subjects";
import { handleHomeRecord } from "@/store/handlers/home";
import { APACHE_RULE_SET } from "@/lib/lite/armata/rules";
import {
  countHomeResult,
  loadMyRuleSets,
  myTrainingRuleSets,
  setHomeMyRules,
  downloadHomeBattle,
  loadHomeRecord,
  resetHomeRecord,
  homeBattleEnded,
  homeBattleFrames,
  homeMatchIds,
  loadHomeNetworks,
  loadOwnHomeNetworks,
  loadTrainingBattles,
  nextHomeMatch,
  setHomeDeps,
  setHomeMapSize,
  setHomePick,
  startHomeBattle,
  stopHomeBattle,
  type HomeWorker,
  setHomeFreshMaps,
} from "@/store/actions/home";
import { HOME_FRESH_SEEDS, HOME_MAP_SEEDS } from "@/lib/lite/home-battle";
import type { FromArmataWorker, ToArmataWorker } from "@/lib/lite/armata/protocol";
import type { WatchFrame } from "@/lib/lite/armata/watch";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";

const saveOf = (generation: number): LiteSave => ({
  version: LITE_SAVE_VERSION,
  config: DEFAULT_CONFIG,
  rewards: DEFAULT_REWARDS,
  generation,
  slots: [{ kind: "reserve", params: [1, 2] }],
  history: [],
});
const ids = ["0b6f3c38-6f4a-4b5e-9a39-2a4f4f1e0a01", "0b6f3c38-6f4a-4b5e-9a39-2a4f4f1e0a02", "0b6f3c38-6f4a-4b5e-9a39-2a4f4f1e0a03"];
const networks = ids.map((id, n) => ({ id, name: `G.${n}`, generation: n, hidden: 16, wins: null, maps: null }));

function fakeApi(shown = networks) {
  return {
    home: vi.fn(async () => ({ networks: shown })),
    homeSave: vi.fn(async (id: string) => {
      const network = shown.find((each) => each.id === id)!;
      return { network, save: saveOf(network.generation) };
    }),
  };
}

afterEach(() => {
  stopHomeBattle();
  setHomeDeps(null);
  $home.next(initialHomeState());
});

describe("the hero's count of training battles", () => {
  it("reads every training battle played, and keeps the last read when the server can't say", async () => {
    const total = vi.fn().mockResolvedValueOnce({ total: 1_234_567 }).mockRejectedValueOnce(new Error("down"));
    setHomeDeps({ battlesApi: () => ({ total }) });
    expect($home.getValue().trainingBattles).toBeNull();
    await loadTrainingBattles();
    expect($home.getValue().trainingBattles).toBe(1_234_567);
    await loadTrainingBattles();
    expect($home.getValue().trainingBattles).toBe(1_234_567);
  });
});

describe("the home page's battle networks (#667, #669)", () => {
  it("lists the saves shown on the home page once", async () => {
    const api = fakeApi();
    setHomeDeps({ api: () => api });
    const loading = loadHomeNetworks();
    expect($home.getValue().status).toBe("loading");
    await loading;
    await loadHomeNetworks();
    expect(api.home).toHaveBeenCalledTimes(1);
    expect($home.getValue()).toMatchObject({ status: "ready", networks });
  });

  it("plays the rules when the list can't be read", async () => {
    setHomeDeps({
      api: () => ({
        ...fakeApi(),
        home: async () => {
          throw new Error("offline");
        },
      }),
    });
    await loadHomeNetworks();
    expect($home.getValue()).toMatchObject({ status: "failed", networks: [] });
    expect(await nextHomeMatch()).toEqual({ blue: null, red: null });
  });

  it("picks two different saves at random, the rules where there aren't enough", () => {
    const pick = { blue: "random", red: "random" } as const;
    const first = () => 0;
    expect(homeMatchIds({ networks, pick }, first)).toEqual({ blue: ids[0], red: ids[1] });
    const last = () => 0.999;
    expect(homeMatchIds({ networks, pick }, last)).toEqual({ blue: ids[2], red: ids[1] });
    for (let n = 0; n < 50; n += 1) {
      const match = homeMatchIds({ networks, pick }, Math.random);
      expect(match.blue).not.toBe(match.red);
    }
    expect(homeMatchIds({ networks: networks.slice(0, 1), pick }, first)).toEqual({ blue: ids[0], red: null });
    expect(homeMatchIds({ networks: [], pick }, first)).toEqual({ blue: null, red: null });
  });

  it("plays what the visitor picked: a save, the rules, a random one never the other side's", () => {
    expect(homeMatchIds({ networks, pick: { blue: "random", red: ids[0]! } }, () => 0)).toEqual({ blue: ids[1], red: ids[0] });
    expect(homeMatchIds({ networks, pick: { blue: "rules", red: "random" } }, () => 0)).toEqual({ blue: null, red: ids[0] });
    expect(homeMatchIds({ networks, pick: { blue: ids[2]!, red: "rules" } }, () => 0)).toEqual({ blue: ids[2], red: null });
    // a save no longer shown: random
    expect(homeMatchIds({ networks: networks.slice(1), pick: { blue: ids[0]!, red: "rules" } }, () => 0)).toEqual({ blue: ids[1], red: null });
  });

  it("never lets both sides pick the same save", () => {
    setHomePick("blue", ids[0]!);
    setHomePick("red", ids[0]!);
    expect($home.getValue().pick).toEqual({ blue: "random", red: ids[0] });
    setHomePick("blue", "rules");
    setHomePick("red", "rules");
    expect($home.getValue().pick).toEqual({ blue: "rules", red: "rules" });
  });

  it("reads a save's networks when it first plays, once, and the rules where one can't be read", async () => {
    const api = fakeApi();
    setHomeDeps({ api: () => api, random: () => 0 });
    await loadHomeNetworks();
    expect(await nextHomeMatch()).toEqual({ blue: { name: "G.0", save: saveOf(0) }, red: { name: "G.1", save: saveOf(1) } });
    await nextHomeMatch();
    expect(api.homeSave).toHaveBeenCalledTimes(2);

    api.homeSave.mockRejectedValueOnce(new Error("offline"));
    setHomePick("blue", ids[2]!);
    expect((await nextHomeMatch()).blue).toBeNull();
    // read again next time
    expect((await nextHomeMatch()).blue).toEqual({ name: "G.2", save: saveOf(2) });
  });
});

/** A battle worker, faked: it keeps what it's told; `answer` plays its part. */
class FakeWorker implements HomeWorker {
  told: ToArmataWorker[] = [];
  terminated = false;
  onmessage: ((event: MessageEvent<FromArmataWorker>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage(message: ToArmataWorker) {
    this.told.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  answer(message: FromArmataWorker) {
    this.onmessage?.({ data: message } as MessageEvent<FromArmataWorker>);
  }
}

const fakeMapSource = (seed: number): WasmMapSource => ({ key: String(seed), side: "blue", player: "blue-1", scenario: "{}", replay: "[]", tick: 0, briefing: {} });
const frameAt = (fightingS: number, notes: { blue?: string; red?: string } = {}) =>
  ({
    tick: fightingS * 30,
    timeS: fightingS + 60,
    fightingS,
    phase: "active",
    units: [],
    holders: {},
    scores: { blue: 1, red: 0 },
    result: null,
    kills: [],
    sides: {
      blue: { notes: notes.blue ? [{ timeS: fightingS, lines: [{ tag: "zone", kind: "tank", text: notes.blue, reasons: [] }] }] : [] },
      red: { notes: notes.red ? [{ timeS: fightingS, lines: [{ tag: "buy", kind: "tank", text: notes.red, reasons: [] }] }] : [] },
    },
    ledgers: {},
  }) as unknown as WatchFrame;

describe("the home page's battle on screen (#733; #945: Armata's engine in the visitor's browser)", () => {
  async function started(shown = networks) {
    const worker = new FakeWorker();
    const maps: { seed: number; duel: boolean; size: string }[] = [];
    setHomeDeps({
      api: () => fakeApi(shown),
      random: () => 0,
      spawnWorker: () => worker,
      loadMap: async (seed, duel, size) => {
        maps.push({ seed, duel, size });
        return fakeMapSource(seed);
      },
    });
    await startHomeBattle();
    return { worker, maps };
  }
  const watchOf = (worker: FakeWorker) => worker.told.filter((message): message is Extract<ToArmataWorker, { type: "watch" }> => message.type === "watch").at(-1)!;

  it("plays two saves shown against each other on Armata's engine, on a duel's map of the size chosen", async () => {
    const { worker, maps } = await started();
    const watch = watchOf(worker);
    expect(watch.config).toMatchObject({ mapSize: "small" });
    expect(watch.config).not.toHaveProperty("sim");
    expect(watch.job.rivals).not.toBeNull();
    expect(maps).toEqual([{ seed: watch.job.mapSeed, duel: true, size: "small" }]);
    expect($home.getValue().battle).toMatchObject({ id: watch.id, west: "G.0", east: "G.1", loading: "engine", mapSeed: watch.job.mapSeed });
  });

  it("plays a brand-new map each battle by default, the home page's own maps once that's unticked (#945)", async () => {
    expect($home.getValue().freshMaps).toBe(true);
    const { maps } = await started();
    expect(maps.at(-1)!.seed).toBe(HOME_FRESH_SEEDS.first);
    setHomeFreshMaps(false);
    await startHomeBattle();
    expect((HOME_MAP_SEEDS as readonly number[]).includes(maps.at(-1)!.seed)).toBe(true);
    setHomeFreshMaps(true);
  });

  it("plays Armata's AI East when only one save is shown, or East is asked to be the AI", async () => {
    const { worker, maps } = await started(networks.slice(0, 1));
    expect(watchOf(worker).job.rivals).toBeNull();
    expect(maps.at(-1)!.duel).toBe(false);
    expect($home.getValue().battle).toMatchObject({ west: "G.0", east: null });
  });

  it("follows the battle as it's played (its frames, each side's commander), then plays the next once its replay ends", async () => {
    const { worker } = await started();
    const id = watchOf(worker).id;
    worker.answer({ type: "scene", id, scene: { size: [1800, 1800], roads: [], forests: [], buildings: [], objectives: [], entries: [], sides: ["blue", "red"], kinds: {} } });
    worker.answer({ type: "frames", id, frames: [frameAt(0), frameAt(5, { blue: "Tanks to the middle zone", red: "Orders a tank" })] });
    worker.answer({ type: "watched", id, result: {} as never });
    expect(homeBattleFrames()).toHaveLength(2);
    const battle = $home.getValue().battle;
    expect(battle).toMatchObject({ ready: true, frames: 2, over: true, loading: null });
    expect(battle.notes.blue.map((note) => note.lines[0]!.text)).toEqual(["Tanks to the middle zone"]);
    expect(battle.notes.red.map((note) => note.lines[0]!.text)).toEqual(["Orders a tank"]);
    // news of another battle is dropped
    worker.answer({ type: "frames", id: id + 99, frames: [frameAt(9)] });
    expect(homeBattleFrames()).toHaveLength(2);
    homeBattleEnded(id);
    await vi.waitFor(() => expect(watchOf(worker).id).toBeGreaterThan(id));
    expect(worker.told.some((message) => message.type === "unwatch" && message.id === id)).toBe(true);
  });

  it("hands the battle on screen over as a file: its map, its frames so far, the kills, both commanders' words (#945)", async () => {
    const { worker } = await started();
    const files: { name: string; text: string }[] = [];
    setHomeDeps({ download: (name, text) => files.push({ name, text }) });
    // nothing to give before the map has come
    expect(downloadHomeBattle()).toBe(false);
    const id = watchOf(worker).id;
    worker.answer({ type: "scene", id, scene: { size: [1800, 1800], roads: [], forests: [], buildings: [], objectives: [], entries: [], sides: ["blue", "red"], kinds: {} } });
    worker.answer({ type: "frames", id, frames: [frameAt(0), frameAt(5, { blue: "Tanks to the middle zone" })] });
    expect(downloadHomeBattle()).toBe(true);
    expect(files).toHaveLength(1);
    expect(files[0]!.name).toMatch(/^armata-battle-map\d+-\d+\.json$/);
    const data = JSON.parse(files[0]!.text);
    expect(data).toMatchObject({ format: "armata-home-battle", version: 1, west: "G.0", east: "G.1", over: false, fightingS: 5, scene: { size: [1800, 1800] } });
    expect(data.frames).toHaveLength(2);
    expect(data.notes.blue[0].lines[0].text).toBe("Tanks to the middle zone");
  });

  it("counts each battle watched to the end for West or East, keeps the tally in the browser, and resets it (#945)", async () => {
    const { worker } = await started();
    const kept = new Map<string, string>();
    setHomeDeps({ storage: () => ({ getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value) }) });
    resetHomeRecord();
    const id = watchOf(worker).id;
    worker.answer({ type: "watched", id, result: { outcome: "won" } as never });
    // played by the engine, not yet watched: not counted until its replay ends
    expect($home.getValue().record).toEqual({ west: 0, east: 0, draws: 0 });
    homeBattleEnded(id);
    expect($home.getValue().record).toEqual({ west: 1, east: 0, draws: 0 });
    countHomeResult("lost");
    countHomeResult("won");
    countHomeResult("draw");
    expect($home.getValue().record).toEqual({ west: 2, east: 1, draws: 1 });
    // another tab counted meanwhile: added to, not overwritten
    kept.set("armata.home.record", JSON.stringify({ west: 5, east: 1, draws: 1 }));
    countHomeResult("won");
    expect($home.getValue().record).toEqual({ west: 6, east: 1, draws: 1 });
    kept.set("armata.home.record", JSON.stringify({ west: 2, east: 1, draws: 1 }));
    // a page opened again reads it back
    handleHomeRecord({ west: 0, east: 0, draws: 0 });
    loadHomeRecord();
    expect($home.getValue().record).toEqual({ west: 2, east: 1, draws: 1 });
    // what isn't a tally is none
    kept.set("armata.home.record", "{not json");
    handleHomeRecord({ west: 0, east: 0, draws: 0 });
    loadHomeRecord();
    expect($home.getValue().record).toEqual({ west: 0, east: 0, draws: 0 });
    resetHomeRecord();
  });

  it("plays the visitor's own rule sets for West when asked, theirs first (#945)", async () => {
    const worker = new FakeWorker();
    const kept = new Map([["armata_lite", JSON.stringify({ config: { ruleSets: [APACHE_RULE_SET] } })]]);
    setHomeDeps({
      api: () => fakeApi(networks),
      random: () => 0,
      spawnWorker: () => worker,
      loadMap: async (seed) => fakeMapSource(seed),
      storage: () => ({ getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value) }),
    });
    loadMyRuleSets();
    expect($home.getValue().myRuleSets).toEqual(["Apache"]);
    await startHomeBattle();
    expect(watchOf(worker).config.ruleSets ?? []).toEqual([]);
    setHomeMyRules(true);
    await vi.waitFor(() => expect(watchOf(worker).config.ruleSets).toEqual([APACHE_RULE_SET]));
    expect($home.getValue().battle.west).toBe("G.0 + my rules (Apache)");
    // none kept (or unreadable): nothing to play
    kept.set("armata_lite", "{broken");
    expect(myTrainingRuleSets()).toEqual([]);
    setHomeMyRules(false);
  });

  it("plays the next on the map size the visitor picks", async () => {
    const { worker, maps } = await started();
    setHomeMapSize("large");
    await vi.waitFor(() => expect(maps.at(-1)!.size).toBe("large"));
    await vi.waitFor(() => expect(watchOf(worker).config.mapSize).toBe("large"));
  });

  it("starts nothing when a size or a side is picked with no battle on screen (the section off screen)", async () => {
    const spawned: FakeWorker[] = [];
    const loads: number[] = [];
    setHomeDeps({ api: () => fakeApi(), random: () => 0, spawnWorker: () => (spawned.push(new FakeWorker()), spawned.at(-1)!), loadMap: async (seed) => (loads.push(seed), fakeMapSource(seed)) });
    setHomeMapSize("medium");
    setHomePick("blue", ids[1]!);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(spawned).toHaveLength(0);
    expect(loads).toHaveLength(0);
    // the size waits for the next battle
    expect($home.getValue().mapSize).toBe("medium");
  });
});

describe("the home page's battle with the visitor's own saves (#733)", () => {
  const own = [
    { id: "0b6f3c38-6f4a-4b5e-9a39-2a4f4f1e0b01", name: "Mine A", generation: 40, version: LITE_SAVE_VERSION },
    { id: "0b6f3c38-6f4a-4b5e-9a39-2a4f4f1e0b02", name: "Mine B", generation: 50, version: LITE_SAVE_VERSION },
    // lite's own simulator's: nothing plays it now
    { id: "0b6f3c38-6f4a-4b5e-9a39-2a4f4f1e0b03", name: "Old tiny", generation: 9, version: 3 },
  ];
  const ownApi = () => ({
    list: vi.fn(async () => ({ networks: own.map((each) => ({ ...each, hidden: 16, units: 10, wins: null, maps: null, createdAt: new Date(0).toISOString(), home: false, exposed: false })) })),
    load: vi.fn(async (id: string) => ({ network: {} as never, save: saveOf(own.find((each) => each.id === id)!.generation) })),
  });

  it("lists a signed-in visitor's saves of Armata's battles to pick from (signed out: none)", async () => {
    setHomeDeps({ ownApi });
    await loadOwnHomeNetworks();
    expect($home.getValue().own.map((each) => each.name)).toEqual(["Mine A", "Mine B"]);
    // signed out since: read anew, none (and nothing of theirs left to play)
    setHomeDeps({ ownApi: () => ({ list: async () => Promise.reject(new Error("401")), load: async () => Promise.reject(new Error("401")) }) });
    await loadOwnHomeNetworks(true);
    expect($home.getValue().own).toEqual([]);
  });

  it("plays two of them against each other, picked or at random (none shown on the home page)", async () => {
    const api = ownApi();
    const worker = new FakeWorker();
    setHomeDeps({ api: () => fakeApi([]), ownApi: () => api, random: () => 0, spawnWorker: () => worker, loadMap: async (seed) => fakeMapSource(seed) });
    await startHomeBattle();
    // at random: two of the visitor's own
    expect($home.getValue().battle).toMatchObject({ west: "Mine A", east: "Mine B" });
    expect(api.load).toHaveBeenCalledWith(own[0]!.id);
    setHomePick("blue", `own:${own[1]!.id}`);
    setHomePick("red", "rules");
    await vi.waitFor(() => expect($home.getValue().battle).toMatchObject({ west: "Mine B", east: null }));
  });
});

describe("a visitor's save also shown on the home page (#733)", () => {
  it("counts once: never against itself", () => {
    const shown = [{ id: ids[0]!, name: "Both", generation: 1, hidden: 16, wins: null, maps: null }];
    const state = { networks: shown, own: [{ id: ids[0]!, name: "Both", generation: 1 }], pick: { blue: "random", red: "random" } as const };
    // the pool: the shown one, and nothing else (its own twin left out)
    expect(homeMatchIds(state, () => 0)).toEqual({ blue: ids[0], red: null });
  });
});

