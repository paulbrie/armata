import "server-only";
import { and, asc, desc, eq, lt, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { agents, battles, decisions } from "@/lib/db/schema";
import { NotFoundError } from "@/lib/errors";
import type { SessionClaims } from "@/schemas/common/auth";
import { BATTLES_PAGE, BattleSummarySchema, type BattleSummary, type BattlesQuery, type DecisionDetailResponse } from "@/schemas/api/battles";
import type { DecisionEntry } from "@/schemas/entities/agent";
import { DECISION_FEED_COLUMNS, toDecisionEntry, toPublicBattle } from "@/services/server/battlesService";

/**
 * #457, the battles' review: every battle of the viewer's agents (an admin sees everyone's), and each one's decisions.
 * Read only. A battle the viewer may not see answers 404, as if it didn't exist.
 */

type Viewer = Pick<SessionClaims, "sub" | "role">;

const visibleTo = (viewer: Viewer): SQL | undefined => (viewer.role === "admin" ? undefined : eq(agents.ownerId, viewer.sub));

// counted over each battle's decisions, in the database (the outcomes are a JSON array per decision)
const decisionCount = sql<number>`(select count(*) from ${decisions} where ${decisions.battleId} = ${battles.id})`.mapWith(Number);
const failedCount = sql<number>`(select count(*) from ${decisions} where ${decisions.battleId} = ${battles.id} and ${decisions.error} is not null)`.mapWith(Number);
const sentCount = sql<number>`(select count(*) from ${decisions}, jsonb_array_elements(${decisions.outcomes}) as o
  where ${decisions.battleId} = ${battles.id} and o->>'status' <> 'unsent')`.mapWith(Number);
const admittedCount = sql<number>`(select count(*) from ${decisions}, jsonb_array_elements(${decisions.outcomes}) as o
  where ${decisions.battleId} = ${battles.id} and o->>'status' = 'admitted')`.mapWith(Number);

const SUMMARY_COLUMNS = {
  battle: battles,
  agentName: agents.name,
  commander: agents.commander,
  decisions: decisionCount,
  failed: failedCount,
  ordersSent: sentCount,
  ordersAdmitted: admittedCount,
};

type SummaryRow = { battle: typeof battles.$inferSelect; agentName: string; commander: string } & Record<
  "decisions" | "failed" | "ordersSent" | "ordersAdmitted",
  number
>;

function toSummary(row: SummaryRow): BattleSummary {
  return BattleSummarySchema.parse({
    ...toPublicBattle(row.battle),
    agentName: row.agentName,
    commander: row.commander,
    decisions: row.decisions,
    failed: row.failed,
    ordersSent: row.ordersSent,
    ordersAdmitted: row.ordersAdmitted,
  });
}

/** The viewer's battles, newest first, a page at a time (`before`: the last one's start); `agent` narrows to one AI. */
export async function listBattles(viewer: Viewer, query: BattlesQuery = {}): Promise<{ battles: BattleSummary[]; more: boolean }> {
  const rows = await db
    .select(SUMMARY_COLUMNS)
    .from(battles)
    .innerJoin(agents, eq(agents.id, battles.agentId))
    .where(
      and(
        visibleTo(viewer),
        query.agent ? eq(battles.agentId, query.agent) : undefined,
        query.before ? lt(battles.startedAt, new Date(query.before)) : undefined,
      ),
    )
    .orderBy(desc(battles.startedAt))
    .limit(BATTLES_PAGE + 1);
  return { battles: rows.slice(0, BATTLES_PAGE).map(toSummary), more: rows.length > BATTLES_PAGE };
}

async function battleSummary(viewer: Viewer, battleId: string): Promise<BattleSummary> {
  const [row] = await db
    .select(SUMMARY_COLUMNS)
    .from(battles)
    .innerJoin(agents, eq(agents.id, battles.agentId))
    .where(and(eq(battles.id, battleId), visibleTo(viewer)))
    .limit(1);
  if (!row) throw new NotFoundError("Battle not found");
  return toSummary(row);
}

// a decision's row without what is heavy (what it saw, the orders as sent: `getDecisionDetail`)
const LIGHT_DECISION_COLUMNS = Object.fromEntries(
  Object.entries(DECISION_FEED_COLUMNS).filter(([key]) => key !== "situation" && key !== "orders"),
) as Omit<typeof DECISION_FEED_COLUMNS, "situation" | "orders">;

/** A battle and every decision made in it, oldest first. */
export async function getBattleReview(viewer: Viewer, battleId: string): Promise<{ battle: BattleSummary; decisions: DecisionEntry[] }> {
  const battle = await battleSummary(viewer, battleId);
  const rows = await db.select(LIGHT_DECISION_COLUMNS).from(decisions).where(eq(decisions.battleId, battleId)).orderBy(asc(decisions.id));
  return { battle, decisions: rows.map((row) => toDecisionEntry({ ...row, situation: null, orders: [] })) };
}

/**
 * What one decision saw (its situation) and the orders as sent; 404 for another battle's, or one the viewer can't see.
 * One row, its owner checked in the same query: not the battle's summary, whose counts go over every decision (#458:
 * "Open all" asks for each decision).
 */
export async function getDecisionDetail(viewer: Viewer, battleId: string, decisionId: number): Promise<DecisionDetailResponse> {
  const [row] = await db
    .select({ situation: decisions.situation, orders: decisions.orders })
    .from(decisions)
    .innerJoin(battles, eq(battles.id, decisions.battleId))
    .innerJoin(agents, eq(agents.id, battles.agentId))
    .where(and(eq(decisions.id, decisionId), eq(decisions.battleId, battleId), visibleTo(viewer)))
    .limit(1);
  if (!row) throw new NotFoundError("Decision not found");
  return { situation: row.situation, orders: Array.isArray(row.orders) ? row.orders : [] };
}
