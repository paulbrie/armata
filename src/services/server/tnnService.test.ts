import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { startState } from "@/lib/armata/tnn/es";
import { shapeOf } from "@/lib/armata/tnn/commander";
import { outputBiasIndex, weightCount } from "@/lib/armata/tnn/net";
import { outputsOf, OUTPUTS } from "@/lib/armata/tnn/policy";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { tnnNetworks, users } = await import("@/lib/db/schema");
const { eq } = await import("drizzle-orm");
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
      .values([
        { email: "ana@example.com", name: " Ana Lopes ", status: "approved" },
        { email: "bob@example.com", status: "approved" },
        { email: "boss@example.com", role: "admin", status: "approved" },
      ])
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

  it("trains and keeps a network as the version it was asked to play (#416), one with the current outputs only", async () => {
    await expect(tnn.createTraining(ana, { name: "Old", config: { version: 2 } })).rejects.toThrow(/Version 2 can't be trained: 3, 4, 5/);
    await expect(tnn.createTraining(ana, { name: "Odd", config: { version: 9 } })).rejects.toBeInstanceOf(ValidationError);
    const training = await tnn.createTraining(ana, { name: "As tested", config: { generations: 1, version: 3 } });
    expect(training.config.version).toBe(3);
    const n = weightCount(shapeOf(6));
    const state = startState(new Array(n).fill(0.1), 1);
    await tnn.saveStartState(training.id, state);
    await tnn.saveGeneration(training.id, { ...state, gen: 1, best: { w: new Array(n).fill(0.3), exam, gen: 1 } }, line(1));
    const { network } = await tnn.trainingAction(ana, training.id, { action: "keep", name: "As tested.1" });
    expect(network).toMatchObject({ inputVersion: 3, generation: 1 });
    await tnn.deleteNetwork(ana, network!.id);
    await tnn.deleteTraining(ana, training.id);
  });

  it("seeds a version 5 network playing its output biases, and trains it only as version 5 (#416)", async () => {
    const seeded = await tnn.seedNetwork(ana, { name: "Rush", version: 5, hidden: 6, biases: { attack: 1, "want.tank": 1.1 } });
    const shape = shapeOf(6, 5);
    expect(seeded).toMatchObject({ name: "Rush", hidden: 6, inputVersion: 5, generation: null, trainingId: null, exam: null });
    expect(seeded.weights).toHaveLength(weightCount(shape));
    const attack = outputsOf(5).findIndex((output) => output.id === "attack");
    expect(seeded.weights[outputBiasIndex(shape, attack)]).toBe(1);
    // the hidden layer's links to the outputs are 0: the outputs are the biases
    const firstLayer = shape.inputs * 6 + 6;
    expect(seeded.weights.slice(firstLayer, firstLayer + 6 * shape.outputs).every((weight) => weight === 0)).toBe(true);
    expect(seeded.weights.slice(0, firstLayer).some((weight) => weight !== 0)).toBe(true);
    await expect(tnn.seedNetwork(ana, { name: "Odd", version: 5, hidden: 6, biases: { dear: 1 } })).rejects.toThrow(/no output “dear”/);
    await expect(tnn.seedNetwork(ana, { name: "Old", version: 2, hidden: 6, biases: {} })).rejects.toBeInstanceOf(ValidationError);
    // trained from as version 5, never as 4 (its outputs mean other things), and a version 4 network not as 5
    const training = await tnn.createTraining(ana, { name: "Rush training", config: { version: 5 }, fromNetworkId: seeded.id });
    expect(training.config.version).toBe(5);
    await expect(tnn.createTraining(ana, { name: "Mixed", config: { version: 4 }, fromNetworkId: seeded.id })).rejects.toThrow(/outputs mean other things/);
    await expect(tnn.createTraining(ana, { name: "Mixed", config: { version: 5 }, fromNetworkId: networkId })).rejects.toThrow(/outputs mean other things/);
    await tnn.deleteTraining(ana, training.id);
    await tnn.deleteNetwork(ana, seeded.id);
  });

  it("seeds a version 6 network that moves with what it sees, and trains it against a rival in a browser only (#416)", async () => {
    const seeded = await tnn.seedNetwork(ana, { name: "Six", version: 6, hidden: 6, biases: { attack: 1 }, links: 0.2 });
    const shape = shapeOf(6, 6);
    expect(shape.inputs).toBeGreaterThan(shapeOf(6, 5).inputs);
    expect(seeded.weights).toHaveLength(weightCount(shape));
    // `links`: the hidden layer's links to the outputs random, so the outputs aren't just the biases
    const firstLayer = shape.inputs * 6 + 6;
    expect(seeded.weights.slice(firstLayer, firstLayer + 6 * shape.outputs).filter((weight) => weight !== 0).length).toBeGreaterThan(50);
    expect(seeded.weights[outputBiasIndex(shape, outputsOf(6).findIndex((output) => output.id === "attack"))]).toBe(1);
    // its own family: not trained from (or as) version 5
    await expect(tnn.createTraining(ana, { name: "Mixed", config: { version: 5 }, fromNetworkId: seeded.id })).rejects.toThrow(/outputs mean other things/);
    // a rival: browser trainings only, and a kept network of the person's
    const rival = { name: "Duels", config: { version: 6, rival: seeded.id }, fromNetworkId: seeded.id };
    await expect(tnn.createTraining(ana, { ...rival, runner: "server" })).rejects.toThrow(/browser/);
    await expect(tnn.createTraining(ana, { ...rival, runner: "browser", config: { version: 6, rival: "00000000-0000-4000-8000-000000000000" } })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const training = await tnn.createTraining(ana, { ...rival, runner: "browser" });
    expect(training.config.rival).toBe(seeded.id);
    await tnn.deleteTraining(ana, training.id);
    await tnn.deleteNetwork(ana, seeded.id);
  });

  it("derives a network with some outputs nudged (the bridge's what-if, #416): the owner's alone, known outputs only", async () => {
    const derived = await tnn.deriveNetwork(ana, { networkId, name: "Scout dear+2", tweak: { dear: 2 } });
    expect(derived).toMatchObject({ name: "Scout dear+2", hidden: 6, generation: 1, exam: null, trainingId });
    const shape = shapeOf(6);
    const dear = OUTPUTS.findIndex((output) => output.id === "dear");
    expect(derived.weights[outputBiasIndex(shape, dear)]).toBeCloseTo(2.2);
    expect(derived.weights.filter((weight) => weight === 0.2)).toHaveLength(weightCount(shape) - 1);
    await expect(tnn.deriveNetwork(bob, { networkId, name: "Theft", tweak: { dear: 1 } })).rejects.toBeInstanceOf(NotFoundError);
    await expect(tnn.deriveNetwork(ana, { networkId, name: "Odd", tweak: { courage: 1 } })).rejects.toThrow(/no output “courage”/);
    await tnn.deleteNetwork(ana, derived.id);
  });

  it("exposes a network on the public page (#416): its owner's call; anyone lists it, with who trained it, downloads its file, and plays it (#910)", async () => {
    expect(await tnn.listExposedNetworks()).toEqual([]);
    await expect(tnn.getExposedNetworkFile(networkId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(tnn.setNetworkExposed(bob, networkId, { exposed: true })).rejects.toBeInstanceOf(NotFoundError);

    const exposed = await tnn.setNetworkExposed(ana, networkId, { exposed: true });
    expect(exposed.exposedAt).not.toBeNull();
    expect(exposed.named).toBe(true);
    // exposing again keeps its date
    expect((await tnn.setNetworkExposed(ana, networkId, { exposed: true })).exposedAt).toBe(exposed.exposedAt);

    const [listed, ...others] = await tnn.listExposedNetworks();
    expect(others).toEqual([]);
    expect(listed).toEqual({
      id: networkId,
      name: "Scout gen 1",
      hidden: 6,
      inputVersion: expect.any(Number),
      weightCount: weightCount(shapeOf(6)),
      generation: 1,
      exam,
      exposedAt: exposed.exposedAt,
      trainedBy: "Ana Lopes",
    });
    expect(listed).not.toHaveProperty("weights");
    expect(JSON.stringify(listed)).not.toContain("ana@example.com");

    // #910: shown, anyone's agent may play it; taken off later, the agent keeps it
    const theirs = await agentsService.createAgent(bob, { name: "Borrowed", credential: "cccccccccccccccccccccccccccccccc", commander: "tnn", networkId });
    expect(theirs).toMatchObject({ commander: "tnn", networkId });

    const file = await tnn.getExposedNetworkFile(networkId);
    expect(file).toMatchObject({ format: "armata-tnn-network", id: networkId, name: "Scout gen 1", hidden: 6, decideEveryS: 20 });
    expect(file.weights).toHaveLength(weightCount(shapeOf(6)));
    expect(file.outputs.map((output) => output.id)).toEqual(OUTPUTS.map((output) => output.id));

    // #914: one shown before its owner was told their name goes with it (before #910) names no one, until they tick it again
    await db.update(tnnNetworks).set({ ownerNamed: false }).where(eq(tnnNetworks.id, networkId));
    expect((await tnn.listExposedNetworks())[0]!.trainedBy).toBeNull();
    expect((await tnn.setNetworkExposed(ana, networkId, { exposed: true })).named).toBe(true);
    expect((await tnn.listExposedNetworks())[0]!.trainedBy).toBe("Ana Lopes");
    // an admin's tick names no one either
    await tnn.setNetworkExposed(admin, networkId, { exposed: false });
    expect((await tnn.setNetworkExposed(admin, networkId, { exposed: true })).named).toBe(false);
    expect((await tnn.listExposedNetworks())[0]!.trainedBy).toBeNull();

    // an admin may take it off too; then it is gone for everyone
    expect((await tnn.setNetworkExposed(admin, networkId, { exposed: false })).exposedAt).toBeNull();
    expect(await tnn.listExposedNetworks()).toEqual([]);
    await expect(tnn.getExposedNetworkFile(networkId)).rejects.toBeInstanceOf(NotFoundError);
    expect((await agentsService.getAgentRow(bob, theirs.id)).networkId).toBe(networkId);
    // switched to another commander and back, the agent that holds it picks it again (#917)
    await agentsService.updateAgent(bob, theirs.id, { commander: "scripted" });
    expect(await agentsService.updateAgent(bob, theirs.id, { commander: "tnn", networkId })).toMatchObject({ commander: "tnn", networkId });
    // but no other agent picks it now
    await expect(
      agentsService.createAgent(bob, { name: "Late", credential: "ffffffffffffffffffffffffffffffff", commander: "tnn", networkId }),
    ).rejects.toThrow(/isn't yours nor shared/);
    // #928: nor is it slipped in under another commander, to be "the one it holds" once switched
    const sly = { name: "Sly", credential: "ffffffffffffffffffffffffffffffff" };
    await expect(agentsService.createAgent(bob, { ...sly, commander: "claude", networkId })).rejects.toThrow(/isn't yours nor shared/);
    const slyAgent = await agentsService.createAgent(bob, { ...sly, commander: "scripted" });
    await expect(agentsService.updateAgent(bob, slyAgent.id, { networkId })).rejects.toThrow(/isn't yours nor shared/);
    await expect(agentsService.updateAgent(bob, slyAgent.id, { commander: "tnn" })).rejects.toThrow(/Pick the network/);
    await agentsService.deleteAgent(bob, slyAgent.id);
    await agentsService.deleteAgent(bob, theirs.id);
  });

  it("resumes with more generations, and a new training can start from a kept network", async () => {
    // it has played 2: 999 more would go past the 1000 a training may have
    await expect(tnn.trainingAction(ana, trainingId, { action: "resume", generations: 999 })).rejects.toThrow("At most 998 more");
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

  describe("played in a browser (the lab page, under a lease)", () => {
    const n = weightCount(shapeOf(0));
    const state = (gen: number) => ({ ...startState(new Array(n).fill(0.1), 3), gen });
    let id: string;

    it("is created for a browser; the server's trainer leaves it alone", async () => {
      const training = await tnn.createTraining(ana, { name: "Here", config: { hidden: 0, generations: 3 }, runner: "browser" });
      id = training.id;
      expect(training).toMatchObject({ runner: "browser", status: "queued", leaseUntil: null });
      const claimed: string[] = [];
      for (let row = await tnn.claimNextTraining(); row; row = await tnn.claimNextTraining()) claimed.push(row.id);
      expect(claimed).not.toContain(id);
      await expect(tnn.claimBrowserTraining(bob, id)).rejects.toBeInstanceOf(NotFoundError);
    });

    it("is claimed by one tab at a time, which reports under its lease", async () => {
      const { training, run } = await tnn.claimBrowserTraining(ana, id);
      expect(training).toMatchObject({ status: "running", runner: "browser" });
      expect(Date.parse(training.leaseUntil!)).toBeGreaterThan(Date.now() + tnn.LEASE_MS - 5000);
      expect(run).toMatchObject({ config: { hidden: 0 }, state: null, from: null });
      await expect(tnn.claimBrowserTraining(admin, id)).rejects.toThrow(/Another browser tab/);

      const leaseId = run.leaseId;
      await expect(tnn.reportBrowserTraining(ana, id, { op: "status", leaseId })).resolves.toMatchObject({ status: "running" });
      await expect(tnn.reportBrowserTraining(ana, id, { op: "status", leaseId: crypto.randomUUID() })).rejects.toBeInstanceOf(ConflictError);
      await expect(tnn.reportBrowserTraining(ana, id, { op: "start", leaseId, state: { ...state(0), w: [1] } })).rejects.toBeInstanceOf(ValidationError);
      await tnn.reportBrowserTraining(ana, id, { op: "start", leaseId, state: state(0) });
      await tnn.reportBrowserTraining(ana, id, { op: "progress", leaseId, progress: { gen: 1, played: 2, games: 9, last: null } });
      await tnn.reportBrowserTraining(ana, id, { op: "generation", leaseId, state: { ...state(1), best: { w: state(1).w, exam, gen: 1 } }, line: line(1) });
      // the same generation again (a retried request) changes nothing; a gap is refused
      await tnn.reportBrowserTraining(ana, id, { op: "generation", leaseId, state: state(1), line: line(1) });
      await expect(tnn.reportBrowserTraining(ana, id, { op: "generation", leaseId, state: state(3), line: line(3) })).rejects.toBeInstanceOf(ConflictError);
      await expect(tnn.reportBrowserTraining(ana, id, { op: "generation", leaseId, state: state(2), line: line(3) })).rejects.toBeInstanceOf(ValidationError);

      const after = await tnn.getTraining(ana, id);
      expect(after).toMatchObject({ generation: 1, best: { gen: 1 }, progress: { played: 2 } });
      expect(after.history.map((item) => item.gen)).toEqual([1]);

      // a person stops it: the tab hears "stopping", ends it
      await expect(tnn.trainingAction(ana, id, { action: "stop" })).resolves.toMatchObject({ training: { status: "stopping" } });
      await expect(tnn.reportBrowserTraining(ana, id, { op: "status", leaseId })).resolves.toMatchObject({ status: "stopping" });
      await expect(tnn.reportBrowserTraining(ana, id, { op: "end", leaseId, status: "stopped" })).resolves.toEqual({ status: "stopped", leaseUntil: null });
      expect(await tnn.getTraining(ana, id)).toMatchObject({ status: "stopped", leaseUntil: null, progress: null });
      await expect(tnn.reportBrowserTraining(ana, id, { op: "status", leaseId })).rejects.toBeInstanceOf(ConflictError);
    });

    it("carries on from its last generation in the next tab; a tab that went quiet is taken over", async () => {
      await expect(tnn.claimBrowserTraining(ana, id)).rejects.toThrow(/resume it first/);
      await tnn.trainingAction(ana, id, { action: "resume", generations: 2 });
      const first = await tnn.claimBrowserTraining(ana, id);
      expect(first.run.state).toMatchObject({ gen: 1 });

      // the tab let it go (left the page): back in the queue
      await expect(tnn.reportBrowserTraining(ana, id, { op: "release", leaseId: first.run.leaseId })).resolves.toMatchObject({ status: "queued" });

      const second = await tnn.claimBrowserTraining(ana, id);
      const { tnnTrainings } = await import("@/lib/db/schema");
      const { eq } = await import("drizzle-orm");
      await db.update(tnnTrainings).set({ leaseUntil: new Date(Date.now() - 1000) }).where(eq(tnnTrainings.id, id));
      expect(await tnn.getTraining(ana, id)).toMatchObject({ status: "running" });
      const third = await tnn.claimBrowserTraining(ana, id);
      await expect(tnn.reportBrowserTraining(ana, id, { op: "status", leaseId: second.run.leaseId })).rejects.toThrow(/no longer holds/);

      // stopped while no tab plays it: at once
      await db.update(tnnTrainings).set({ leaseUntil: new Date(Date.now() - 1000) }).where(eq(tnnTrainings.id, id));
      await expect(tnn.trainingAction(ana, id, { action: "stop" })).resolves.toMatchObject({ training: { status: "stopped" } });
      await expect(tnn.reportBrowserTraining(ana, id, { op: "status", leaseId: third.run.leaseId })).rejects.toBeInstanceOf(ConflictError);
    });

    it("moves between the server and a browser when resumed", async () => {
      await tnn.trainingAction(ana, id, { action: "resume", runner: "server" });
      await expect(tnn.claimBrowserTraining(ana, id)).rejects.toThrow(/runs on the server/);
      expect((await tnn.claimNextTraining())!.id).toBe(id);
      await tnn.endTraining(id, "stopped");
      await tnn.trainingAction(ana, id, { action: "resume", runner: "browser" });
      expect(await tnn.getTraining(ana, id)).toMatchObject({ runner: "browser", status: "queued" });
      // a dead server trainer's recovery doesn't touch browser trainings
      await tnn.claimBrowserTraining(ana, id);
      await tnn.recoverTrainings();
      expect(await tnn.trainingStatus(id)).toBe("running");
    });

    it("stops for good when the tab asked to stop went away: it can be resumed or deleted (#413)", async () => {
      // running in a tab (the test before), asked to stop; the tab is closed before it hears it
      await expect(tnn.trainingAction(ana, id, { action: "stop" })).resolves.toMatchObject({ training: { status: "stopping" } });
      const { tnnTrainings } = await import("@/lib/db/schema");
      const { eq } = await import("drizzle-orm");
      await db.update(tnnTrainings).set({ leaseUntil: new Date(Date.now() - 1000) }).where(eq(tnnTrainings.id, id));
      expect((await tnn.listTrainings(ana)).find((training) => training.id === id)).toMatchObject({ status: "stopped", leaseUntil: null });
      await expect(tnn.claimBrowserTraining(ana, id)).rejects.toThrow(/stopped: resume it first/);
      await tnn.deleteTraining(ana, id);
      await expect(tnn.getTraining(ana, id)).rejects.toBeInstanceOf(NotFoundError);
    });
  });
});
