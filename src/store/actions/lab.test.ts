import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { $lab, initialLabState } from "@/store/subjects";
import {
  keepNetwork,
  loadLab,
  loadNetworks,
  refreshTrainings,
  removeNetwork,
  removeTraining,
  resumeTraining,
  startLab,
  startTraining,
  stopLab,
  stopTraining,
} from "@/store/actions/lab";
import { networksApiClient, trainingsApiClient } from "@/services/client/tnn-api-client";
import { ApiError } from "@/services/client/base-api-client";
import { TrainingConfigSchema, type PublicNetwork, type PublicTraining } from "@/schemas/entities/tnn";

const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";
const N1 = "33333333-3333-4333-8333-333333333333";

const training = (overrides: Partial<PublicTraining> = {}): PublicTraining => ({
  id: T1,
  name: "Scout",
  status: "running",
  runner: "server",
  leaseUntil: null,
  config: TrainingConfigSchema.parse({}),
  fromNetworkId: null,
  generation: 0,
  best: null,
  history: [],
  progress: null,
  error: null,
  networkIds: [],
  createdAt: "2026-12-03T10:00:00.000Z",
  startedAt: null,
  finishedAt: null,
  updatedAt: "2026-12-03T10:00:00.000Z",
  ...overrides,
});
const network = (overrides: Partial<PublicNetwork> = {}): PublicNetwork => ({
  id: N1,
  name: "Scout gen 3",
  hidden: 6,
  inputVersion: 1,
  weights: [0.1],
  trainingId: T1,
  generation: 3,
  exam: null,
  exposedAt: null,
  createdAt: "2026-12-03T10:00:00.000Z",
  ...overrides,
});

describe("lab actions", () => {
  beforeEach(() => {
    $lab.next(initialLabState());
    vi.restoreAllMocks();
  });
  afterEach(() => stopLab());

  it("loads trainings and networks, selecting the newest training", async () => {
    vi.spyOn(trainingsApiClient, "list").mockResolvedValue({ trainings: [training({ id: T2 }), training()], serverTraining: true });
    vi.spyOn(networksApiClient, "list").mockResolvedValue({ networks: [network()] });
    await loadLab();
    expect($lab.getValue()).toMatchObject({ status: "ready", selectedId: T2, networks: [{ id: N1 }] });
  });

  it("knows when the server doesn't play trainings (production, #456)", async () => {
    vi.spyOn(trainingsApiClient, "list").mockResolvedValue({ trainings: [], serverTraining: false });
    vi.spyOn(networksApiClient, "list").mockResolvedValue({ networks: [] });
    await loadLab();
    expect($lab.getValue()).toMatchObject({ status: "ready", serverTraining: false });
  });

  it("sends an expired session to the login page", async () => {
    vi.spyOn(trainingsApiClient, "list").mockRejectedValue(new ApiError("Not signed in", 401, "unauthorized"));
    vi.spyOn(networksApiClient, "list").mockResolvedValue({ networks: [] });
    const navigate = vi.fn();
    await startLab({ navigate });
    expect(navigate).toHaveBeenCalledWith("/login?next=%2Flab");
  });

  it("refreshes the trainings only while one is under way", async () => {
    const list = vi.spyOn(trainingsApiClient, "list").mockResolvedValue({ trainings: [training({ generation: 1 })], serverTraining: true });
    $lab.getValue().trainings = [training({ status: "finished" })];
    await refreshTrainings();
    expect(list).not.toHaveBeenCalled();
    $lab.getValue().trainings = [training()];
    await refreshTrainings();
    expect($lab.getValue().trainings[0]!.generation).toBe(1);
  });

  it("starts a training (selected), or keeps the form's error", async () => {
    $lab.getValue().trainings = [training({ id: T2 })];
    vi.spyOn(trainingsApiClient, "create").mockResolvedValueOnce({ training: training({ status: "queued" }) });
    await expect(startTraining({ name: "Scout", config: {} })).resolves.toBe(T1);
    expect($lab.getValue()).toMatchObject({ creating: false, selectedId: T1, trainings: [{ id: T1 }, { id: T2 }] });

    vi.spyOn(trainingsApiClient, "create").mockRejectedValueOnce(
      new ApiError("Invalid input", 400, "validation_error", [{ path: "config.pop", message: "An even number" }]),
    );
    await expect(startTraining({ name: "Odd", config: { pop: 3 } })).resolves.toBeNull();
    expect($lab.getValue().formError).toBe("An even number");
  });

  it("stops, resumes, keeps a network, deletes", async () => {
    $lab.getValue().trainings = [training()];
    vi.spyOn(trainingsApiClient, "act")
      .mockResolvedValueOnce({ training: training({ status: "stopping" }), network: null })
      .mockResolvedValueOnce({ training: training({ status: "queued" }), network: null })
      .mockResolvedValueOnce({ training: training({ networkIds: [N1] }), network: network() });
    await stopTraining(T1);
    expect($lab.getValue().trainings[0]!.status).toBe("stopping");
    await resumeTraining(T1, 10);
    expect(trainingsApiClient.act).toHaveBeenLastCalledWith(T1, { action: "resume", generations: 10 });
    await expect(keepNetwork(T1, "Scout gen 3")).resolves.toBe(true);
    expect($lab.getValue()).toMatchObject({ networks: [{ id: N1 }], trainings: [{ networkIds: [N1] }], busyIds: [] });

    vi.spyOn(networksApiClient, "remove").mockResolvedValue({ ok: true });
    await removeNetwork(N1);
    expect($lab.getValue()).toMatchObject({ networks: [], trainings: [{ networkIds: [] }] });
    vi.spyOn(trainingsApiClient, "remove").mockResolvedValue({ ok: true });
    await removeTraining(T1);
    expect($lab.getValue()).toMatchObject({ trainings: [], selectedId: null });
  });

  it("shows a refused action's reason", async () => {
    $lab.getValue().trainings = [training()];
    vi.spyOn(trainingsApiClient, "remove").mockRejectedValue(new ApiError("Stop the training first", 409, "conflict"));
    await removeTraining(T1);
    expect($lab.getValue()).toMatchObject({ error: "Stop the training first", trainings: [{ id: T1 }] });
  });

  it("loads only the networks (the agents page's picker)", async () => {
    vi.spyOn(networksApiClient, "list").mockResolvedValue({ networks: [network()] });
    await loadNetworks();
    expect($lab.getValue().networks).toHaveLength(1);
  });
});
