import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { $lab, $labBridge, $watch, initialLabBridgeState, initialLabState } from "@/store/subjects";
import {
  BRIDGE_KEY,
  connectBridge,
  disconnectBridge,
  foldBridgeWindow,
  moveBridgeWindow,
  PAGE_LOADED_AT,
  readBridgeWindow,
  resumeBridge,
  sayToAgent,
  setLabBridgeDeps,
  waitsForBrowser,
  WINDOW_KEY,
} from "@/store/actions/lab-bridge";
import { PLAYING_KEY, PLAYING_TTL_MS, setLabRunDeps } from "@/store/actions/lab-run";
import { labBridgeApiClient } from "@/services/client/lab-bridge-api-client";
import { duelMapKey, mapKey } from "@/lib/armata/sim/maps";
import { labMapsApiClient, networksApiClient, trainingsApiClient } from "@/services/client/tnn-api-client";
import { ApiError } from "@/services/client/base-api-client";
import { TrainingConfigSchema, type PublicNetwork, type PublicTraining } from "@/schemas/entities/tnn";
import type { CommandAnswer, DeliveredCommand, PageEvent, PublicLabBridge } from "@/schemas/entities/lab-bridge";
import type { NextCommandsResponse } from "@/schemas/api/lab-bridge";
import type { WorkerLike } from "@/lib/armata/lab/pool";
import type { FromWorker, GameJob, ToWorker } from "@/lib/armata/lab/protocol";
import type { EpisodeResult } from "@/lib/armata/sim/episode";
import type { BattleScene } from "@/lib/armata/sim/frames";
import { INPUT_VERSION } from "@/lib/armata/tnn/features";
import { shapeOf } from "@/lib/armata/tnn/commander";
import { weightCount } from "@/lib/armata/tnn/net";

const B = "55555555-5555-4555-8555-555555555555";
const N = "66666666-6666-4666-8666-666666666666";
const T = "77777777-7777-4777-8777-777777777777";

const bridge = (agent: string | null): PublicLabBridge => ({
  id: B,
  agent,
  claimedAt: agent ? "2026-12-05T10:00:00.000Z" : null,
  codeExpiresAt: agent ? null : "2026-12-05T10:10:00.000Z",
  closed: false,
  createdAt: "2026-12-05T10:00:00.000Z",
});

const scene: BattleScene = {
  size: [2000, 1500],
  roads: [],
  forests: [],
  buildings: [],
  objectives: [{ id: "hill", center: [0, 0], radius: 50, kind: null }],
  entries: [],
  sides: ["blue", "red"],
  kinds: { rifle: { name: "Rifle Squad", category: "inf" }, hmmwv: { name: "HMMWV", category: "veh" } },
};
const unit = (side: string, id: number, kind: string) => ({ id, side, kind, x: 0, y: 0, health: 100 });

const won = { ticks: 4000, timeS: 133, finished: true, result: "won", scores: { us: 40, them: 0 }, held: { us: 3, them: 0 }, own: 9, enemies: 0, decisions: 7, refused: 0, ms: 5400 } as EpisodeResult;

/** the games' jobs the fake workers were sent, in order */
const sentJobs: GameJob[] = [];

function fakeWorkers() {
  const spawn = (): WorkerLike => {
    const worker: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(message: ToWorker) {
        const say = (answer: FromWorker) => queueMicrotask(() => worker.onmessage?.({ data: answer } as MessageEvent<FromWorker>));
        if (message.type === "game" || message.type === "watch") sentJobs.push(message.job);
        if (message.type === "init") say({ type: "ready", ms: 3 });
        else if (message.type === "game") say({ type: "result", id: message.id, result: won });
        else if (message.type === "watch") {
          // a short game: our rifle squad takes the hill, their HMMWV is destroyed
          say({ type: "scene", id: message.id, scene });
          say({
            type: "frames",
            id: message.id,
            frames: [
              { tick: 0, timeS: 0, phase: "battle", units: [unit("blue", 1, "rifle"), unit("red", 1, "hmmwv")], holders: { hill: null }, scores: { blue: 0, red: 0 }, result: null },
              {
                tick: 3990,
                timeS: 133,
                phase: "ended",
                units: [unit("blue", 1, "rifle")],
                holders: { hill: "blue" },
                scores: { blue: 40, red: 0 },
                result: "won",
                kills: [{ tick: 3000, timeS: 100, victim: { side: "red", id: 1, kind: "hmmwv" }, killer: { side: "blue", id: 1, kind: "rifle" } }],
              },
            ],
          });
          say({ type: "result", id: message.id, result: won });
        }
      },
      terminate() {},
    };
    return worker;
  };
  return spawn;
}

function fakeStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    storage: { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) },
  };
}

/** The server's side of the looks: each `deliver` answers the tab's next look. */
function fakeServer() {
  const looks: ((response: NextCommandsResponse | Error) => void)[] = [];
  const backlog: (NextCommandsResponse | Error)[] = [];
  const answers: CommandAnswer[] = [];
  const events: PageEvent[] = [];
  vi.spyOn(labBridgeApiClient, "next").mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        const settle = (response: NextCommandsResponse | Error) => (response instanceof Error ? reject(response) : resolve(response));
        const ready = backlog.shift();
        if (ready) settle(ready);
        else looks.push(settle);
      }),
  );
  vi.spyOn(labBridgeApiClient, "answer").mockImplementation(async (_id, answer) => {
    answers.push(answer as CommandAnswer);
    return { ok: true };
  });
  vi.spyOn(labBridgeApiClient, "event").mockImplementation(async (_id, event) => {
    events.push(event as PageEvent);
    return { ok: true };
  });
  let nextId = 1;
  const deliver = (agent: string | null, commands: Omit<DeliveredCommand, "id" | "at">[] = []) => {
    const response = { bridge: bridge(agent), commands: commands.map((command) => ({ ...command, id: nextId++, at: "2026-12-05T10:00:00.000Z" })) };
    const look = looks.shift();
    if (look) look(response);
    else backlog.push(response);
  };
  const fail = (error: Error) => {
    const look = looks.shift();
    if (look) look(error);
    else backlog.push(error);
  };
  return { answers, events, deliver, fail };
}

const network: PublicNetwork = {
  id: N,
  name: "Scout gen 3",
  hidden: 0,
  inputVersion: INPUT_VERSION,
  weights: [0.1],
  trainingId: null,
  generation: 3,
  exam: null,
  exposedAt: null,
  createdAt: "2026-12-05T09:00:00.000Z",
};

const queued: PublicTraining = {
  id: T,
  name: "Wide",
  status: "queued",
  runner: "browser",
  leaseUntil: null,
  config: TrainingConfigSchema.parse({ hidden: 0, pop: 2, maps: 1, generations: 1, mapPool: ["1"], examMaps: ["9"] }),
  fromNetworkId: null,
  generation: 0,
  best: null,
  history: [],
  progress: null,
  error: null,
  networkIds: [],
  createdAt: "2026-12-05T09:30:00.000Z",
  startedAt: null,
  finishedAt: null,
  updatedAt: "2026-12-05T09:30:00.000Z",
};

describe("lab-bridge actions (this tab, worked in by an agent)", () => {
  let store: ReturnType<typeof fakeStorage>;

  beforeEach(() => {
    vi.restoreAllMocks();
    $lab.next(initialLabState());
    $labBridge.next(initialLabBridgeState());
    store = fakeStorage();
    setLabBridgeDeps({ storage: () => store.storage, sleep: async () => {}, browser: () => ({ userAgent: "Mac M5", visible: true, page: "/lab" }) });
    setLabRunDeps({ spawn: fakeWorkers(), cores: () => 10, storage: () => null, findEngine: async () => ({ glue: "g", wasm: "w/e.wasm" }) });
    vi.spyOn(labMapsApiClient, "map").mockImplementation(async (seed, difficulty, duel) => ({
      map: {
        key: duel ? duelMapKey({ map: { seed } }) : mapKey({ map: { seed }, difficulty }),
        side: "blue",
        player: "blue-1",
        scenario: "{}",
        replay: "{}",
        tick: 0,
        briefing: {},
        ...(duel ? { rival: { side: "red", player: "red-1", briefing: {} } } : {}),
      },
    }));
    vi.spyOn(trainingsApiClient, "list").mockResolvedValue({ trainings: [], serverTraining: true });
  });
  afterEach(() => {
    setLabBridgeDeps(null);
    setLabRunDeps(null);
  });

  it("shows a code, is paired once claimed, logs the server's commands and answers its own", async () => {
    const server = fakeServer();
    vi.spyOn(labBridgeApiClient, "create").mockResolvedValue({ bridge: bridge(null), code: "K7QF-2M9X" });
    await connectBridge();
    expect($labBridge.getValue()).toMatchObject({ phase: "waiting", code: "K7QF-2M9X", id: B });
    expect(store.items.get(BRIDGE_KEY)).toBe(B);

    server.deliver("Claude", [
      { command: { type: "trainings" }, notice: "Looked at the trainings" },
      { command: { type: "state" }, notice: null },
      { command: { type: "cores", count: 3 }, notice: null },
      { command: { type: "leave" }, notice: null },
    ]);
    await vi.waitFor(() => expect(server.answers).toHaveLength(3));
    expect($labBridge.getValue()).toMatchObject({ phase: "paired", agent: "Claude", code: null });
    expect(server.answers[0]).toMatchObject({ ok: true, data: { browser: { userAgent: "Mac M5" }, training: null } });
    expect(server.answers[1]).toMatchObject({ ok: true, data: { coresToUse: 3 } });
    expect(server.answers[2]).toMatchObject({ ok: false, error: "This tab isn't playing a training" });
    expect($labBridge.getValue().log.map((line) => [line.who, line.text])).toEqual([
      ["tab", "Code K7QF-2M9X: give it to the agent (it works once, for 10 minutes)"],
      ["agent", "Looked at the trainings"],
      ["agent", "Read this tab's state"],
      ["agent", "Set Cores to use to 3"],
      ["agent", "Leave the training this tab plays"],
      ["tab", "Couldn't: This tab isn't playing a training"],
    ]);

    expect(await sayToAgent("  Try hard maps  ")).toBe(true);
    expect(server.events.at(-1)).toEqual({ kind: "message", text: "Try hard maps" });
  });

  it("tests a network: answers at once, then sends the result as an event", async () => {
    const server = fakeServer();
    vi.spyOn(labBridgeApiClient, "create").mockResolvedValue({ bridge: bridge(null), code: "K7QF-2M9X" });
    vi.spyOn(networksApiClient, "list").mockResolvedValue({ networks: [network] });
    await connectBridge();
    server.deliver("Claude", [{ command: { type: "exam", networkId: N, maps: ["101", "102"], difficulty: "hard" }, notice: null }]);

    await vi.waitFor(() => expect(server.events.some((event) => event.kind === "exam")).toBe(true));
    expect(server.answers[0]).toMatchObject({ ok: true, data: { network: "Scout gen 3", games: 2, difficulty: "hard", maxS: 1860 } });
    expect(server.events.find((event) => event.kind === "exam")).toMatchObject({
      text: "“Scout gen 3”: 2 won, 0 lost of 2, lead 40, fitness 4.9",
      data: { networkId: N, exam: { games: 2, wins: 2 }, games: [{ seed: "101", result: "won" }, { seed: "102", result: "won" }] },
    });
    expect($labBridge.getValue().exam).toBeNull();

    // an unknown network: refused, said why
    server.deliver("Claude", [{ command: { type: "exam", networkId: T, maps: ["101"] }, notice: null }]);
    await vi.waitFor(() => expect(server.answers).toHaveLength(2));
    expect(server.answers[1]).toMatchObject({ ok: false, error: "No kept network has that id" });
  });

  it("tests a network with its outputs nudged (a what-if), and refuses an output it doesn't have", async () => {
    const server = fakeServer();
    const sized = { ...network, weights: new Array(weightCount(shapeOf(0))).fill(0) };
    vi.spyOn(labBridgeApiClient, "create").mockResolvedValue({ bridge: bridge(null), code: "K7QF-2M9X" });
    vi.spyOn(networksApiClient, "list").mockResolvedValue({ networks: [sized] });
    await connectBridge();
    server.deliver("Claude", [{ command: { type: "exam", networkId: N, maps: ["101"], tweak: { dear: 2, group: 0 } }, notice: null }]);
    await vi.waitFor(() => expect(server.events.some((event) => event.kind === "exam")).toBe(true));
    expect(server.answers[0]).toMatchObject({ ok: true, data: { network: "Scout gen 3 (dear+2)" } });

    server.deliver("Claude", [{ command: { type: "exam", networkId: N, maps: ["101"], tweak: { courage: 1 } }, notice: null }]);
    await vi.waitFor(() => expect(server.answers).toHaveLength(2));
    expect(server.answers[1]).toMatchObject({ ok: false, error: expect.stringMatching(/has no output “courage”/) });
  });

  it("tests and watches with the hold rule on top: each game's job carries it, the network is named so", async () => {
    const server = fakeServer();
    vi.spyOn(labBridgeApiClient, "create").mockResolvedValue({ bridge: bridge(null), code: "K7QF-2M9X" });
    vi.spyOn(networksApiClient, "list").mockResolvedValue({ networks: [network] });
    await connectBridge();
    sentJobs.length = 0;
    server.deliver("Claude", [{ command: { type: "exam", networkId: N, maps: ["101", "102"], hold: { ratio: 1.5, lead: 150 } }, notice: null }]);
    await vi.waitFor(() => expect(server.events.some((event) => event.kind === "exam")).toBe(true));
    expect(server.answers[0]).toMatchObject({ ok: true, data: { network: "Scout gen 3 (hold ×1.5/+150)" } });
    expect(sentJobs.map((job) => job.hold)).toEqual([
      { ratio: 1.5, lead: 150 },
      { ratio: 1.5, lead: 150 },
    ]);

    server.deliver("Claude", [{ command: { type: "watch", networkId: N, map: "103", hold: { lead: 100 } }, notice: null }]);
    await vi.waitFor(() => expect(server.events.some((event) => event.kind === "watch")).toBe(true));
    expect(server.answers[1]).toMatchObject({ ok: true, data: { network: "Scout gen 3 (hold +100)" } });
    expect(sentJobs.at(-1)!.hold).toEqual({ lead: 100 });

    // the placing what-ifs, alone or with a hold rule
    server.deliver("Claude", [{ command: { type: "exam", networkId: N, maps: ["101"], hold: { lead: 100 }, play: { spread: true, guard: 1 } }, notice: null }]);
    await vi.waitFor(() => expect(server.answers).toHaveLength(3));
    expect(server.answers[2]).toMatchObject({ ok: true, data: { network: "Scout gen 3 (hold +100, spread, guard 1)" } });
    await vi.waitFor(() => expect(sentJobs.at(-1)!.play).toEqual({ spread: true, guard: 1 }));
    await vi.waitFor(() => expect(server.events.filter((event) => event.kind === "exam")).toHaveLength(2));

    // a playbook plays instead of the network, and names the test
    server.deliver("Claude", [{ command: { type: "exam", networkId: N, maps: ["101"], playbook: { name: "rush", army: [] } }, notice: null }]);
    await vi.waitFor(() => expect(server.answers).toHaveLength(4));
    expect(server.answers[3]).toMatchObject({ ok: true, data: { network: "Playbook rush" } });
    await vi.waitFor(() => expect(sentJobs.at(-1)!.playbook).toEqual({ name: "rush", army: [] }));
    await vi.waitFor(() => expect(server.events.filter((event) => event.kind === "exam")).toHaveLength(3));

    // a duel (#416): a kept network plays the other side, on a duel's map; the test plays red
    server.deliver("Claude", [
      { command: { type: "exam", networkId: N, maps: ["101"], playbook: { name: "rush", army: [] }, rival: { networkId: N }, side: "red" }, notice: null },
    ]);
    await vi.waitFor(() => expect(server.answers).toHaveLength(5));
    expect(server.answers[4]).toMatchObject({ ok: true, data: { network: "Playbook rush", opponent: "Scout gen 3", side: "red" } });
    await vi.waitFor(() => expect(sentJobs.at(-1)!.rival).toMatchObject({ hidden: expect.any(Number), weights: expect.any(Array) }));
    expect(sentJobs.at(-1)!.side).toBe("red");
    expect(labMapsApiClient.map).toHaveBeenLastCalledWith("101", expect.anything(), true);
    await vi.waitFor(() => expect(server.events.filter((event) => event.kind === "exam")).toHaveLength(4));

    // without one, nothing changes
    sentJobs.length = 0;
    server.deliver("Claude", [{ command: { type: "exam", networkId: N, maps: ["101"] }, notice: null }]);
    await vi.waitFor(() => expect(server.answers).toHaveLength(6));
    await vi.waitFor(() => expect(sentJobs).toHaveLength(1));
    expect(sentJobs[0]!.hold).toBeUndefined();
    expect(sentJobs[0]!.play).toBeUndefined();
    expect(sentJobs[0]!.playbook).toBeUndefined();
  });

  it("reloads the page when asked (at once when idle), tells the agent first, and starts nothing new meanwhile", async () => {
    const server = fakeServer();
    const reload = vi.fn();
    setLabBridgeDeps({ storage: () => store.storage, sleep: async () => {}, browser: () => ({ userAgent: "Mac M5", visible: true, page: "/lab" }), reload });
    vi.spyOn(labBridgeApiClient, "create").mockResolvedValue({ bridge: bridge(null), code: "K7QF-2M9X" });
    vi.spyOn(trainingsApiClient, "list").mockResolvedValue({ trainings: [queued], serverTraining: true });
    const claim = vi.spyOn(trainingsApiClient, "claim").mockRejectedValue(new ApiError("Another browser tab is training it", 409, "conflict"));
    await connectBridge();
    server.deliver("Claude", [{ command: { type: "reload" }, notice: null }]);

    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(server.answers[0]).toMatchObject({ ok: true, data: { reloading: true, training: null, when: "now", loadedAt: PAGE_LOADED_AT } });
    expect(server.events.find((event) => event.kind === "page")).toMatchObject({ text: "Reloading the page", data: { loadedAt: PAGE_LOADED_AT } });
    // the queued training waits for the page to come back
    server.deliver("Claude");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(claim).not.toHaveBeenCalled();
    expect($labBridge.getValue().log.map((line) => line.text)).toContain("Reload this page (once the generation under way is saved)");
  });

  it("watches a game for the agent: answers at once, then sends the game's numbers as an event", async () => {
    const server = fakeServer();
    vi.spyOn(labBridgeApiClient, "create").mockResolvedValue({ bridge: bridge(null), code: "K7QF-2M9X" });
    vi.spyOn(networksApiClient, "list").mockResolvedValue({ networks: [network] });
    await connectBridge();
    server.deliver("Claude", [{ command: { type: "watch", networkId: N, map: "103", difficulty: "hard" }, notice: null }]);

    await vi.waitFor(() => expect(server.events.some((event) => event.kind === "watch")).toBe(true));
    expect(server.answers[0]).toMatchObject({ ok: true, data: { network: "Scout gen 3", map: "103", difficulty: "hard", maxS: 1860 } });
    const watched = server.events.find((event) => event.kind === "watch")!;
    expect(watched.text).toBe("“Scout gen 3” on map 103: won, 40–0 at 133s");
    expect(watched.data).toMatchObject({
      networkId: N,
      map: "103",
      summary: {
        fielded: { blue: { "Rifle Squad": 1 }, red: { HMMWV: 1 } },
        lost: { red: { HMMWV: 1 } },
        kills: { "blue Rifle Squad → red HMMWV": 1 },
        firstHeld: { blue: { objective: "hill", timeS: 133 }, red: null },
      },
    });
    // the person can watch it too, on /lab/watch
    expect($watch.getValue()).toMatchObject({ phase: "done", title: "Scout gen 3 · map 103" });
  });

  it("plays the trainings waiting for a browser while paired, and tells the agent", async () => {
    const server = fakeServer();
    vi.spyOn(labBridgeApiClient, "create").mockResolvedValue({ bridge: bridge(null), code: "K7QF-2M9X" });
    vi.spyOn(trainingsApiClient, "list").mockResolvedValue({ trainings: [queued], serverTraining: true });
    const claim = vi.spyOn(trainingsApiClient, "claim").mockRejectedValue(new ApiError("Another browser tab is training it", 409, "conflict"));
    await connectBridge();
    // not before it is paired
    expect(claim).not.toHaveBeenCalled();
    server.deliver("Claude");
    await vi.waitFor(() => expect(server.events.filter((event) => event.kind === "training")).toHaveLength(2));
    expect(claim).toHaveBeenCalledWith(T);
    expect(server.events.filter((event) => event.kind === "training").map((event) => event.text)).toEqual([
      "Started “Wide”",
      "“Wide”: Another browser tab is training it",
    ]);
    // a training that failed here isn't taken again at once
    server.deliver("Claude");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(claim).toHaveBeenCalledTimes(1);
  });

  it("plays beside another computer's training, but not beside another tab of this browser (#416)", async () => {
    // this browser's localStorage, shared by its tabs
    const shared = new Map<string, string>();
    const local = { getItem: (key: string) => shared.get(key) ?? null, setItem: (key: string, value: string) => void shared.set(key, value), removeItem: (key: string) => void shared.delete(key) };
    setLabRunDeps({ spawn: fakeWorkers(), cores: () => 10, storage: () => local, findEngine: async () => ({ glue: "g", wasm: "w/e.wasm" }) });
    const elsewhere = { ...queued, id: "99999999-9999-4999-8999-999999999999", name: "On the M1", status: "running" as const, leaseUntil: new Date(Date.now() + 60_000).toISOString() };
    vi.spyOn(trainingsApiClient, "list").mockResolvedValue({ trainings: [elsewhere, queued], serverTraining: true });
    const claim = vi.spyOn(trainingsApiClient, "claim").mockRejectedValue(new ApiError("Another browser tab is training it", 409, "conflict"));

    // another tab of this browser marks that it plays one: this tab leaves the queue alone
    shared.set(PLAYING_KEY, JSON.stringify({ token: "other-tab", until: Date.now() + PLAYING_TTL_MS }));
    const server = fakeServer();
    vi.spyOn(labBridgeApiClient, "create").mockResolvedValue({ bridge: bridge(null), code: "K7QF-2M9X" });
    await connectBridge();
    server.deliver("Claude");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(claim).not.toHaveBeenCalled();

    // that tab is done (or its mark ran out): another computer's running training doesn't hold this one back
    shared.delete(PLAYING_KEY);
    server.deliver("Claude");
    await vi.waitFor(() => expect(claim).toHaveBeenCalledWith(T));
    // and this tab's own mark is gone once it stopped playing
    await vi.waitFor(() => expect(shared.has(PLAYING_KEY)).toBe(false));
  });

  it("carries a pairing on after a reload, and ends when the server says it was ended", async () => {
    const server = fakeServer();
    store = fakeStorage({ [BRIDGE_KEY]: B });
    vi.spyOn(labBridgeApiClient, "status").mockResolvedValue({ bridge: bridge("Claude") });
    await resumeBridge();
    expect($labBridge.getValue()).toMatchObject({ phase: "paired", agent: "Claude", code: null });

    server.fail(new ApiError("The pairing was ended: connect again", 404, "not_found"));
    await vi.waitFor(() => expect($labBridge.getValue().phase).toBe("off"));
    expect($labBridge.getValue().error).toBe("The pairing was ended");
    expect(store.items.has(BRIDGE_KEY)).toBe(false);
  });

  it("resumes once when the card and the floating window both ask at once: one loop, one look at a time", async () => {
    fakeServer();
    store = fakeStorage({ [BRIDGE_KEY]: B });
    vi.spyOn(labBridgeApiClient, "status").mockResolvedValue({ bridge: bridge("Claude") });
    await Promise.all([resumeBridge(), resumeBridge()]);
    await vi.waitFor(() => expect(labBridgeApiClient.next).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(labBridgeApiClient.status).toHaveBeenCalledTimes(1);
    expect(labBridgeApiClient.next).toHaveBeenCalledTimes(1);
  });

  it("looks less often when its looks keep ending at once with nothing (another tab on the pairing)", async () => {
    const server = fakeServer();
    const sleeps: number[] = [];
    setLabBridgeDeps({ storage: () => store.storage, sleep: async (ms) => void sleeps.push(ms), browser: () => ({ userAgent: "", visible: true, page: "/lab" }) });
    store = fakeStorage({ [BRIDGE_KEY]: B });
    vi.spyOn(labBridgeApiClient, "status").mockResolvedValue({ bridge: bridge("Claude") });
    await resumeBridge();
    for (let i = 0; i < 4; i++) server.deliver("Claude");
    await vi.waitFor(() => expect(sleeps.length).toBeGreaterThanOrEqual(2));
    expect(sleeps.every((ms) => ms === 2000)).toBe(true);
    expect($labBridge.getValue().log.map((line) => line.text)).toContain("Another tab seems to be on this pairing too: looking less often");
  });

  it("stops when another tab took the pairing over (and forgets it, so a reload doesn't fight back)", async () => {
    const server = fakeServer();
    store = fakeStorage({ [BRIDGE_KEY]: B });
    vi.spyOn(labBridgeApiClient, "status").mockResolvedValue({ bridge: bridge("Claude") });
    await resumeBridge();
    expect(labBridgeApiClient.next).toHaveBeenCalledWith(B, 25, expect.any(String));
    server.fail(new ApiError("Another tab took this pairing over: the bridge works there now", 409, "conflict"));
    await vi.waitFor(() => expect($labBridge.getValue().phase).toBe("off"));
    expect($labBridge.getValue().error).toMatch(/Another tab took the bridge over/);
    expect(store.items.has(BRIDGE_KEY)).toBe(false);
  });

  it("disconnects: the server closes the pairing, the tab forgets it", async () => {
    fakeServer();
    vi.spyOn(labBridgeApiClient, "create").mockResolvedValue({ bridge: bridge(null), code: "K7QF-2M9X" });
    const close = vi.spyOn(labBridgeApiClient, "close").mockResolvedValue({ ok: true });
    await connectBridge();
    await disconnectBridge();
    expect(close).toHaveBeenCalledWith(B);
    expect($labBridge.getValue()).toMatchObject({ phase: "off", id: null });
    expect(store.items.has(BRIDGE_KEY)).toBe(false);
  });

  it("keeps the floating window where the person put it, folded or not, for the next visit", () => {
    const prefs = fakeStorage();
    setLabBridgeDeps({ storage: () => store.storage, prefs: () => prefs.storage, sleep: async () => {} });
    readBridgeWindow();
    expect($labBridge.getValue().window).toEqual({ x: null, y: null, collapsed: false });
    moveBridgeWindow(120.4, 80.6);
    foldBridgeWindow(true);
    expect(JSON.parse(prefs.items.get(WINDOW_KEY)!)).toEqual({ x: 120, y: 81, collapsed: true });

    $labBridge.next(initialLabBridgeState());
    readBridgeWindow();
    expect($labBridge.getValue().window).toEqual({ x: 120, y: 81, collapsed: true });
    // a broken preference: its corner
    prefs.items.set(WINDOW_KEY, "{oops");
    $labBridge.next(initialLabBridgeState());
    readBridgeWindow();
    expect($labBridge.getValue().window).toEqual({ x: null, y: null, collapsed: false });
  });

  it("knows a training waiting for a browser", () => {
    expect(waitsForBrowser(queued)).toBe(true);
    expect(waitsForBrowser({ ...queued, runner: "server" })).toBe(false);
    expect(waitsForBrowser({ ...queued, status: "running", leaseUntil: "2026-12-05T10:00:00.000Z" }, Date.parse("2026-12-05T09:59:00.000Z"))).toBe(false);
    expect(waitsForBrowser({ ...queued, status: "running", leaseUntil: "2026-12-05T10:00:00.000Z" }, Date.parse("2026-12-05T10:01:00.000Z"))).toBe(true);
  });
});
