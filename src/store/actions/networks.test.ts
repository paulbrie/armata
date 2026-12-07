import { beforeEach, describe, expect, it, vi } from "vitest";
import { $auth, $networks, initialAuthState, initialNetworksPageState } from "@/store/subjects";
import { openNetworksPage, setNetworkExposed } from "@/store/actions/networks";
import { authApiClient } from "@/services/client/auth-api-client";
import { exposedNetworksApiClient, networksApiClient } from "@/services/client/tnn-api-client";
import { ApiError } from "@/services/client/base-api-client";
import type { ExposedNetwork, PublicNetwork } from "@/schemas/entities/tnn";

const N1 = "11111111-1111-4111-8111-111111111111";
const N2 = "22222222-2222-4222-8222-222222222222";
const exam = { games: 8, wins: 8, losses: 0, lead: 109, fitness: 5.59 };
const exposed = (patch: Partial<ExposedNetwork> = {}): ExposedNetwork => ({
  id: N1,
  name: "H.16",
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
const user = { id: "33333333-3333-4333-8333-333333333333", email: "ana@example.com", role: "user" as const, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" };

describe("networks page actions", () => {
  beforeEach(() => {
    $networks.next(initialNetworksPageState());
    $auth.next(initialAuthState());
    vi.restoreAllMocks();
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
});
