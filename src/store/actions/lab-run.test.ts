import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { $lab, initialLabState } from "@/store/subjects";
import {
  CORES_KEY,
  laneBatcher,
  clearRunNote,
  defaultCoresToUse,
  forgetGameFiles,
  leaveTraining,
  leavingAfterGeneration,
  mapOf,
  maxCoresToUse,
  readLabCores,
  setCoresToUse,
  setLabRunDeps,
  trainHere,
} from "@/store/actions/lab-run";
import { mapKey } from "@/lib/armata/sim/maps";
import { labMapsApiClient, trainingsApiClient } from "@/services/client/tnn-api-client";
import { ApiError } from "@/services/client/base-api-client";
import { TrainingConfigSchema, type PublicTraining, type TrainingReport } from "@/schemas/entities/tnn";
import type { WorkerLike } from "@/lib/armata/lab/pool";
import type { FromWorker, ToWorker } from "@/lib/armata/lab/protocol";
import type { EpisodeResult } from "@/lib/armata/sim/episode";

const T1 = "11111111-1111-4111-8111-111111111111";
const LEASE = "44444444-4444-4444-8444-444444444444";
const config = TrainingConfigSchema.parse({ hidden: 0, pop: 2, maps: 1, generations: 1, mapPool: ["1"], examMaps: ["9"], parallel: 4, difficulty: "hard", version: 3 });

const training = (overrides: Partial<PublicTraining> = {}): PublicTraining => ({
  id: T1,
  name: "Here",
  status: "running",
  runner: "browser",
  leaseUntil: "2026-12-04T10:02:00.000Z",
  config,
  fromNetworkId: null,
  generation: 0,
  best: null,
  history: [],
  progress: null,
  error: null,
  networkIds: [],
  createdAt: "2026-12-04T10:00:00.000Z",
  startedAt: null,
  finishedAt: null,
  updatedAt: "2026-12-04T10:00:00.000Z",
  ...overrides,
});

const won = { ticks: 4000, timeS: 133, finished: true, result: "won", scores: { us: 40, them: 0 }, held: { us: 3, them: 0 }, own: 9, enemies: 0, decisions: 7, refused: 0, ms: 5400 } as EpisodeResult;

/** A browser's localStorage. */
function fakeStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return { items, storage: { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) } };
}

/** Workers that load at once and win every game they're given (or never answer: `silent`). */
function fakeWorkers({ silent = false } = {}) {
  const workers: { received: ToWorker[]; terminated: boolean; answer: () => void }[] = [];
  const spawn = (): WorkerLike => {
    const record = { received: [] as ToWorker[], terminated: false, answer: () => {} };
    workers.push(record);
    const worker: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(message) {
        record.received.push(message);
        if (message.type === "watch") return;
        const answer: FromWorker = message.type === "init" ? { type: "ready", ms: 3 } : { type: "result", id: message.id, result: won };
        const send = () => worker.onmessage?.({ data: answer } as MessageEvent<FromWorker>);
        if (silent && message.type === "game")
          record.answer = () => {
            record.answer = () => {};
            send();
          };
        else queueMicrotask(send);
      },
      terminate() {
        record.terminated = true;
      },
    };
    return worker;
  };
  return { workers, spawn };
}

const map = (seed: string, difficulty?: string) => ({ map: { key: mapKey({ map: { seed }, difficulty }), side: "blue", player: "blue-1", scenario: "{}", replay: "{}", tick: 0, briefing: {} } });

describe("lab-run actions (training in this browser)", () => {
  let reports: TrainingReport[];

  beforeEach(() => {
    $lab.next(initialLabState());
    $lab.getValue().trainings = [training({ status: "queued", leaseUntil: null })];
    vi.restoreAllMocks();
    reports = [];
    vi.spyOn(trainingsApiClient, "claim").mockResolvedValue({
      training: training(),
      run: { leaseId: LEASE, leaseUntil: "2026-12-04T10:02:00.000Z", config, state: null, from: null },
    });
    vi.spyOn(trainingsApiClient, "report").mockImplementation(async (_id, report) => {
      reports.push(report);
      return { status: report.op === "end" ? report.status : report.op === "release" ? "queued" : "running", leaseUntil: null };
    });
    vi.spyOn(trainingsApiClient, "list").mockResolvedValue({ trainings: [training({ status: "finished", generation: 1 })], serverTraining: true });
  });
  afterEach(() => setLabRunDeps(null));

  it("trains on half the cores until told otherwise, on 1 to all of them (16 at most), remembered by the browser", () => {
    expect([defaultCoresToUse(1), defaultCoresToUse(2), defaultCoresToUse(8), defaultCoresToUse(64)]).toEqual([1, 1, 4, 16]);
    expect([maxCoresToUse(1), maxCoresToUse(8), maxCoresToUse(64)]).toEqual([1, 8, 16]);

    const { items, storage } = fakeStorage();
    setLabRunDeps({ cores: () => 8, storage: () => storage });
    readLabCores();
    expect($lab.getValue()).toMatchObject({ cores: 8, coresToUse: 4 });
    setCoresToUse(6);
    expect(items.get(CORES_KEY)).toBe("6");
    setCoresToUse(40);
    expect($lab.getValue().coresToUse).toBe(8);
    setCoresToUse(0);
    expect($lab.getValue().coresToUse).toBe(1);

    // remembered, but never more than this computer has; a broken value is ignored
    setLabRunDeps({ cores: () => 4, storage: () => fakeStorage({ [CORES_KEY]: "6" }).storage });
    readLabCores();
    expect($lab.getValue().coresToUse).toBe(4);
    setLabRunDeps({ cores: () => 4, storage: () => fakeStorage({ [CORES_KEY]: "lots" }).storage });
    readLabCores();
    expect($lab.getValue().coresToUse).toBe(2);
  });

  it("hands the cores' news over together, at most every half second, the latest per core", () => {
    vi.useFakeTimers();
    try {
      const applied: [number, unknown][][] = [];
      const lanes = laneBatcher((updates) => applied.push(updates), 500);
      const playing = (timeS: number) => ({ state: "playing" as const, seed: "1", timeS, maxS: 1860, us: 0, them: 0, games: 0 });
      lanes.push(0, playing(5));
      lanes.push(1, playing(5));
      lanes.push(0, playing(10));
      expect(applied).toEqual([]);
      vi.advanceTimersByTime(500);
      expect(applied).toEqual([[[0, playing(10)], [1, playing(5)]]]);
      lanes.push(1, null);
      lanes.cancel();
      vi.advanceTimersByTime(1000);
      expect(applied).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("claims the training, plays its games in workers, and saves its generation and its end under the lease", async () => {
    const { workers, spawn } = fakeWorkers();
    setLabRunDeps({
      spawn,
      cores: () => 4,
      storage: () => null,
      findEngine: async () => ({ glue: "https://g.test/assets/module-a.js", wasm: "https://g.test/assets/game_wasm_bg-Z.wasm" }),
    });
    const maps = vi.spyOn(labMapsApiClient, "map").mockImplementation(async (seed, difficulty) => map(seed, difficulty));

    await trainHere(T1);

    // 2 variations on map 1, then the exam on map 9; two workers (half of 4 cores; not the training's `parallel`)
    expect(workers).toHaveLength(2);
    expect(workers.every((worker) => worker.terminated)).toBe(true);
    expect(maps.mock.calls.map(([seed, difficulty]) => `${seed} ${difficulty}`).sort()).toEqual(["1 hard", "9 hard"]);
    const games = workers.flatMap((worker) => worker.received.filter((message) => message.type === "game"));
    expect(games).toHaveLength(3);
    expect(games.every((game) => game.job.difficulty === "hard" && game.job.version === 3)).toBe(true);

    const ops = reports.map((report) => report.op);
    expect(ops[0]).toBe("start");
    expect(ops).toContain("generation");
    expect(ops.at(-1)).toBe("end");
    expect(reports.every((report) => report.leaseId === LEASE)).toBe(true);
    const generation = reports.find((report) => report.op === "generation");
    expect(generation).toMatchObject({ state: { gen: 1 }, line: { gen: 1, exam: { games: 1, wins: 1 } } });
    expect(reports.at(-1)).toMatchObject({ op: "end", status: "finished" });

    expect($lab.getValue().run).toMatchObject({ trainingId: T1, phase: "ended", message: "Finished", failed: false, games: 3, workers: 2, engine: "game_wasm_bg-Z.wasm" });
    expect($lab.getValue().trainings[0]).toMatchObject({ status: "finished" });
    clearRunNote();
    expect($lab.getValue().run).toBeNull();
  });

  it("lets the training go when the person leaves: the games are cut, it goes back to waiting", async () => {
    const { workers, spawn } = fakeWorkers({ silent: true });
    setLabRunDeps({ spawn, cores: () => 8, storage: () => null, findEngine: async () => ({ glue: "g", wasm: "w/e.wasm" }) });
    vi.spyOn(labMapsApiClient, "map").mockImplementation(async (seed, difficulty) => map(seed, difficulty));

    const running = trainHere(T1);
    await vi.waitFor(() => expect(workers.some((worker) => worker.received.some((message) => message.type === "game"))).toBe(true));
    await trainHere(T1);
    expect($lab.getValue().error).toMatch(/already training/);

    leaveTraining();
    await running;
    expect(workers.every((worker) => worker.terminated)).toBe(true);
    expect(reports.at(-1)).toMatchObject({ op: "release", leaseId: LEASE });
    expect($lab.getValue().run).toMatchObject({ phase: "ended", failed: false, message: expect.stringMatching(/waits for a browser/) });
  });

  it("leaves once the generation under way is saved when asked to (the bridge's reload): nothing played is lost", async () => {
    vi.spyOn(trainingsApiClient, "claim").mockResolvedValue({
      training: training(),
      run: { leaseId: LEASE, leaseUntil: "2026-12-04T10:02:00.000Z", config: { ...config, generations: 3 }, state: null, from: null },
    });
    const { workers, spawn } = fakeWorkers({ silent: true });
    setLabRunDeps({ spawn, cores: () => 4, storage: () => null, findEngine: async () => ({ glue: "g", wasm: "w/e.wasm" }) });
    vi.spyOn(labMapsApiClient, "map").mockImplementation(async (seed, difficulty) => map(seed, difficulty));

    const running = trainHere(T1);
    await vi.waitFor(() => expect(workers.some((worker) => worker.received.some((message) => message.type === "game"))).toBe(true));
    leaveTraining({ afterGeneration: true });
    expect(leavingAfterGeneration()).toBe(true);
    // the generation's games go on to its end
    await vi.waitFor(() => {
      for (const worker of workers) worker.answer();
      expect(reports.some((report) => report.op === "generation")).toBe(true);
    });
    await running;
    expect(reports.filter((report) => report.op === "generation")).toHaveLength(1);
    expect(reports.at(-1)).toMatchObject({ op: "release", leaseId: LEASE });
    expect($lab.getValue().run).toMatchObject({ phase: "ended", failed: false, message: expect.stringMatching(/waits for a browser/) });
    expect(leavingAfterGeneration()).toBe(false);
  });

  it("follows a new choice of cores while it trains: a second game starts at once", async () => {
    const { workers, spawn } = fakeWorkers({ silent: true });
    setLabRunDeps({ spawn, cores: () => 4, storage: () => fakeStorage({ [CORES_KEY]: "1" }).storage, findEngine: async () => ({ glue: "g", wasm: "w/e.wasm" }) });
    vi.spyOn(labMapsApiClient, "map").mockImplementation(async (seed, difficulty) => map(seed, difficulty));
    const playing = () => workers.filter((worker) => worker.received.some((message) => message.type === "game"));

    const running = trainHere(T1);
    await vi.waitFor(() => expect(playing()).toHaveLength(1));
    expect($lab.getValue().run).toMatchObject({ workers: 1 });

    setCoresToUse(2);
    expect($lab.getValue().run).toMatchObject({ workers: 2 });
    await vi.waitFor(() => expect(playing()).toHaveLength(2));

    leaveTraining();
    await running;
    expect(workers.every((worker) => worker.terminated)).toBe(true);
  });

  it("says why it couldn't start", async () => {
    const maps = vi.spyOn(labMapsApiClient, "map").mockImplementation(async (seed, difficulty) => map(seed, difficulty));
    await mapOf("1", "hard");
    await mapOf("1", "hard");
    expect(maps).toHaveBeenCalledTimes(1);
    vi.spyOn(trainingsApiClient, "claim").mockRejectedValueOnce(new ApiError("Another browser tab is training it", 409, "conflict"));
    await trainHere(T1);
    expect($lab.getValue().run).toMatchObject({ phase: "ended", failed: true, message: "Another browser tab is training it" });

    setLabRunDeps({ findEngine: async () => Promise.reject(new Error("Armata's game module changed: it lacks Battle.step")) });
    await trainHere(T1);
    expect($lab.getValue().run).toMatchObject({ failed: true, message: "Armata's game module changed: it lacks Battle.step" });
    // it held the lease by then: given back
    expect(reports.at(-1)).toMatchObject({ op: "release" });
    // a failure forgets the page's maps (armata.game may have updated: the next game fetches them anew)
    await mapOf("1", "hard");
    expect(maps).toHaveBeenCalledTimes(2);
    forgetGameFiles();
    await mapOf("1", "hard");
    expect(maps).toHaveBeenCalledTimes(3);
  });

  it("refuses a map other than the one asked for (a server on older code answered easy for medium), and asks again later", async () => {
    const maps = vi.spyOn(labMapsApiClient, "map").mockImplementation(async (seed) => map(seed));
    await expect(mapOf("55", "medium")).rejects.toThrow(
      "The server sent the map seed-55-small-mixed when asked for seed-55-small-mixed-medium: it may be running older code.",
    );
    maps.mockImplementation(async (seed, difficulty) => map(seed, difficulty));
    await expect(mapOf("55", "medium")).resolves.toMatchObject({ key: "seed-55-small-mixed-medium" });
  });
});
