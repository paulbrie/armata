import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { $lab, initialLabState } from "@/store/subjects";
import { clearRunNote, leaveTraining, setLabRunDeps, trainHere, workersFor } from "@/store/actions/lab-run";
import { labMapsApiClient, trainingsApiClient } from "@/services/client/tnn-api-client";
import { ApiError } from "@/services/client/base-api-client";
import { TrainingConfigSchema, type PublicTraining, type TrainingReport } from "@/schemas/entities/tnn";
import type { WorkerLike } from "@/lib/armata/lab/pool";
import type { FromWorker, ToWorker } from "@/lib/armata/lab/protocol";
import type { EpisodeResult } from "@/lib/armata/sim/episode";

const T1 = "11111111-1111-4111-8111-111111111111";
const LEASE = "44444444-4444-4444-8444-444444444444";
const config = TrainingConfigSchema.parse({ hidden: 0, pop: 2, maps: 1, generations: 1, mapPool: ["1"], examMaps: ["9"], parallel: 4 });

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

/** Workers that load at once and win every game they're given (or never answer: `silent`). */
function fakeWorkers({ silent = false } = {}) {
  const workers: { received: ToWorker[]; terminated: boolean }[] = [];
  const spawn = (): WorkerLike => {
    const record = { received: [] as ToWorker[], terminated: false };
    workers.push(record);
    const worker: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(message) {
        record.received.push(message);
        const answer: FromWorker | null =
          message.type === "init" ? { type: "ready", ms: 3 } : silent ? null : { type: "result", id: message.id, result: won };
        if (answer) queueMicrotask(() => worker.onmessage?.({ data: answer } as MessageEvent<FromWorker>));
      },
      terminate() {
        record.terminated = true;
      },
    };
    return worker;
  };
  return { workers, spawn };
}

const map = (seed: string) => ({ map: { key: `seed-${seed}-small-mixed`, side: "blue", player: "blue-1", scenario: "{}", replay: "{}", tick: 0, briefing: {} } });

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
    vi.spyOn(trainingsApiClient, "list").mockResolvedValue({ trainings: [training({ status: "finished", generation: 1 })] });
  });
  afterEach(() => setLabRunDeps(null));

  it("leaves a core to the page", () => {
    expect(workersFor({ parallel: 6 }, 10)).toBe(6);
    expect(workersFor({ parallel: 6 }, 4)).toBe(3);
    expect(workersFor({ parallel: 6 }, 1)).toBe(1);
  });

  it("claims the training, plays its games in workers, and saves its generation and its end under the lease", async () => {
    const { workers, spawn } = fakeWorkers();
    setLabRunDeps({ spawn, cores: () => 3, findEngine: async () => ({ glue: "https://g.test/assets/module-a.js", wasm: "https://g.test/assets/game_wasm_bg-Z.wasm" }) });
    const maps = vi.spyOn(labMapsApiClient, "map").mockImplementation(async (seed) => map(seed));

    await trainHere(T1);

    // 2 variations on map 1, then the exam on map 9; two workers (3 cores, one left to the page)
    expect(workers).toHaveLength(2);
    expect(workers.every((worker) => worker.terminated)).toBe(true);
    expect(maps.mock.calls.map(([seed]) => seed).sort()).toEqual(["1", "9"]);
    const games = workers.flatMap((worker) => worker.received.filter((message) => message.type === "game"));
    expect(games).toHaveLength(3);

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
    setLabRunDeps({ spawn, cores: () => 8, findEngine: async () => ({ glue: "g", wasm: "w/e.wasm" }) });
    vi.spyOn(labMapsApiClient, "map").mockImplementation(async (seed) => map(seed));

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

  it("says why it couldn't start", async () => {
    vi.spyOn(trainingsApiClient, "claim").mockRejectedValueOnce(new ApiError("Another browser tab is training it", 409, "conflict"));
    await trainHere(T1);
    expect($lab.getValue().run).toMatchObject({ phase: "ended", failed: true, message: "Another browser tab is training it" });

    setLabRunDeps({ findEngine: async () => Promise.reject(new Error("Armata's game module changed: it lacks Battle.step")) });
    await trainHere(T1);
    expect($lab.getValue().run).toMatchObject({ failed: true, message: "Armata's game module changed: it lacks Battle.step" });
    // it held the lease by then: given back
    expect(reports.at(-1)).toMatchObject({ op: "release" });
  });
});
