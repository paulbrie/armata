import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ConflictError, NotFoundError } from "@/lib/errors";
import { rawSampleViews, sampleContext } from "@/lib/armata/fixtures";
import { LiveTracker } from "@/lib/armata/live";
import { PlainViewSchema } from "@/schemas/armata/view";
import type { DecisionRecord } from "@/lib/armata/runner";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { battles, decisions, users } = await import("@/lib/db/schema");
const { eq } = await import("drizzle-orm");
const agentsService = await import("@/services/server/agentsService");
const battlesService = await import("@/services/server/battlesService");

const CREDENTIAL = "0123456789abcdef0123456789abcdef";

describe("agentsService and battlesService", () => {
  let ana: { sub: string; role: "user" };
  let bob: { sub: string; role: "user" };
  let admin: { sub: string; role: "admin" };

  beforeAll(async () => {
    const rows = await db
      .insert(users)
      .values([{ email: "ana@example.com", status: "approved" }, { email: "bob@example.com", status: "approved" }, { email: "boss@example.com", role: "admin", status: "approved" }])
      .returning({ id: users.id });
    ana = { sub: rows[0]!.id, role: "user" };
    bob = { sub: rows[1]!.id, role: "user" };
    admin = { sub: rows[2]!.id, role: "admin" };
  });

  let agentId: string;

  it("connects an AI: the credential normalized and never shown, the defaults applied", async () => {
    const agent = await agentsService.createAgent(ana, { name: " Claude ", credential: ` ${CREDENTIAL.toUpperCase()} `, model: "haiku" });
    agentId = agent.id;
    expect(agent).toMatchObject({
      name: "Claude",
      commander: "claude",
      model: "haiku",
      decisionIntervalS: 15,
      enabled: true,
      status: "offline",
      credentialHint: "cdef",
    });
    expect(JSON.stringify(agent)).not.toContain(CREDENTIAL);
  });

  it("refuses the same AI twice, and a bad credential", async () => {
    await expect(agentsService.createAgent(bob, { name: "Again", credential: CREDENTIAL })).rejects.toBeInstanceOf(ConflictError);
    await expect(agentsService.createAgent(bob, { name: "Bad", credential: "xyz" })).rejects.toThrow();
  });

  it("shows owners their own AIs and admins every AI; others get a 404", async () => {
    expect((await agentsService.listAgents(ana)).map((agent) => agent.id)).toEqual([agentId]);
    expect(await agentsService.listAgents(bob)).toEqual([]);
    expect((await agentsService.listAgents(admin)).map((agent) => agent.id)).toEqual([agentId]);
    await expect(agentsService.updateAgent(bob, agentId, { enabled: false })).rejects.toBeInstanceOf(NotFoundError);
    await expect(agentsService.deleteAgent(bob, agentId)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("changes settings (an empty model means the CLI's default)", async () => {
    const agent = await agentsService.updateAgent(ana, agentId, { commander: "scripted", model: "", decisionIntervalS: 30 });
    expect(agent).toMatchObject({ commander: "scripted", model: null, decisionIntervalS: 30 });
    await expect(agentsService.updateAgent(ana, agentId, { decisionIntervalS: 2 })).rejects.toThrow();
  });

  it("keeps general instructions without restarting the agent (updatedAt stays), and gives them to the worker", async () => {
    const [before] = await agentsService.listRunnableAgents();
    const saved = await agentsService.updateAgent(ana, agentId, { generalInstructions: "  Prefer helicopters to move troops quickly  " });
    expect(saved.generalInstructions).toBe("Prefer helicopters to move troops quickly");
    expect(saved.updatedAt).toBe(before!.updatedAt.toISOString());
    expect(await agentsService.agentGeneralInstructions(agentId)).toBe("Prefer helicopters to move troops quickly");
    // #464: up to 10,000 characters, the database's limit too
    const long = await agentsService.updateAgent(ana, agentId, { generalInstructions: "x".repeat(10_000) });
    expect(long.generalInstructions).toHaveLength(10_000);
    await expect(agentsService.updateAgent(ana, agentId, { generalInstructions: "x".repeat(10_001) })).rejects.toThrow(/under 10,000/);
    await agentsService.updateAgent(ana, agentId, { generalInstructions: "Prefer helicopters to move troops quickly" });
    await expect(agentsService.updateAgent(bob, agentId, { generalInstructions: "mine now" })).rejects.toBeInstanceOf(NotFoundError);

    // with a setting, it is a settings change (the worker restarts the agent)
    await new Promise((resolve) => setTimeout(resolve, 5));
    const changed = await agentsService.updateAgent(ana, agentId, { generalInstructions: "", decisionIntervalS: 20 });
    expect(changed).toMatchObject({ generalInstructions: "", decisionIntervalS: 20 });
    expect(changed.updatedAt).not.toBe(before!.updatedAt.toISOString());
    expect(await agentsService.agentGeneralInstructions(agentId)).toBe("");
    expect(await agentsService.agentGeneralInstructions("00000000-0000-4000-8000-000000000000")).toBe("");
  });

  it("keeps an agent's own doctrine without restarting it, and gives it to the worker; the built-in text is no doctrine (#442)", async () => {
    const { DOCTRINE } = await import("@/lib/armata/commanders/doctrine");
    const [before] = await agentsService.listRunnableAgents();
    expect(await agentsService.getAgentDoctrine(ana, agentId)).toBeNull();

    const { agent, doctrine } = await agentsService.setAgentDoctrine(ana, agentId, "Rush the nearest flag.\r\nNever retreat.");
    expect(doctrine).toBe("Rush the nearest flag.\nNever retreat.");
    expect(agent).toMatchObject({ customDoctrine: true, updatedAt: before!.updatedAt.toISOString() });
    expect(await agentsService.getAgentDoctrine(ana, agentId)).toBe("Rush the nearest flag.\nNever retreat.");
    expect(await agentsService.agentDoctrine(agentId)).toBe("Rush the nearest flag.\nNever retreat.");

    // someone else's agent: not found, either way
    await expect(agentsService.getAgentDoctrine(bob, agentId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(agentsService.setAgentDoctrine(bob, agentId, "mine now")).rejects.toBeInstanceOf(NotFoundError);

    // a copy of the built-in one, or nothing: back to the built-in one
    expect((await agentsService.setAgentDoctrine(ana, agentId, DOCTRINE)).agent.customDoctrine).toBe(false);
    await agentsService.setAgentDoctrine(ana, agentId, "Hold.");
    expect((await agentsService.setAgentDoctrine(ana, agentId, null)).doctrine).toBeNull();
    expect(await agentsService.agentDoctrine(agentId)).toBeNull();
    expect(await agentsService.agentDoctrine("00000000-0000-4000-8000-000000000000")).toBeNull();
  });

  it("lets the worker report status without looking like a settings change", async () => {
    const [before] = await agentsService.listRunnableAgents();
    await agentsService.setAgentStatus(agentId, { status: "playing", detail: "Playing blue", room: "ABC123" });
    await agentsService.touchAgents([agentId]);
    const [after] = await agentsService.listRunnableAgents();
    expect(after).toMatchObject({ status: "playing", statusDetail: "Playing blue", room: "ABC123", credential: CREDENTIAL });
    expect(after!.updatedAt.getTime()).toBe(before!.updatedAt.getTime());
    expect(after!.lastSeenAt).not.toBeNull();
    await agentsService.markAgentsOffline([agentId]);
    expect((await agentsService.listRunnableAgents())[0]!.status).toBe("playing");
    expect(await agentsService.listRunnableAgents("bob@example.com")).toEqual([]);
    expect(await agentsService.listRunnableAgents("ana@example.com")).toHaveLength(1);
    await agentsService.markAgentsOffline();
    expect((await agentsService.listRunnableAgents())[0]!.status).toBe("offline");
  });

  it("doesn't give the worker the AIs of someone whose access was taken away (#430)", async () => {
    const [agent] = await agentsService.listRunnableAgents();
    await db.update(users).set({ status: "denied" }).where(eq(users.id, agent!.ownerId));
    expect(await agentsService.listRunnableAgents()).toEqual([]);
    await db.update(users).set({ status: "approved" }).where(eq(users.id, agent!.ownerId));
    expect(await agentsService.listRunnableAgents()).toHaveLength(1);
  });

  const record = (tick: number): DecisionRecord => ({
    tick,
    timeS: tick / 10,
    phase: "active",
    commander: "claude",
    model: "claude-haiku-5-5",
    situation: {} as DecisionRecord["situation"],
    snapshot: {
      phase: "active",
      timeS: tick / 10,
      credits: 100,
      ownUnits: 3,
      pending: 0,
      enemies: 1,
      contacts: 0,
      objectives: { us: 1, them: 0, neutral: 2 },
      scores: null,
    },
    plan: "Hold.",
    rationale: `At ${tick}.`,
    explanation: tick === 20 ? "Ready now: the opening army is bought." : "",
    orders: [{ kind: "ready" }],
    outcomes: [{ kind: "ready", label: "Ready: end preparation", status: "admitted", error: null, refusedUnits: [] }],
    instructions: [],
    generalInstructions: tick === 20 ? "Prefer helicopters" : "",
    seenInstructionIds: [],
    reply: "",
    error: null,
    durationMs: 1234,
    payload: tick === 20 ? { model: "sonnet", system: "BRIEF", message: `Battle time ${tick / 10} s` } : null,
  });

  it("records battles and decisions, and feeds them oldest first, then only what's new", async () => {
    expect(await battlesService.getAgentFeed(ana, agentId, {})).toMatchObject({ battle: null, decisions: [] });

    const context = sampleContext();
    const first = await battlesService.startBattle({
      agentId,
      room: "ABC123",
      battle: "b1",
      address: "https://battle.test",
      playerId: "blue-1",
      api: 1,
      context,
    });
    const ids = [await battlesService.recordDecision(first, record(10)), await battlesService.recordDecision(first, record(20))];

    const feed = await battlesService.getAgentFeed(ana, agentId, {});
    expect(feed.battle).toMatchObject({ id: first, room: "ABC123", side: "blue", faction: "us", status: "running" });
    expect(feed.decisions.map((decision) => decision.tick)).toEqual([10, 20]);
    expect(feed.decisions[0]).toMatchObject({ rationale: "At 10.", plan: "Hold.", durationMs: 1234, outcomes: [{ status: "admitted" }], generalInstructions: "" });
    // #465: the general instructions a decision had stay on its row, out of the feed (the review's detail has them)
    expect(feed.decisions[1]!.generalInstructions).toBe("");
    const [kept] = await db.select({ text: decisions.generalInstructions }).from(decisions).where(eq(decisions.id, ids[1]!));
    expect(kept!.text).toBe("Prefer helicopters");

    // #454: the explanation is in the feed; what the commander was sent only says it's there, and comes on its own
    expect(feed.decisions.map(({ explanation, hasPayload }) => ({ explanation, hasPayload }))).toEqual([
      { explanation: "", hasPayload: false },
      { explanation: "Ready now: the opening army is bought.", hasPayload: true },
    ]);
    expect(feed.decisions[1]).not.toHaveProperty("payload");
    expect(await battlesService.getDecisionPayload(ana, agentId, ids[1]!)).toEqual({ payload: { model: "sonnet", system: "BRIEF", message: "Battle time 2 s" } });
    expect(await battlesService.getDecisionPayload(admin, agentId, ids[0]!)).toEqual({ payload: null });
    await expect(battlesService.getDecisionPayload(bob, agentId, ids[1]!)).rejects.toBeInstanceOf(NotFoundError);
    await expect(battlesService.getDecisionPayload(ana, agentId, 999_999)).rejects.toBeInstanceOf(NotFoundError);

    // the live view: none until the runner writes one, then the latest, with when; one of another shape: none
    expect(feed).toMatchObject({ live: null, liveAt: null });
    const tracker = new LiveTracker(context);
    const view = structuredClone(rawSampleViews[1]);
    tracker.look(PlainViewSchema.parse(view), view);
    await battlesService.setBattleLive(first, tracker.state(["holding"])!);
    const withLive = await battlesService.getAgentFeed(ana, agentId, {});
    expect(withLive.live).toMatchObject({ phase: "preparation", money: { credits: 80 }, commander: ["holding"] });
    expect(withLive.live!.units).toHaveLength(9);
    expect(Date.parse(withLive.liveAt!)).toBeGreaterThan(Date.now() - 60_000);
    await db.update(battles).set({ live: { shape: "old" } }).where(eq(battles.id, first));
    expect(await battlesService.getAgentFeed(ana, agentId, {})).toMatchObject({ live: null, liveAt: null });

    const newer = await battlesService.recordDecision(first, record(30));
    expect((await battlesService.getAgentFeed(ana, agentId, { after: ids[1] })).decisions.map((decision) => decision.id)).toEqual([newer]);
    await expect(battlesService.getAgentFeed(bob, agentId, {})).rejects.toBeInstanceOf(NotFoundError);

    // a new battle while the last is still marked running: that one is abandoned, the feed moves on
    const second = await battlesService.startBattle({
      agentId,
      room: "XYZ789",
      battle: "b2",
      address: "https://battle.test",
      playerId: "blue-1",
      api: 1,
      context,
    });
    await battlesService.finishBattle(second, { status: "finished", result: "won", scores: { us: 5, them: 2 } });
    const moved = await battlesService.getAgentFeed(admin, agentId, { after: newer });
    expect(moved.battle).toMatchObject({ id: second, status: "finished", result: "won", scores: { us: 5, them: 2 } });
    expect(moved.decisions).toEqual([]);
  });

  it("disconnecting an AI takes its battles and decisions with it", async () => {
    await agentsService.deleteAgent(ana, agentId);
    expect(await agentsService.listAgents(admin)).toEqual([]);
    await expect(battlesService.getAgentFeed(admin, agentId, {})).rejects.toBeInstanceOf(NotFoundError);
  });
});
