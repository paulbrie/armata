import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiRequestMessage, ApiResponseMessage } from "../messages";
import { ExtApi } from "../api";
import { $commander, initialCommanderState } from "./subjects";
import { AGENTS_EVERY_POLLS, configureCommander, POLL_MS, resetCommanderActions, setPlace, startPolling, type Storage } from "./actions";
import { preferredAgent } from "./handlers";
import { parseGamePlace, placeLabel, samePlace } from "./place";
import { agent, battle } from "@/test/agents";

const ok = (data: unknown): ApiResponseMessage => ({ ok: true, status: 200, data });
const storage: Storage = { get: async () => undefined, set: async () => {}, remove: async () => {} };
const CLAUDE = "aaaaaaaa-1111-4111-8111-111111111111";
const T7 = "bbbbbbbb-1111-4111-8111-111111111111";
const IDLE_CLAUDE = "cccccccc-1111-4111-8111-111111111111";
const B1 = "11111111-1111-4111-8111-111111111111";

describe("parseGamePlace (#463: the game a tab of armata.game shows)", () => {
  it("reads a room's lobby and an online battle off the path", () => {
    expect(parseGamePlace("/play/room/CNTCSM")).toEqual({ room: "CNTCSM" });
    expect(parseGamePlace("/play/room/CNTCSM/")).toEqual({ room: "CNTCSM" });
    expect(parseGamePlace("/play/online/battle/b-77")).toEqual({ battle: "b-77" });
  });

  it("is nothing on the game's other pages, or with a code that isn't one", () => {
    for (const path of ["/", "/play", "/play/room", "/play/battle", "/play/settings", "/developer", "/play/room/CNT%20CSM", "/play/room/a/b", "/play/online/battle"]) {
      expect(parseGamePlace(path), path).toBeNull();
    }
  });

  it("compares and names places", () => {
    expect(samePlace({ room: "A" }, { room: "A" })).toBe(true);
    expect(samePlace({ room: "A" }, { battle: "A" })).toBe(false);
    expect(samePlace(null, null)).toBe(true);
    expect(placeLabel({ room: "CNTCSM" })).toBe("room CNTCSM");
    expect(placeLabel({ battle: "b-77" })).toBe("this battle");
  });
});

describe("the panel follows the game on screen (#463)", () => {
  beforeEach(() => {
    resetCommanderActions();
    $commander.next({ ...initialCommanderState(), auth: "signedIn", email: "ana@example.com" });
  });
  afterEach(() => {
    resetCommanderActions();
    vi.useRealTimers();
  });

  function server(agentsByQuery: Record<string, unknown[]>) {
    const calls: string[] = [];
    const transport = async (request: ApiRequestMessage): Promise<ApiResponseMessage> => {
      calls.push(request.path);
      const [path, query = ""] = request.path.split("?");
      if (path === "/api/ext/agents") return ok({ agents: agentsByQuery[query] ?? [] });
      const id = path!.split("/")[4]!;
      return ok({ agent: agent({ id, status: "playing" }), battle: battle(B1), decisions: [], messages: [] });
    };
    configureCommander({ api: new ExtApi(transport), storage });
    return calls;
  }

  it("lists only the agents of the room on screen, and picks a Claude one that plays (it can be talked to)", async () => {
    const calls = server({
      "room=CNTCSM": [agent({ id: T7, name: "T7", commander: "tnn", status: "playing" }), agent({ id: CLAUDE, name: "Claude", status: "playing" })],
      "battle=b-77": [agent({ id: T7, name: "T7", commander: "tnn", status: "playing" })],
    });
    await setPlace({ room: "CNTCSM" });
    expect(calls[0]).toBe("/api/ext/agents?room=CNTCSM");
    expect($commander.getValue()).toMatchObject({ place: { room: "CNTCSM" }, agentId: CLAUDE });
    expect($commander.getValue().agents.map((a) => a.name)).toEqual(["T7", "Claude"]);

    // the same place again: nothing asked
    await setPlace({ room: "CNTCSM" });
    expect(calls.filter((path) => path.startsWith("/api/ext/agents?"))).toHaveLength(1);

    // the battle starts (another URL): its agents, the selection moves to one that's there
    await setPlace({ battle: "b-77" });
    expect($commander.getValue()).toMatchObject({ place: { battle: "b-77" }, agentId: T7 });

    // off the game's rooms: all the viewer's agents again
    const before = calls.length;
    await setPlace(null);
    expect(calls.slice(before)[0]).toBe("/api/ext/agents");
  });

  it("asks for the game's agents again now and then while it polls (an AI is seated after the room opens)", async () => {
    vi.useFakeTimers();
    const calls = server({ "room=CNTCSM": [] });
    await setPlace({ room: "CNTCSM" });
    expect($commander.getValue().agents).toEqual([]);
    startPolling();
    await vi.advanceTimersByTimeAsync(POLL_MS * AGENTS_EVERY_POLLS);
    expect(calls.filter((path) => path === "/api/ext/agents?room=CNTCSM")).toHaveLength(2);
  });

  it("prefers a Claude agent that plays, then any that plays, then a Claude one", () => {
    const idle = agent({ id: IDLE_CLAUDE, name: "Idle", status: "waiting" });
    const net = agent({ id: T7, name: "T7", commander: "tnn", status: "playing" });
    const claude = agent({ id: CLAUDE, name: "Claude", status: "seated" });
    expect(preferredAgent([idle, net, claude])?.id).toBe(CLAUDE);
    expect(preferredAgent([idle, net])?.id).toBe(T7);
    expect(preferredAgent([agent({ id: T7, commander: "tnn", status: "waiting" }), idle])?.id).toBe(IDLE_CLAUDE);
    expect(preferredAgent([])).toBeNull();
  });
});

describe("a late answer for the place the tab left (#466)", () => {
  beforeEach(() => {
    resetCommanderActions();
    $commander.next({ ...initialCommanderState(), auth: "signedIn", email: "ana@example.com" });
  });
  afterEach(() => resetCommanderActions());

  it("is dropped: the room's slow list doesn't replace the one for where the tab is now", async () => {
    let answerRoom: (response: ApiResponseMessage) => void = () => {};
    const transport = async (request: ApiRequestMessage): Promise<ApiResponseMessage> => {
      if (request.path === "/api/ext/agents?room=CNTCSM") return new Promise((resolve) => (answerRoom = resolve));
      if (request.path === "/api/ext/agents") return ok({ agents: [agent({ id: CLAUDE, name: "Claude" }), agent({ id: T7, name: "T7", commander: "tnn" })] });
      return ok({ agent: agent({ id: request.path.split("/")[4]! }), battle: null, decisions: [], messages: [] });
    };
    configureCommander({ api: new ExtApi(transport), storage });

    const inRoom = setPlace({ room: "CNTCSM" }); // asked, the answer is slow
    await setPlace(null); // the tab left the room: all the agents
    expect($commander.getValue().agents.map((a) => a.name)).toEqual(["Claude", "T7"]);
    answerRoom(ok({ agents: [] }));
    await inRoom;
    expect($commander.getValue()).toMatchObject({ place: null, agentId: CLAUDE });
    expect($commander.getValue().agents.map((a) => a.name)).toEqual(["Claude", "T7"]);
  });
});

describe("a late failure for the place the tab left (#467)", () => {
  beforeEach(() => {
    resetCommanderActions();
    $commander.next({ ...initialCommanderState(), auth: "signedIn", email: "ana@example.com" });
  });
  afterEach(() => resetCommanderActions());

  function slowRoom(): { fail: (response: ApiResponseMessage) => void } {
    const room = { fail: (_response: ApiResponseMessage) => {} };
    const transport = async (request: ApiRequestMessage): Promise<ApiResponseMessage> => {
      if (request.path === "/api/ext/agents?room=CNTCSM") return new Promise((resolve) => (room.fail = resolve));
      if (request.path === "/api/ext/agents") return ok({ agents: [agent({ id: CLAUDE, name: "Claude" })] });
      return ok({ agent: agent({ id: request.path.split("/")[4]! }), battle: null, decisions: [], messages: [] });
    };
    configureCommander({ api: new ExtApi(transport), storage });
    return room;
  }

  it("isn't shown under the new place", async () => {
    const room = slowRoom();
    const inRoom = setPlace({ room: "CNTCSM" });
    await setPlace(null);
    room.fail({ ok: false, status: 503, data: { error: { code: "unavailable", message: "The database is down" } } });
    await inRoom;
    expect($commander.getValue()).toMatchObject({ place: null, feedError: null, agentId: CLAUDE, auth: "signedIn" });
  });

  it("but a refused token still signs out, wherever it came from", async () => {
    const room = slowRoom();
    const inRoom = setPlace({ room: "CNTCSM" });
    await setPlace(null);
    room.fail({ ok: false, status: 401, data: { error: { code: "unauthorized", message: "This token was revoked" } } });
    await inRoom;
    expect($commander.getValue()).toMatchObject({ auth: "signedOut", authError: "This token was revoked" });
  });
});
