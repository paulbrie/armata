import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiRequestMessage, ApiResponseMessage } from "../messages";
import { isApiRequest, isGameUrl, TOKEN_KEY } from "../messages";
import { ExtApi, ExtApiError } from "../api";
import { $commander, initialCommanderState } from "./subjects";
import {
  bootCommander,
  chatCursor,
  configureCommander,
  placePanel,
  refreshFeed,
  resetCommanderActions,
  saveGeneralInstructions,
  saveToken,
  sendInstruction,
  setCollapsed,
  showPanel,
  showTab,
  signOut,
  switchSide,
  POLL_MS,
  PREFS_KEY,
  type Storage,
} from "./actions";
import { agent, battle, decision } from "@/test/agents";
import type { AgentMessage } from "@/schemas/entities/agent";
import { PlainViewSchema } from "@/schemas/armata/view";
import { rawSampleViews, sampleContext } from "@/lib/armata/fixtures";
import { LiveTracker } from "@/lib/armata/live";

const TOKEN = `armata_ext_${"x".repeat(43)}`;
const B1 = "11111111-1111-4111-8111-111111111111";

const line = (patch: Partial<AgentMessage>): AgentMessage => ({
  id: 1,
  agentId: agent().id,
  battleId: B1,
  author: "user",
  body: "Focus red-2",
  decisionId: null,
  createdAt: "2026-12-03T10:00:00.000Z",
  ...patch,
});

function memoryStorage(initial: Record<string, unknown> = {}): Storage & { data: Record<string, unknown> } {
  const data = { ...initial };
  return {
    data,
    get: async (key) => data[key],
    set: async (key, value) => void (data[key] = value),
    remove: async (key) => void delete data[key],
  };
}

/** A stand-in for the background worker: routes by method + path (query stripped), records the calls. */
function fakeServer(routes: Record<string, (request: ApiRequestMessage) => ApiResponseMessage>) {
  const calls: ApiRequestMessage[] = [];
  const transport = async (request: ApiRequestMessage) => {
    calls.push(request);
    const route = routes[`${request.method} ${request.path.split("?")[0]}`];
    return route ? route(request) : { ok: false as const, status: 404, data: { error: { code: "not_found", message: "Not found" } } };
  };
  return { api: new ExtApi(transport), calls };
}

const ok = (data: unknown): ApiResponseMessage => ({ ok: true, status: 200, data });
const feedPath = `/api/ext/agents/${agent().id}/feed`;

describe("Commander panel actions", () => {
  beforeEach(() => {
    resetCommanderActions();
    $commander.next(initialCommanderState());
  });

  it("asks for a token when none is stored, and keeps its prefs", async () => {
    const storage = memoryStorage({ [PREFS_KEY]: { side: "left", collapsed: true } });
    configureCommander({ api: fakeServer({}).api, storage });
    await bootCommander();
    expect($commander.getValue()).toMatchObject({ auth: "signedOut", authError: null, side: "left", collapsed: true });
  });

  it("shows the panel the toolbar icon put in, unfolded, whatever the stored prefs say", async () => {
    const storage = memoryStorage({ [PREFS_KEY]: { visible: false, collapsed: true, side: "left" } });
    configureCommander({ api: fakeServer({}).api, storage });
    const shown = showPanel();
    await bootCommander();
    await shown;
    expect($commander.getValue()).toMatchObject({ visible: true, collapsed: false, side: "left" });
    expect(storage.data[PREFS_KEY]).toMatchObject({ visible: true, collapsed: false });
  });

  it("keeps where the panel was moved and its size; the corner button puts it back (#918)", async () => {
    const frame = { x: 40, y: 60, width: 420, height: 500 };
    const storage = memoryStorage({ [PREFS_KEY]: { side: "right", frame } });
    configureCommander({ api: fakeServer({}).api, storage });
    await bootCommander();
    expect($commander.getValue().frame).toEqual(frame);

    await placePanel({ x: 100, y: 80, width: 360, height: 400 });
    expect(storage.data[PREFS_KEY]).toMatchObject({ frame: { x: 100, y: 80, width: 360, height: 400 } });
    // moved anywhere, ⇄ puts it back in its own corner first, then switches corners
    await switchSide();
    expect($commander.getValue()).toMatchObject({ frame: null, side: "right" });
    await switchSide();
    expect($commander.getValue()).toMatchObject({ frame: null, side: "left" });
    expect(storage.data[PREFS_KEY]).toMatchObject({ frame: null, side: "left" });
  });

  it("drops a stored frame that isn't one (#918)", async () => {
    configureCommander({ api: fakeServer({}).api, storage: memoryStorage({ [PREFS_KEY]: { frame: { x: "a", y: 1, width: 2, height: 3 } } }) });
    await bootCommander();
    expect($commander.getValue().frame).toBeNull();
  });

  it("refuses a malformed token without calling the server", async () => {
    const server = fakeServer({});
    configureCommander({ api: server.api, storage: memoryStorage() });
    await expect(saveToken("hello")).resolves.toBe(false);
    expect($commander.getValue().authError).toBe("That isn't an Armata extension token");
    expect(server.calls).toEqual([]);
  });

  it("signs in with a pasted token, loads the agents and the feed with the chat", async () => {
    const storage = memoryStorage();
    const server = fakeServer({
      "GET /api/ext/me": () => ok({ user: { email: "ana@example.com", role: "user" } }),
      "GET /api/ext/agents": () => ok({ agents: [agent({ status: "playing" })] }),
      [`GET ${feedPath}`]: () =>
        ok({ agent: agent({ status: "playing" }), battle: battle(B1), decisions: [decision(5, B1), decision(6, B1)], messages: [line({ id: 3 })] }),
    });
    configureCommander({ api: server.api, storage });
    await expect(saveToken(` ${TOKEN} `)).resolves.toBe(true);
    resetCommanderActions(); // stop the poll timer
    expect(storage.data[TOKEN_KEY]).toBe(TOKEN);
    expect($commander.getValue()).toMatchObject({
      auth: "signedIn",
      email: "ana@example.com",
      agentId: agent().id,
      latest: { id: 6 },
      messages: [{ id: 3, body: "Focus red-2" }],
    });
  });

  it("says when the AIs can't be read, and asks again at every poll until they are (#768)", async () => {
    vi.useFakeTimers();
    try {
      let failing = true;
      const server = fakeServer({
        "GET /api/ext/me": () => ok({ user: { email: "ana@example.com", role: "user" } }),
        "GET /api/ext/agents": () =>
          failing ? { ok: false, status: 500, data: { error: { code: "internal_error", message: "Something went wrong" } } } : ok({ agents: [agent()] }),
        [`GET ${feedPath}`]: () => ok({ agent: agent(), battle: null, decisions: [], messages: [] }),
      });
      configureCommander({ api: server.api, storage: memoryStorage() });
      await expect(saveToken(TOKEN)).resolves.toBe(true);
      expect($commander.getValue()).toMatchObject({ auth: "signedIn", agents: [], feedError: "Something went wrong" });
      failing = false;
      await vi.advanceTimersByTimeAsync(POLL_MS);
      expect($commander.getValue()).toMatchObject({ agentId: agent().id, feedError: null });
    } finally {
      resetCommanderActions();
      vi.useRealTimers();
    }
  });

  it("forgets a revoked token", async () => {
    const storage = memoryStorage({ [TOKEN_KEY]: TOKEN });
    const server = fakeServer({
      "GET /api/ext/me": () => ({ ok: false, status: 401, data: { error: { code: "unauthorized", message: "This extension token was revoked" } } }),
    });
    configureCommander({ api: server.api, storage });
    await bootCommander();
    expect($commander.getValue()).toMatchObject({ auth: "signedOut", authError: "This extension token was revoked" });
    expect(storage.data[TOKEN_KEY]).toBeUndefined();
  });

  it("keeps the token when the server can't be reached", async () => {
    const storage = memoryStorage({ [TOKEN_KEY]: TOKEN });
    configureCommander({ api: new ExtApi(async () => ({ ok: false, status: 0, data: null, networkError: "offline" })), storage });
    await bootCommander();
    expect($commander.getValue()).toMatchObject({ auth: "signedOut", authError: "Can't reach Armata agents. Check your connection." });
    expect(storage.data[TOKEN_KEY]).toBe(TOKEN);
  });

  it("polls from before the oldest unread line, so its 'seen' comes back, then after the last line", () => {
    expect(chatCursor([])).toBeNull();
    expect(chatCursor([line({ id: 4, decisionId: 9 }), line({ id: 5, author: "agent", decisionId: 9 })])).toBe(5);
    expect(chatCursor([line({ id: 4, decisionId: 9 }), line({ id: 6 }), line({ id: 7 })])).toBe(5);
  });

  it("merges a poll's lines by id (an update replaces), and counts answers that arrive while folded", async () => {
    const server = fakeServer({
      [`GET ${feedPath}`]: () =>
        ok({
          agent: agent({ status: "playing" }),
          battle: battle(B1),
          decisions: [],
          messages: [line({ id: 3, decisionId: 8 }), line({ id: 4, author: "agent", body: "Focusing red-2.", decisionId: 8 })],
        }),
    });
    configureCommander({ api: server.api, storage: memoryStorage() });
    Object.assign($commander.getValue(), { auth: "signedIn", agentId: agent().id, agents: [agent()], messages: [line({ id: 3 })] });
    await setCollapsed(true);
    await refreshFeed();
    expect(server.calls[0]!.path).toBe(`${feedPath}?afterMessage=2`);
    expect($commander.getValue().messages.map((message) => [message.id, message.decisionId])).toEqual([
      [3, 8],
      [4, 8],
    ]);
    expect($commander.getValue().unread).toBe(1);
    await setCollapsed(false);
    expect($commander.getValue().unread).toBe(0);
  });

  it("sends an instruction and shows it at once; a failure keeps the draft's error", async () => {
    let fail = false;
    const server = fakeServer({
      [`POST /api/ext/agents/${agent().id}/messages`]: (request) =>
        fail
          ? { ok: false, status: 429, data: { error: { code: "rate_limited", message: "Too many requests" } } }
          : { ok: true, status: 201, data: { message: line({ id: 9, body: (request.body as { body: string }).body, battleId: null }) } },
    });
    configureCommander({ api: server.api, storage: memoryStorage() });
    Object.assign($commander.getValue(), { auth: "signedIn", agentId: agent().id });
    await expect(sendInstruction("  Hold the bridge ")).resolves.toBe(true);
    expect(server.calls[0]!.body).toEqual({ body: "Hold the bridge" });
    expect($commander.getValue().messages).toMatchObject([{ id: 9, body: "Hold the bridge" }]);
    await expect(sendInstruction("   ")).resolves.toBe(false);
    fail = true;
    await expect(sendInstruction("Retreat")).resolves.toBe(false);
    expect($commander.getValue()).toMatchObject({ sending: false, sendError: "Too many requests" });
  });

  it("keeps the battle's decisions for the Orders tab: new ones appended, a new battle starts over", async () => {
    const B2 = "22222222-2222-4222-8222-222222222222";
    let answer = { agent: agent(), battle: battle(B1), decisions: [decision(1, B1), decision(2, B1)], messages: [] as AgentMessage[] };
    const server = fakeServer({ [`GET ${feedPath}`]: () => ok(answer) });
    configureCommander({ api: server.api, storage: memoryStorage() });
    Object.assign($commander.getValue(), { auth: "signedIn", agentId: agent().id });

    await refreshFeed();
    expect($commander.getValue().decisions.map((item) => item.id)).toEqual([1, 2]);
    answer = { ...answer, decisions: [decision(3, B1)] };
    await refreshFeed();
    expect(server.calls.at(-1)!.path).toContain("after=2");
    // an answer that repeats one already held doesn't duplicate it
    answer = { ...answer, decisions: [decision(3, B1), decision(4, B1)] };
    await refreshFeed();
    expect($commander.getValue()).toMatchObject({ latest: { id: 4 } });
    expect($commander.getValue().decisions.map((item) => item.id)).toEqual([1, 2, 3, 4]);

    answer = { ...answer, battle: battle(B2), decisions: [decision(5, B2)] };
    await refreshFeed();
    expect($commander.getValue().decisions.map((item) => item.id)).toEqual([5]);
  });

  it("keeps the battle as it stands for the Army tab, the poll's latest; none from a server without it", async () => {
    const tracker = new LiveTracker(sampleContext());
    const view = structuredClone(rawSampleViews[1]);
    tracker.look(PlainViewSchema.parse(view), view);
    const live = tracker.state(["holding"])!;
    let answer: Record<string, unknown> = { agent: agent(), battle: battle(B1), decisions: [], messages: [], live, liveAt: "2026-12-10T00:00:02.000Z" };
    const server = fakeServer({ [`GET ${feedPath}`]: () => ok(answer) });
    configureCommander({ api: server.api, storage: memoryStorage() });
    Object.assign($commander.getValue(), { auth: "signedIn", agentId: agent().id });

    await refreshFeed();
    expect($commander.getValue()).toMatchObject({ live: { money: { credits: 80 }, commander: ["holding"] }, liveAt: "2026-12-10T00:00:02.000Z" });
    expect($commander.getValue().live!.units).toHaveLength(9);
    answer = { agent: agent(), battle: battle(B1), decisions: [], messages: [] };
    await refreshFeed();
    expect($commander.getValue()).toMatchObject({ live: null, liveAt: null });
  });

  it("saves the general instructions, and remembers the tab", async () => {
    let fail = false;
    const storage = memoryStorage();
    const server = fakeServer({
      [`PUT /api/ext/agents/${agent().id}/instructions`]: (request) =>
        fail
          ? { ok: false, status: 400, data: { error: { code: "validation_error", message: "Invalid input", issues: [{ path: "generalInstructions", message: "Keep them under 1000 characters" }] } } }
          : ok({ agent: agent({ generalInstructions: (request.body as { generalInstructions: string }).generalInstructions }) }),
    });
    configureCommander({ api: server.api, storage });
    Object.assign($commander.getValue(), { auth: "signedIn", agentId: agent().id, agent: agent(), agents: [agent()] });

    await showTab("general");
    expect(storage.data[PREFS_KEY]).toMatchObject({ tab: "general" });
    await expect(saveGeneralInstructions("  Prefer helicopters to move troops quickly ")).resolves.toBe(true);
    expect(server.calls.at(-1)).toMatchObject({ method: "PUT", body: { generalInstructions: "Prefer helicopters to move troops quickly" } });
    expect($commander.getValue()).toMatchObject({
      savingGeneral: false,
      generalError: null,
      agent: { generalInstructions: "Prefer helicopters to move troops quickly" },
      agents: [{ generalInstructions: "Prefer helicopters to move troops quickly" }],
    });
    expect($commander.getValue().generalSavedAt).not.toBeNull();

    fail = true;
    await expect(saveGeneralInstructions("x")).resolves.toBe(false);
    expect($commander.getValue()).toMatchObject({ savingGeneral: false, generalError: "Keep them under 1000 characters" });
  });

  it("signs out: forgets the token and the chat", async () => {
    const storage = memoryStorage({ [TOKEN_KEY]: TOKEN });
    configureCommander({ api: fakeServer({}).api, storage });
    Object.assign($commander.getValue(), { auth: "signedIn", email: "ana@example.com", messages: [line({})] });
    await signOut();
    expect(storage.data[TOKEN_KEY]).toBeUndefined();
    expect($commander.getValue()).toMatchObject({ auth: "signedOut", email: null, messages: [] });
  });
});

describe("the background's guard", () => {
  it("knows the game's pages (where the panel lives)", () => {
    const games = ["https://www.armata.game", "https://armata.game"];
    expect(isGameUrl("https://www.armata.game/play/settings", games)).toBe(true);
    expect(isGameUrl("https://armata.game/", games)).toBe(true);
    expect(isGameUrl("https://www.armata.game.evil.test/", games)).toBe(false);
    expect(isGameUrl("chrome://extensions/", games)).toBe(false);
    expect(isGameUrl(undefined, games)).toBe(false);
    expect(isGameUrl("not a url", games)).toBe(false);
  });

  it("only relays /api/ext calls", () => {
    expect(isApiRequest({ type: "api", method: "GET", path: "/api/ext/agents" })).toBe(true);
    expect(isApiRequest({ type: "api", method: "GET", path: "/api/ext/agents/x/feed?after=1&afterMessage=2" })).toBe(true);
    expect(isApiRequest({ type: "api", method: "PUT", path: "/api/ext/agents/x/instructions" })).toBe(true);
    expect(isApiRequest({ type: "api", method: "DELETE", path: "/api/ext/agents" })).toBe(false);
    expect(isApiRequest({ type: "api", method: "GET", path: "/api/agents" })).toBe(false);
    expect(isApiRequest({ type: "api", method: "GET", path: "/api/ext/../tokens" })).toBe(false);
    expect(isApiRequest({ type: "api", method: "GET", path: "https://evil.test/api/ext/me" })).toBe(false);
  });

  it("turns answers into typed errors", async () => {
    const api = new ExtApi(async () => ({ ok: true, status: 200, data: { nope: true } }));
    await expect(api.me()).rejects.toMatchObject({ code: "invalid_response" });
    await expect(new ExtApi(() => Promise.reject(new Error("Extension context invalidated."))).me()).rejects.toBeInstanceOf(ExtApiError);
  });
});
