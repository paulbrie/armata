import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { NotFoundError } from "@/lib/errors";
import { sampleContext } from "@/lib/armata/fixtures";
import type { DecisionRecord } from "@/lib/armata/runner";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { battles, users } = await import("@/lib/db/schema");
const { eq } = await import("drizzle-orm");
const agentsService = await import("@/services/server/agentsService");
const battlesService = await import("@/services/server/battlesService");
const review = await import("@/services/server/battleReviewService");

const record = (tick: number, patch: Partial<DecisionRecord> = {}): DecisionRecord => ({
  tick,
  timeS: tick / 10,
  phase: "active",
  commander: "claude",
  model: "claude-haiku-5-5",
  situation: { tick, seen: `at ${tick}` } as unknown as DecisionRecord["situation"],
  snapshot: null as unknown as DecisionRecord["snapshot"],
  plan: "Hold.",
  rationale: `At ${tick}.`,
  explanation: "",
  orders: [{ kind: "ready" }],
  outcomes: [{ kind: "ready", label: "Ready: end preparation", status: "admitted", error: null, refusedUnits: [] }],
  instructions: [],
  generalInstructions: "",
  seenInstructionIds: [],
  reply: "",
  error: null,
  durationMs: 1000,
  payload: null,
  ...patch,
});

describe("battleReviewService (#457: the battles, and each one's decisions)", () => {
  let ana: { sub: string; role: "user" };
  let bob: { sub: string; role: "user" };
  let admin: { sub: string; role: "admin" };
  let first: string;
  let second: string;
  let agentId: string;

  beforeAll(async () => {
    const rows = await db
      .insert(users)
      .values([{ email: "ana@example.com", status: "approved" }, { email: "bob@example.com", status: "approved" }, { email: "boss@example.com", role: "admin", status: "approved" }])
      .returning({ id: users.id });
    ana = { sub: rows[0]!.id, role: "user" };
    bob = { sub: rows[1]!.id, role: "user" };
    admin = { sub: rows[2]!.id, role: "admin" };
    agentId = (await agentsService.createAgent(ana, { name: "Claude", credential: "0123456789abcdef0123456789abcdef" })).id;
    const start = (room: string) =>
      battlesService.startBattle({ agentId, room, battle: room.toLowerCase(), address: "https://battle.test", playerId: "blue-1", api: 1, context: sampleContext() });
    first = await start("FIRST1");
    await battlesService.recordDecision(first, record(10));
    await battlesService.recordDecision(
      first,
      record(20, {
        error: "The commander failed: claude exited with 1: not logged in",
        orders: [{ kind: "attack_move", units: [1], goal: [100, 200], gesture: 2 }] as unknown as DecisionRecord["orders"],
        outcomes: [
          { kind: "ready", label: "Ready", status: "admitted", error: null, refusedUnits: [] },
          { kind: "attack_move", label: "Attack-move #1", status: "refused", error: "no_valid_destination", refusedUnits: [] },
          { kind: "stop", label: "Stop #1", status: "unsent", error: "batch", refusedUnits: [] },
        ],
      }),
    );
    await battlesService.finishBattle(first, { status: "finished", result: "victory", scores: { us: 500, them: 300 } });
    // the second starts later
    second = await start("SECOND");
    await db.update(battles).set({ startedAt: new Date(Date.now() + 1000) }).where(eq(battles.id, second));
  });

  it("lists the viewer's battles newest first, with their decisions counted; an admin sees everyone's", async () => {
    const { battles: list, more } = await review.listBattles(ana);
    expect(more).toBe(false);
    expect(list.map((battle) => battle.room)).toEqual(["SECOND", "FIRST1"]);
    expect(list[1]).toMatchObject({
      agentName: "Claude",
      commander: "claude",
      status: "finished",
      result: "victory",
      scores: { us: 500, them: 300 },
      decisions: 2,
      failed: 1,
      ordersSent: 3,
      ordersAdmitted: 2,
    });
    expect(list[0]).toMatchObject({ decisions: 0, ordersSent: 0 });
    expect((await review.listBattles(bob)).battles).toEqual([]);
    expect((await review.listBattles(admin)).battles).toHaveLength(2);
    // one agent's; the next page
    expect((await review.listBattles(ana, { agent: agentId })).battles).toHaveLength(2);
    expect((await review.listBattles(ana, { agent: "6f9b7c1e-0000-4000-8000-000000000000" })).battles).toEqual([]);
    expect((await review.listBattles(ana, { before: list[0]!.startedAt })).battles.map((battle) => battle.room)).toEqual(["FIRST1"]);
  });

  it("gives a battle's decisions oldest first, and what one saw on demand", async () => {
    const { battle, decisions } = await review.getBattleReview(ana, first);
    expect(battle).toMatchObject({ room: "FIRST1", decisions: 2 });
    expect(decisions.map((decision) => decision.tick)).toEqual([10, 20]);
    expect(decisions[1]).toMatchObject({ error: "The commander failed: claude exited with 1: not logged in", outcomes: [{}, { status: "refused" }, {}] });

    const detail = await review.getDecisionDetail(ana, first, decisions[1]!.id);
    expect(detail.situation).toEqual({ tick: 20, seen: "at 20" });
    expect(detail.orders).toEqual([{ kind: "attack_move", units: [1], goal: [100, 200], gesture: 2 }]);
  });

  it("answers 404 for a battle or a decision the viewer can't see", async () => {
    await expect(review.getBattleReview(bob, first)).rejects.toBeInstanceOf(NotFoundError);
    const { decisions } = await review.getBattleReview(ana, first);
    await expect(review.getDecisionDetail(bob, first, decisions[0]!.id)).rejects.toBeInstanceOf(NotFoundError);
    // a decision of another battle, through this one
    await expect(review.getDecisionDetail(ana, second, decisions[0]!.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await review.getBattleReview(admin, first)).decisions).toHaveLength(2);
    // an admin reads any decision (#458: the owner is checked in the decision's own query)
    expect((await review.getDecisionDetail(admin, first, decisions[0]!.id)).situation).not.toBeUndefined();
  });
});
