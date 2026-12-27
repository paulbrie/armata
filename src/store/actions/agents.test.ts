import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { $agents, $play, initialAgentsState, initialPlayState } from "@/store/subjects";
import {
  DUELS_POLL_MS,
  changeAgent,
  closeDoctrine,
  connectAgent,
  loadAgentLiteNetworks,
  loadAgentSharedNetworks,
  loadAgents,
  openDoctrine,
  removeAgent,
  saveDoctrine,
  startDuel,
  stopDuels,
  stopSeries,
  watchDuels,
} from "@/store/actions/agents";
import { exposedLiteApiClient, liteNetworksApiClient } from "@/services/client/lite-networks-api-client";
import { exposedNetworksApiClient } from "@/services/client/tnn-api-client";
import { refreshFeed, selectAgent, showDrawerView, startPlay, stopFeed } from "@/store/actions/play";
import { agentsApiClient } from "@/services/client/agents-api-client";
import { ApiError } from "@/services/client/base-api-client";
import { agent, battle, decision, duel } from "@/test/agents";

const B1 = "11111111-1111-4111-8111-111111111111";
const OTHER = "7f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f";

describe("agents actions", () => {
  beforeEach(() => {
    $agents.next(initialAgentsState());
    $play.next(initialPlayState());
  });

  it("loads the list", async () => {
    vi.spyOn(agentsApiClient, "list").mockResolvedValue({ agents: [agent()] });
    await loadAgents();
    expect($agents.getValue()).toMatchObject({ status: "ready", list: [{ name: "Claude" }] });
  });

  it("lists the saves from /training an agent can play: those that play Armata; none when they can't be read (#767)", async () => {
    const summary = { name: "T8.104", generation: 104, hidden: 16, units: 10, wins: 2, maps: 3, createdAt: "2026-12-09T20:00:00.000Z", home: false, exposed: false };
    vi.spyOn(liteNetworksApiClient, "list").mockResolvedValueOnce({
      networks: [
        { ...summary, id: B1, version: 6 },
        { ...summary, id: OTHER, name: "Tiny", version: 3 },
      ],
    });
    await loadAgentLiteNetworks();
    expect($agents.getValue().liteNetworks.map((network) => network.name)).toEqual(["T8.104"]);
    vi.spyOn(liteNetworksApiClient, "list").mockRejectedValueOnce(new ApiError("Your session expired", 401, "unauthorized"));
    await loadAgentLiteNetworks();
    expect($agents.getValue().liteNetworks).toEqual([]);
  });

  it("lists what others show on /networks, with who trained it, for the pickers; a list that can't be read: none of it (#910)", async () => {
    const group = { id: B1, name: "E.815", generation: 815, hidden: 16, networks: 9, weights: 7500, wins: 36, maps: 40, judged: 815, against: null, exposedAt: "2026-12-11T10:00:00.000Z", trainedBy: "Ana Lopes" };
    const net = { id: OTHER, name: "H.16", hidden: 6, inputVersion: 6, weightCount: 365, generation: 16, exam: null, exposedAt: "2026-12-10T10:00:00.000Z", trainedBy: null };
    vi.spyOn(exposedLiteApiClient, "list").mockResolvedValueOnce({ networks: [group] });
    vi.spyOn(exposedNetworksApiClient, "list").mockRejectedValueOnce(new ApiError("Too many requests", 429, "rate_limited"));
    await loadAgentSharedNetworks();
    expect($agents.getValue().shared).toEqual({ lite: [group], tnn: [] });
    vi.spyOn(exposedLiteApiClient, "list").mockResolvedValueOnce({ networks: [] });
    vi.spyOn(exposedNetworksApiClient, "list").mockResolvedValueOnce({ networks: [net] });
    await loadAgentSharedNetworks();
    expect($agents.getValue().shared).toEqual({ lite: [], tnn: [net] });
  });

  it("lists every other player's networks for whom an admin let see them, none when refused (#925)", async () => {
    const others = { tnn: [{ id: OTHER, name: "H.16", hidden: 6, generation: 16 }], lite: [{ id: B1, name: "E.815", hidden: 16, generation: 815, wins: 36, maps: 40 }] };
    vi.spyOn(exposedLiteApiClient, "list").mockResolvedValue({ networks: [] });
    vi.spyOn(exposedNetworksApiClient, "list").mockResolvedValue({ networks: [] });
    vi.spyOn(agentsApiClient, "otherNetworks").mockResolvedValueOnce(others).mockRejectedValueOnce(new ApiError("Your session expired", 401, "unauthorized"));
    await loadAgentSharedNetworks();
    expect($agents.getValue().others).toEqual(others);
    await loadAgentSharedNetworks();
    expect($agents.getValue().others).toEqual({ lite: [], tnn: [] });
  });

  it("connects an AI, or keeps the form's error", async () => {
    vi.spyOn(agentsApiClient, "create").mockResolvedValueOnce({ agent: agent() });
    await expect(connectAgent({ name: "Claude", credential: "0123456789abcdef0123456789abcdef" })).resolves.toBe(true);
    expect($agents.getValue()).toMatchObject({ saving: false, list: [{ name: "Claude" }] });

    vi.spyOn(agentsApiClient, "create").mockRejectedValueOnce(new ApiError("This AI is already connected", 409, "conflict"));
    await expect(connectAgent({ name: "Claude", credential: "0123456789abcdef0123456789abcdef" })).resolves.toBe(false);
    expect($agents.getValue().formError).toBe("This AI is already connected");
  });

  it("opens an agent's doctrine, saves its own, and goes back to the built-in one (#442)", async () => {
    $agents.getValue().list = [agent()];
    vi.spyOn(agentsApiClient, "doctrine").mockResolvedValueOnce({ doctrine: null });
    await openDoctrine(agent().id);
    expect($agents.getValue().doctrine).toEqual({ agentId: agent().id, status: "ready", saved: null, saving: false, error: null });

    const set = vi
      .spyOn(agentsApiClient, "setDoctrine")
      .mockResolvedValueOnce({ agent: agent({ customDoctrine: true }) })
      .mockRejectedValueOnce(new ApiError("Keep it under 20,000 characters", 400, "validation_error"))
      .mockResolvedValueOnce({ agent: agent({ customDoctrine: false }) });
    await expect(saveDoctrine(agent().id, "Hold the bridge.\r\n")).resolves.toBe(true);
    expect(set).toHaveBeenLastCalledWith(agent().id, "Hold the bridge.\r\n");
    expect($agents.getValue()).toMatchObject({ list: [{ customDoctrine: true }], doctrine: { saved: "Hold the bridge.", saving: false } });

    await expect(saveDoctrine(agent().id, "x")).resolves.toBe(false);
    expect($agents.getValue().doctrine).toMatchObject({ saved: "Hold the bridge.", error: "Keep it under 20,000 characters" });

    await expect(saveDoctrine(agent().id, null)).resolves.toBe(true);
    expect($agents.getValue()).toMatchObject({ list: [{ customDoctrine: false }], doctrine: { saved: null, error: null } });

    // another agent's editor: nothing to save here
    await expect(saveDoctrine(OTHER, "x")).resolves.toBe(false);
    closeDoctrine();
    expect($agents.getValue().doctrine).toBeNull();
  });

  it("says when an agent's doctrine can't be read", async () => {
    vi.spyOn(agentsApiClient, "doctrine").mockRejectedValueOnce(new ApiError("Agent not found", 404, "not_found"));
    await openDoctrine(OTHER);
    expect($agents.getValue().doctrine).toMatchObject({ agentId: OTHER, status: "error", error: "Agent not found" });
  });

  it("changes and removes agents, one change at a time per agent", async () => {
    $agents.getValue().list = [agent()];
    let resolve: () => void = () => {};
    const update = vi
      .spyOn(agentsApiClient, "update")
      .mockImplementation(() => new Promise((done) => (resolve = () => done({ agent: agent({ enabled: false }) }))));
    const first = changeAgent(agent().id, { enabled: false });
    expect($agents.getValue().busyIds).toEqual([agent().id]);
    await changeAgent(agent().id, { enabled: false });
    resolve();
    await first;
    expect(update).toHaveBeenCalledTimes(1);
    expect($agents.getValue()).toMatchObject({ busyIds: [], list: [{ enabled: false }] });

    vi.spyOn(agentsApiClient, "remove").mockResolvedValue({ ok: true });
    await expect(removeAgent(agent().id)).resolves.toBe(true);
    expect($agents.getValue().list).toEqual([]);
  });

  it("saves an agent's general instructions, or says why not", async () => {
    $agents.getValue().list = [agent()];
    const update = vi.spyOn(agentsApiClient, "update").mockResolvedValueOnce({ agent: agent({ generalInstructions: "Prefer helicopters" }) });
    await expect(changeAgent(agent().id, { generalInstructions: "Prefer helicopters" })).resolves.toBe(true);
    expect(update).toHaveBeenCalledWith(agent().id, { generalInstructions: "Prefer helicopters" });
    expect($agents.getValue().list).toMatchObject([{ generalInstructions: "Prefer helicopters" }]);

    update.mockRejectedValueOnce(new ApiError("Invalid input", 400, "validation_error", [{ path: "generalInstructions", message: "Keep them under 1000 characters" }]));
    await expect(changeAgent(agent().id, { generalInstructions: "x" })).resolves.toBe(false);
    expect($agents.getValue().error).toBeTruthy();
  });
});

describe("duel actions", () => {
  beforeEach(() => $agents.next(initialAgentsState()));
  afterEach(() => {
    stopDuels();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("asks for a duel and shows it first, or keeps the form's error", async () => {
    $agents.getValue().duels.list = [duel({ id: B1, status: "done" })];
    const create = vi.spyOn(agentsApiClient, "createDuel").mockResolvedValueOnce({ duel: duel() });
    await expect(startDuel({ blueAgentId: agent().id, redAgentId: OTHER })).resolves.toBe(true);
    expect(create).toHaveBeenCalledWith({ blueAgentId: agent().id, redAgentId: OTHER });
    expect($agents.getValue().duels).toMatchObject({ saving: false, formError: null, list: [{ id: duel().id }, { id: B1 }] });

    create.mockRejectedValueOnce(new ApiError("You already have 5 duels waiting or under way", 409, "conflict"));
    await expect(startDuel({ blueAgentId: agent().id, redAgentId: OTHER })).resolves.toBe(false);
    expect($agents.getValue().duels).toMatchObject({ saving: false, formError: "You already have 5 duels waiting or under way" });
  });

  it("shows the person's duel series, keeps asking while one goes, and stops one (#945)", async () => {
    vi.useFakeTimers();
    const going = {
      id: "00000000-0000-4000-8000-0000000000aa",
      active: true,
      speed: 8,
      swap: true,
      maps: "small" as const,
      first: { agentId: agent().id, name: "G1" },
      second: { agentId: OTHER, name: "G2" },
      wins: { first: 2, second: 1 },
      draws: 0,
      failed: 0,
      current: null,
      recent: [],
      createdAt: "2026-12-14T12:00:00.000Z",
    };
    const list = vi.spyOn(agentsApiClient, "duels").mockResolvedValueOnce({ duels: [], series: [going] }).mockResolvedValue({ duels: [], series: [{ ...going, active: false }] });
    const stop = vi.spyOn(agentsApiClient, "stopSeries").mockResolvedValue({ series: { ...going, active: false } });
    await watchDuels();
    expect($agents.getValue().duels.series).toMatchObject([{ active: true, wins: { first: 2 } }]);
    // a series going: asked again though no duel is listed
    await vi.advanceTimersByTimeAsync(DUELS_POLL_MS);
    expect(list).toHaveBeenCalledTimes(2);
    await expect(stopSeries(going.id)).resolves.toBe(true);
    expect(stop).toHaveBeenCalledWith(going.id);
    expect($agents.getValue().duels.series).toMatchObject([{ active: false }]);
    stopDuels();
  });

  it("loads the duels, then asks again only while one is waiting or under way", async () => {
    vi.useFakeTimers();
    const list = vi
      .spyOn(agentsApiClient, "duels")
      .mockResolvedValueOnce({ duels: [duel({ status: "playing", room: "ABC", battle: "b1" })] })
      .mockResolvedValueOnce({ duels: [duel({ status: "done", winner: "blue" })] });
    await watchDuels();
    expect($agents.getValue().duels).toMatchObject({ status: "ready", list: [{ status: "playing", room: "ABC" }] });

    await vi.advanceTimersByTimeAsync(DUELS_POLL_MS);
    expect(list).toHaveBeenCalledTimes(2);
    expect($agents.getValue().duels.list).toMatchObject([{ status: "done", winner: "blue" }]);

    // nothing under way: no more asking
    await vi.advanceTimersByTimeAsync(DUELS_POLL_MS * 3);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("says when the duels can't be read", async () => {
    vi.spyOn(agentsApiClient, "duels").mockRejectedValueOnce(new ApiError("x", 0, "network_error"));
    await watchDuels();
    expect($agents.getValue().duels).toMatchObject({ status: "error", error: expect.stringMatching(/reach the server/) });
  });
});

describe("play actions", () => {
  beforeEach(() => {
    $agents.next(initialAgentsState());
    $play.next(initialPlayState());
  });
  afterEach(() => stopFeed());

  it("opens on the first agent and loads its feed, then asks only for what's new", async () => {
    vi.spyOn(agentsApiClient, "list").mockResolvedValue({ agents: [agent(), agent({ id: OTHER, name: "Other" })] });
    const feed = vi
      .spyOn(agentsApiClient, "feed")
      .mockResolvedValueOnce({ agent: agent(), battle: battle(B1), decisions: [decision(1, B1), decision(2, B1)] })
      .mockResolvedValueOnce({ agent: agent(), battle: battle(B1), decisions: [decision(3, B1)] });
    await startPlay();
    expect($play.getValue()).toMatchObject({ agentId: agent().id, feedStatus: "ready" });
    expect(feed).toHaveBeenLastCalledWith(agent().id, null);
    await refreshFeed();
    expect(feed).toHaveBeenLastCalledWith(agent().id, 2);
    expect($play.getValue().decisions.map((item) => item.id)).toEqual([1, 2, 3]);
  });

  it("switches agents", async () => {
    $agents.getValue().list = [agent(), agent({ id: OTHER, name: "Other" })];
    const feed = vi.spyOn(agentsApiClient, "feed").mockResolvedValue({ agent: agent({ id: OTHER, name: "Other" }), battle: null, decisions: [] });
    selectAgent(OTHER);
    await vi.waitFor(() => expect($play.getValue().feedStatus).toBe("ready"));
    expect(feed).toHaveBeenCalledWith(OTHER, null);
    expect($play.getValue().agent?.name).toBe("Other");
  });

  it("sends an expired session to log in, and moves on from a disconnected agent", async () => {
    $agents.getValue().list = [agent()];
    $play.getValue().agentId = agent().id;
    vi.spyOn(agentsApiClient, "feed").mockRejectedValueOnce(new ApiError("Not signed in", 401, "unauthorized"));
    const navigate = vi.fn();
    await refreshFeed({ navigate });
    expect(navigate).toHaveBeenCalledWith("/login?next=%2Fplay");

    vi.spyOn(agentsApiClient, "feed").mockRejectedValueOnce(new ApiError("Agent not found", 404, "not_found"));
    vi.spyOn(agentsApiClient, "list").mockResolvedValue({ agents: [] });
    await refreshFeed();
    expect($play.getValue()).toMatchObject({ agentId: null, feedStatus: "idle" });
  });

  it("shows a feed error to retry", async () => {
    $play.getValue().agentId = agent().id;
    vi.spyOn(agentsApiClient, "feed").mockRejectedValueOnce(new ApiError("x", 0, "network_error"));
    await refreshFeed();
    expect($play.getValue()).toMatchObject({ feedStatus: "error", feedError: expect.stringMatching(/reach the server/) });
  });

  it("switches the drawer between decisions and orders", () => {
    expect($play.getValue().drawerView).toBe("decisions");
    showDrawerView("orders");
    expect($play.getValue().drawerView).toBe("orders");
  });
});
