import { beforeEach, describe, expect, it, vi } from "vitest";
import { $auth, $networks, initialAuthState, initialNetworksPageState } from "@/store/subjects";
import { loadModuleSources, openNetworksPage, setGroupExposed, setNetworkExposed, showModuleFile } from "@/store/actions/networks";
import { authApiClient } from "@/services/client/auth-api-client";
import { exposedNetworksApiClient, moduleSourcesApiClient, networksApiClient } from "@/services/client/tnn-api-client";
import { ApiError } from "@/services/client/base-api-client";
import { exposedLiteApiClient, liteNetworksApiClient } from "@/services/client/lite-networks-api-client";
import type { ExposedLiteNetwork, LiteNetworkSummary } from "@/schemas/api/lite";
import type { ExposedNetwork, PublicNetwork } from "@/schemas/entities/tnn";

const N1 = "11111111-1111-4111-8111-111111111111";
const N2 = "22222222-2222-4222-8222-222222222222";
const exam = { games: 8, wins: 8, losses: 0, lead: 109, fitness: 5.59 };
const exposed = (patch: Partial<ExposedNetwork> = {}): ExposedNetwork => ({
  id: N1,
  name: "H.16",
  trainedBy: "Ana Lopes",
  hidden: 6,
  inputVersion: 3,
  weightCount: 248,
  generation: 16,
  exam,
  exposedAt: "2026-12-06T13:00:00.000Z",
  ...patch,
});
const mine = (patch: Partial<PublicNetwork> = {}): PublicNetwork => ({
  id: N2,
  name: "G.8",
  hidden: 6,
  inputVersion: 3,
  weights: [0.1],
  trainingId: null,
  generation: 8,
  exam,
  exposedAt: null,
  createdAt: "2026-12-05T10:00:00.000Z",
  ...patch,
});
const G1 = "44444444-4444-4444-8444-444444444444";
const group = (patch: Partial<ExposedLiteNetwork> = {}): ExposedLiteNetwork => ({
  id: G1,
  name: "E.Commander.815",
  trainedBy: null,
  generation: 817,
  hidden: 16,
  networks: 9,
  weights: 7531,
  wins: 36,
  maps: 40,
  judged: 815,
  against: { "ai:hard": { wins: 10, maps: 10 }, sentinel: { wins: 6, maps: 10 } },
  exposedAt: "2026-12-11T14:00:00.000Z",
  ...patch,
});
const save = (patch: Partial<LiteNetworkSummary> = {}): LiteNetworkSummary => ({
  id: G1,
  name: "E.Commander.815",
  generation: 817,
  hidden: 16,
  units: 10,
  wins: 36,
  maps: 40,
  createdAt: "2026-12-11T13:00:00.000Z",
  home: false,
  version: 6,
  exposed: false,
  ...patch,
});
const user = { id: "33333333-3333-4333-8333-333333333333", email: "ana@example.com", role: "user" as const, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" };

describe("networks page actions", () => {
  beforeEach(() => {
    $networks.next(initialNetworksPageState());
    $auth.next(initialAuthState());
    vi.restoreAllMocks();
    // (the battlegroups: none unless a test says so)
    vi.spyOn(exposedLiteApiClient, "list").mockResolvedValue({ networks: [] });
    vi.spyOn(liteNetworksApiClient, "list").mockResolvedValue({ networks: [] });
  });

  it("shows the exposed networks to anyone: signed out, no redirect and nothing of yours", async () => {
    vi.spyOn(exposedNetworksApiClient, "list").mockResolvedValue({ networks: [exposed()] });
    vi.spyOn(authApiClient, "me").mockRejectedValue(new ApiError("Sign in", 401, "unauthorized"));
    const list = vi.spyOn(networksApiClient, "list");
    await openNetworksPage();
    expect($auth.getValue().status).toBe("anonymous");
    expect($networks.getValue()).toMatchObject({ status: "ready", exposed: [{ name: "H.16" }], mine: [], mineStatus: "idle", error: null });
    expect(list).not.toHaveBeenCalled();
  });

  it("signed in: your networks too, to pick from", async () => {
    vi.spyOn(exposedNetworksApiClient, "list").mockResolvedValue({ networks: [] });
    vi.spyOn(authApiClient, "me").mockResolvedValue({ user, superAdmin: false, impersonator: null });
    vi.spyOn(networksApiClient, "list").mockResolvedValue({ networks: [mine()] });
    await openNetworksPage();
    expect($networks.getValue()).toMatchObject({ exposed: [], mine: [{ name: "G.8", exposedAt: null }], mineStatus: "ready" });
  });

  it("exposes one of yours, then lists it publicly", async () => {
    $networks.getValue().mine = [mine()];
    const expose = vi.spyOn(networksApiClient, "expose").mockResolvedValue({ network: mine({ exposedAt: "2026-12-06T13:05:00.000Z" }) });
    vi.spyOn(exposedNetworksApiClient, "list").mockResolvedValue({ networks: [exposed({ id: N2, name: "G.8" })] });
    await setNetworkExposed(N2, true);
    expect(expose).toHaveBeenCalledWith(N2, { exposed: true });
    expect($networks.getValue()).toMatchObject({ mine: [{ exposedAt: "2026-12-06T13:05:00.000Z" }], exposed: [{ name: "G.8" }], busyIds: [] });
  });

  it("keeps a refusal's message and the network as it was", async () => {
    $networks.getValue().mine = [mine()];
    vi.spyOn(networksApiClient, "expose").mockRejectedValue(new ApiError("Network not found", 404, "not_found"));
    const list = vi.spyOn(exposedNetworksApiClient, "list");
    await setNetworkExposed(N2, true);
    expect($networks.getValue()).toMatchObject({ mine: [{ exposedAt: null }], error: "Network not found", busyIds: [] });
    expect(list).not.toHaveBeenCalled();
  });

  it("shows the battlegroups to anyone, and (signed in) your saves of Armata's battles to pick from", async () => {
    vi.spyOn(exposedNetworksApiClient, "list").mockResolvedValue({ networks: [] });
    vi.spyOn(exposedLiteApiClient, "list").mockResolvedValue({ networks: [group()] });
    const me = vi.spyOn(authApiClient, "me").mockRejectedValue(new ApiError("Sign in", 401, "unauthorized"));
    const saves = vi.spyOn(liteNetworksApiClient, "list").mockResolvedValue({ networks: [save(), save({ id: N2, name: "Tiny", version: 3 })] });
    await openNetworksPage();
    expect($networks.getValue()).toMatchObject({ groups: [{ name: "E.Commander.815", weights: 7531 }], groupsStatus: "ready", mineGroups: [], mineGroupsStatus: "idle" });
    expect(saves).not.toHaveBeenCalled();

    me.mockResolvedValue({ user, superAdmin: false, impersonator: null });
    $auth.next(initialAuthState());
    vi.spyOn(networksApiClient, "list").mockResolvedValue({ networks: [] });
    await openNetworksPage();
    // a save of lite's own simulator plays nowhere now: not offered
    expect($networks.getValue()).toMatchObject({ mineGroups: [{ id: G1 }], mineGroupsStatus: "ready", error: null });
    expect($networks.getValue().mineGroups).toHaveLength(1);
  });

  it("shows one of your battlegroups, then lists it publicly; a refusal keeps it as it was", async () => {
    $networks.getValue().mineGroups = [save()];
    const set = vi.spyOn(liteNetworksApiClient, "setExposed").mockResolvedValueOnce({ network: save({ exposed: true }) });
    vi.spyOn(exposedLiteApiClient, "list").mockResolvedValue({ networks: [group()] });
    await setGroupExposed(G1, true);
    expect(set).toHaveBeenCalledWith(G1, true);
    expect($networks.getValue()).toMatchObject({ mineGroups: [{ exposed: true }], groups: [{ id: G1 }], busyIds: [] });

    set.mockRejectedValueOnce(new ApiError("Saved networks not found", 404, "not_found"));
    await setGroupExposed(G1, false);
    expect($networks.getValue()).toMatchObject({ mineGroups: [{ exposed: true }], error: "Saved networks not found", busyIds: [] });
  });

  it("reads the player module's source files once, when asked, and shows the one picked (#932)", async () => {
    const sources = { module: "armata-tnn.mjs", entry: "src/a.ts", bytes: 10, files: [{ path: "src/a.ts", imports: [], source: "" }], libraries: [] };
    const read = vi.spyOn(moduleSourcesApiClient, "playerModule").mockRejectedValueOnce(new ApiError("Not found", 404, "not_found")).mockResolvedValue(sources);
    await loadModuleSources();
    expect($networks.getValue()).toMatchObject({ moduleStatus: "error", moduleSources: null, error: "Not found" });
    await loadModuleSources();
    await loadModuleSources();
    expect(read).toHaveBeenCalledTimes(2);
    expect($networks.getValue()).toMatchObject({ moduleStatus: "ready", moduleSources: sources, error: null, moduleFile: null });
    showModuleFile("src/a.ts");
    expect($networks.getValue().moduleFile).toBe("src/a.ts");
  });
});
