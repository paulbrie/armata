import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { startState } from "@/lib/armata/tnn/es";
import { shapeOf } from "@/lib/armata/tnn/commander";
import { weightCount } from "@/lib/armata/tnn/net";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { users } = await import("@/lib/db/schema");
const tnn = await import("@/services/server/tnnService");
const agentsService = await import("@/services/server/agentsService");

const exam = { games: 2, wins: 1, losses: 0, lead: 12, fitness: 1.5 };
const line = (gen: number) => ({ gen, exam, mean: 0.5, top: 1, seconds: 100 });

describe("tnnService", () => {
  let ana: { sub: string; role: "user" };
  let bob: { sub: string; role: "user" };
  let admin: { sub: string; role: "admin" };

  beforeAll(async () => {
    const rows = await db
      .insert(users)
      .values([{ email: "ana@example.com" }, { email: "bob@example.com" }, { email: "boss@example.com", role: "admin" }])
      .returning({ id: users.id });
    ana = { sub: rows[0]!.id, role: "user" };
    bob = { sub: rows[1]!.id, role: "user" };
    admin = { sub: rows[2]!.id, role: "admin" };
  });

  let trainingId: string;
  let networkId: string;

  it("queues a training with the defaults filled in; owners and admins see it", async () => {
    const training = await tnn.createTraining(ana, { name: " Scout ", config: { generations: 2 } });
    trainingId = training.id;
    expect(training).toMatchObject({
      name: "Scout",
      status: "queued",
      generation: 0,
      best: null,
      history: [],
      config: { generations: 2, hidden: 6, pop: 8, mapPool: ["1", "2", "3", "4", "5", "6"] },
    });
    expect((await tnn.listTrainings(ana)).map((item) => item.id)).toEqual([trainingId]);
    expect(await tnn.listTrainings(bob)).toEqual([]);
    expect((await tnn.listTrainings(admin)).map((item) => item.id)).toEqual([trainingId]);
    await expect(tnn.getTraining(bob, trainingId)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("is claimed by the trainer, which writes its progress and its generations", async () => {
    const claimed = await tnn.claimNextTraining();
    expect(claimed).toMatchObject({ id: trainingId, status: "running" });
    expect(claimed!.startedAt).toBeInstanceOf(Date);
    expect(await tnn.claimNextTraining()).toBeNull();

    const n = weightCount(shapeOf(6));
    const state = startState(new Array(n).fill(0.1), 1);
    await tnn.saveStartState(trainingId, state);
    await tnn.setTrainingProgress(trainingId, { gen: 1, played: 3, games: 18, last: { seed: "2", us: 10, them: 20, result: null, seconds: 90 } });
    state.gen = 1;
    state.best = { w: new Array(n).fill(0.2), exam, gen: 1 };
    await tnn.saveGeneration(trainingId, state, line(1));
    await tnn.saveGeneration(trainingId, { ...state, gen: 2 }, line(2));

    const training = await tnn.getTraining(ana, trainingId);
    expect(training).toMatchObject({ status: "running", generation: 2, best: { gen: 1, exam }, progress: { played: 3 } });
    expect(training.history.map((item) => item.gen)).toEqual([1, 2]);
    expect(await tnn.trainingStatus(trainingId)).toBe("running");
  });

  it("stops (after the game under way) and won't be deleted while running", async () => {
    await expect(tnn.deleteTraining(ana, trainingId)).rejects.toBeInstanceOf(ConflictError);
    const { training } = await tnn.trainingAction(ana, trainingId, { action: "stop" });
    expect(training.status).toBe("stopping");
    await expect(tnn.trainingAction(ana, trainingId, { action: "stop" })).rejects.toBeInstanceOf(ConflictError);
    await tnn.endTraining(trainingId, "stopped");
    expect((await tnn.getTraining(ana, trainingId)).progress).toBeNull();
  });

  it("keeps its best network, which an agent can then play", async () => {
    const { network, training } = await tnn.trainingAction(ana, trainingId, { action: "keep", name: "Scout gen 1" });
    networkId = network!.id;
    expect(network).toMatchObject({ name: "Scout gen 1", hidden: 6, generation: 1, exam, trainingId });
    expect(network!.weights.every((weight) => weight === 0.2)).toBe(true);
    expect(training.networkIds).toEqual([networkId]);
    expect((await tnn.listNetworks(ana)).map((item) => item.id)).toEqual([networkId]);
    expect(await tnn.listNetworks(bob)).toEqual([]);

    await expect(
      agentsService.createAgent(bob, { name: "Net", credential: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", commander: "tnn", networkId }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(agentsService.createAgent(ana, { name: "Net", credential: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", commander: "tnn" })).rejects.toBeInstanceOf(
      ValidationError,
    );
    const agent = await agentsService.createAgent(ana, { name: "Net", credential: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", commander: "tnn", networkId });
    expect(agent).toMatchObject({ commander: "tnn", networkId });
    // switching to Claude keeps the network; back to tnn needs none given
    await agentsService.updateAgent(ana, agent.id, { commander: "claude" });
    await expect(agentsService.updateAgent(ana, agent.id, { commander: "tnn" })).resolves.toMatchObject({ networkId });
    expect((await tnn.getNetworkRow(networkId))!.name).toBe("Scout gen 1");
  });

  it("resumes with more generations, and a new training can start from a kept network", async () => {
    const { training } = await tnn.trainingAction(ana, trainingId, { action: "resume", generations: 5 });
    expect(training).toMatchObject({ status: "queued", config: { generations: 7 } });

    const from = await tnn.createTraining(ana, { name: "Scout II", config: { hidden: 2 }, fromNetworkId: networkId });
    expect(from).toMatchObject({ fromNetworkId: networkId, config: { hidden: 6 } });
    await expect(tnn.createTraining(bob, { name: "Theft", config: {}, fromNetworkId: networkId })).rejects.toBeInstanceOf(NotFoundError);
    const row = await tnn.claimNextTraining();
    expect(row!.id).toBe(trainingId);
    expect((await tnn.startingWeights(row!)) ?? null).toBeNull();
  });

  it("recovers what a dead trainer left: running → queued, stopping → stopped", async () => {
    await tnn.trainingAction(ana, trainingId, { action: "stop" });
    await tnn.recoverTrainings();
    expect(await tnn.trainingStatus(trainingId)).toBe("stopped");
    await tnn.trainingAction(ana, trainingId, { action: "resume" });
    await tnn.claimNextTraining();
    await tnn.requeueTraining(trainingId);
    expect(await tnn.trainingStatus(trainingId)).toBe("queued");
  });

  it("renames and deletes networks (agents playing one lose it), and deletes trainings", async () => {
    await expect(tnn.renameNetwork(bob, networkId, { name: "Mine" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(tnn.renameNetwork(ana, networkId, { name: "Scout v1" })).resolves.toMatchObject({ name: "Scout v1" });
    await tnn.deleteNetwork(ana, networkId);
    expect(await tnn.listNetworks(ana)).toEqual([]);
    const [agent] = await agentsService.listAgents(ana);
    expect(agent).toMatchObject({ commander: "tnn", networkId: null });

    await tnn.trainingAction(ana, trainingId, { action: "stop" });
    await tnn.deleteTraining(ana, trainingId);
    await expect(tnn.getTraining(ana, trainingId)).rejects.toBeInstanceOf(NotFoundError);
  });
});
