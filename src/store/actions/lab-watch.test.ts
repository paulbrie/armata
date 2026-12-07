import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { $watch, initialWatchState } from "@/store/subjects";
import { closeWatch, stopWatching, watchGame, type WatchRequest } from "@/store/actions/lab-watch";
import { setLabRunDeps } from "@/store/actions/lab-run";
import { labMapsApiClient } from "@/services/client/tnn-api-client";
import { mapKey } from "@/lib/armata/sim/maps";
import { ApiError } from "@/services/client/base-api-client";
import type { WorkerLike } from "@/lib/armata/lab/pool";
import type { FromWorker, ToWorker } from "@/lib/armata/lab/protocol";
import type { BattleFrame, BattleScene } from "@/lib/armata/sim/frames";
import type { EpisodeResult } from "@/lib/armata/sim/episode";

const scene = { size: [100, 100], roads: [], forests: [], buildings: [], objectives: [], entries: [], sides: ["blue", "red"], kinds: {} } as BattleScene;
const frame = (timeS: number): BattleFrame => ({ tick: timeS * 30, timeS, phase: "active", units: [], holders: {}, scores: { blue: 0, red: 0 }, result: null });
const lost = { ticks: 90, timeS: 3, finished: true, result: "lost", scores: { us: 0, them: 9 } } as EpisodeResult;

/** A worker that answers a watch with its scene, two batches of frames and the result (or an error, or nothing). */
function fakeWorker(mode: "plays" | "fails" | "silent" = "plays") {
  const record = { received: [] as ToWorker[], terminated: false };
  const spawn = (): WorkerLike => {
    const worker: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(message) {
        record.received.push(message);
        const say = (answer: FromWorker) => queueMicrotask(() => worker.onmessage?.({ data: answer } as MessageEvent<FromWorker>));
        if (message.type === "init") return say({ type: "ready", ms: 2 });
        if (message.type !== "watch" || mode === "silent") return;
        if (mode === "fails") return say({ type: "error", id: message.id, message: "Armata's engine refused the map" });
        say({ type: "scene", id: message.id, scene });
        say({ type: "frames", id: message.id, frames: [frame(0), frame(1)] });
        say({ type: "frames", id: message.id, frames: [frame(2), frame(3)] });
        say({ type: "result", id: message.id, result: lost });
      },
      terminate() {
        record.terminated = true;
      },
    };
    return worker;
  };
  return { record, spawn };
}

const request: WatchRequest = { title: "Scout · map 101", seed: "101", weights: [0.5, -0.5], hidden: 0, decideEveryS: 20, maxS: 1860 };
const map = { key: "seed-101-small-mixed", side: "blue", player: "blue-1", scenario: "{}", replay: "{}", tick: 0, briefing: {} };

describe("lab-watch actions (the battle movie)", () => {
  beforeEach(() => {
    $watch.next(initialWatchState());
    vi.restoreAllMocks();
    vi.spyOn(labMapsApiClient, "map").mockImplementation(async (seed, difficulty) => ({ map: { ...map, key: mapKey({ map: { seed }, difficulty }) } }));
  });

  it("asks the server for the map with red's level and tells the worker", async () => {
    const worker = fakeWorker();
    setLabRunDeps({ findEngine: async () => ({ glue: "g.js", wasm: "w.wasm" }), spawn: worker.spawn });
    await watchGame({ ...request, seed: "104", difficulty: "hard" });
    expect(labMapsApiClient.map).toHaveBeenCalledWith("104", "hard", false);
    const sent = worker.record.received.find((message) => message.type === "watch");
    expect(sent).toMatchObject({ job: { seed: "104", difficulty: "hard" }, mapKey: "seed-104-small-mixed-hard-blue" });
  });
  afterEach(() => setLabRunDeps(null));

  it("plays the game in a worker and collects its scene, frames and result", async () => {
    const worker = fakeWorker();
    setLabRunDeps({ findEngine: async () => ({ glue: "g.js", wasm: "w.wasm" }), spawn: worker.spawn });
    await watchGame(request);
    const watch = $watch.getValue();
    expect(watch).toMatchObject({ title: "Scout · map 101", phase: "done", scene, result: lost, frameEveryS: 1 });
    expect(watch.frames.map((item) => item.timeS)).toEqual([0, 1, 2, 3]);
    const sent = worker.record.received.find((message) => message.type === "watch");
    expect(sent).toMatchObject({ job: { seed: "101", weights: [0.5, -0.5], hidden: 0, decideEveryS: 20, maxS: 1860 }, map, mapKey: "seed-101-small-mixed-blue" });
    expect(worker.record.terminated).toBe(true);
  });

  it("says why it failed: the worker's reason, or the API's", async () => {
    setLabRunDeps({ findEngine: async () => ({ glue: "g.js", wasm: "w.wasm" }), spawn: fakeWorker("fails").spawn });
    await watchGame(request);
    expect($watch.getValue()).toMatchObject({ phase: "failed", message: "Armata's engine refused the map" });

    vi.spyOn(labMapsApiClient, "map").mockRejectedValue(new ApiError("No map with that seed", 404, "not_found"));
    await watchGame({ ...request, seed: "102" });
    expect($watch.getValue()).toMatchObject({ phase: "failed", message: "No map with that seed" });
  });

  it("stops: the worker ends and what was played stays; close forgets it", async () => {
    const worker = fakeWorker("silent");
    setLabRunDeps({ findEngine: async () => ({ glue: "g.js", wasm: "w.wasm" }), spawn: worker.spawn });
    const playing = watchGame({ ...request, seed: "103" });
    await vi.waitFor(() => expect(worker.record.received.some((message) => message.type === "watch")).toBe(true));
    stopWatching();
    expect(worker.record.terminated).toBe(true);
    expect($watch.getValue()).toMatchObject({ phase: "idle", message: "Stopped" });
    closeWatch();
    expect($watch.getValue()).toEqual(initialWatchState());
    void playing;
  });
});
