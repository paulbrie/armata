import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { NotFoundError } from "@/lib/errors";
import { sampleContext } from "@/lib/armata/fixtures";
import type { DecisionRecord } from "@/lib/armata/runner";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { users } = await import("@/lib/db/schema");
const agentsService = await import("@/services/server/agentsService");
const battlesService = await import("@/services/server/battlesService");
const messages = await import("@/services/server/agentMessagesService");

const record = (patch: Partial<DecisionRecord>): DecisionRecord => ({
  tick: 10,
  timeS: 1,
  phase: "active",
  commander: "claude",
  model: "sonnet",
  situation: {} as DecisionRecord["situation"],
  snapshot: null as unknown as DecisionRecord["snapshot"],
  plan: "",
  rationale: "",
  explanation: "",
  orders: [],
  outcomes: [],
  instructions: [],
  generalInstructions: "",
  seenInstructionIds: [],
  reply: "",
  error: null,
  durationMs: 10,
  payload: null,
  ...patch,
});

const startBattle = (agentId: string) =>
  battlesService.startBattle({ agentId, room: "R1", battle: "b", address: "https://battle.test", playerId: "blue-1", api: 1, context: sampleContext() });

describe("agentMessagesService: the chat beside a battle", () => {
  let ana: { sub: string; role: "user" };
  let bob: { sub: string; role: "user" };
  let agentId: string;

  beforeAll(async () => {
    const rows = await db.insert(users).values([{ email: "ana@example.com" }, { email: "bob@example.com" }]).returning({ id: users.id });
    ana = { sub: rows[0]!.id, role: "user" };
    bob = { sub: rows[1]!.id, role: "user" };
    agentId = (await agentsService.createAgent(ana, { name: "Claude", credential: "abcdef0123456789abcdef0123456789" })).id;
  });

  it("keeps a line sent between battles for the next battle, which claims it when it starts", async () => {
    const early = await messages.sendAgentMessage(ana, agentId, { body: "  In 2v2, focus red-2  " });
    expect(early).toMatchObject({ author: "user", body: "In 2v2, focus red-2", battleId: null, decisionId: null });

    const battleId = await startBattle(agentId);
    expect(await messages.battleInstructions(battleId, 0)).toEqual([{ id: early.id, text: "In 2v2, focus red-2" }]);

    // during the battle, a line belongs to it at once
    const later = await messages.sendAgentMessage(ana, agentId, { body: "Hold the bridge" });
    expect(later.battleId).toBe(battleId);
    expect(await messages.battleInstructions(battleId, early.id)).toEqual([{ id: later.id, text: "Hold the bridge" }]);
  });

  it("marks the lines a decision read and adds the agent's reply to the thread", async () => {
    const battleId = await startBattle(agentId);
    const sent = await messages.sendAgentMessage(ana, agentId, { body: "Push the hill" });
    const decisionId = await battlesService.recordDecision(
      battleId,
      record({ instructions: ["Push the hill"], seenInstructionIds: [sent.id], reply: " Pushing the hill with the tanks. " }),
    );
    const thread = await messages.agentThread(agentId, sent.id - 1);
    expect(thread).toMatchObject([
      { id: sent.id, author: "user", decisionId },
      { author: "agent", body: "Pushing the hill with the tanks.", decisionId, battleId },
    ]);
    const feed = await battlesService.getAgentFeed(ana, agentId, {});
    expect(feed.decisions.at(-1)?.instructions).toEqual(["Push the hill"]);

    // a decision without a reply adds nothing; a line already read keeps its first decision
    await battlesService.recordDecision(battleId, record({ seenInstructionIds: [sent.id] }));
    expect(await messages.agentThread(agentId, sent.id - 1)).toEqual(thread);
  });

  it("gives the latest lines oldest first, then only what's new", async () => {
    const all = await messages.agentThread(agentId);
    expect(all.map((message) => message.id)).toEqual([...all.map((message) => message.id)].sort((a, b) => a - b));
    expect(await messages.agentThread(agentId, all.at(-1)!.id)).toEqual([]);
  });

  it("refuses others' agents, and empty or overlong lines", async () => {
    await expect(messages.sendAgentMessage(bob, agentId, { body: "Retreat" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(messages.sendAgentMessage(ana, agentId, { body: "   " })).rejects.toThrow();
    await expect(messages.sendAgentMessage(ana, agentId, { body: "x".repeat(501) })).rejects.toThrow();
  });
});
