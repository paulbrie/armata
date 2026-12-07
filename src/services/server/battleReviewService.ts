import "server-only";
import { and, asc, desc, eq, sql, type SQL } from "drizzle-orm";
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

/** A page's end (#459): the battle's start as Postgres keeps it (microseconds), and its id. */
const cursorOf = (row: { cursorAt: string; battle: { id: string } }) => `${row.cursorAt}|${row.battle.id}`;

/** The battles after a cursor in (start, id) order, newest first: none skipped, none twice, whatever their starts. */
function after(cursor: string | undefined): SQL | undefined {
  if (!cursor) return undefined;
  const bar = cursor.lastIndexOf("|");
  return sql`(${battles.startedAt}, ${battles.id}) < (${cursor.slice(0, bar)}::timestamptz, ${cursor.slice(bar + 1)}::uuid)`;
}

/**
 * The viewer's battles, newest first, a page at a time: `cursor` is the last page's `next`; `agent` narrows to one
 * AI. Battles that started at the same instant are ordered by id, so a page boundary between them loses none.
 */
export async function listBattles(viewer: Viewer, query: BattlesQuery = {}): Promise<{ battles: BattleSummary[]; more: boolean; next: string | null }> {
  const rows = await db
    .select({ ...SUMMARY_COLUMNS, cursorAt: sql<string>`${battles.startedAt}::text` })
    .from(battles)
    .innerJoin(agents, eq(agents.id, battles.agentId))
    .where(and(visibleTo(viewer), query.agent ? eq(battles.agentId, query.agent) : undefined, after(query.cursor)))
    .orderBy(desc(battles.startedAt), desc(battles.id))
    .limit(BATTLES_PAGE + 1);
  const page = rows.slice(0, BATTLES_PAGE);
  const more = rows.length > BATTLES_PAGE;
  return { battles: page.map(toSummary), more, next: more ? cursorOf(page.at(-1)!) : null };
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
    .select({ situation: decisions.situation, orders: decisions.orders, generalInstructions: decisions.generalInstructions })
    .from(decisions)
    .innerJoin(battles, eq(battles.id, decisions.battleId))
    .innerJoin(agents, eq(agents.id, battles.agentId))
    .where(and(eq(decisions.id, decisionId), eq(decisions.battleId, battleId), visibleTo(viewer)))
    .limit(1);
  if (!row) throw new NotFoundError("Decision not found");
  return { situation: row.situation, orders: Array.isArray(row.orders) ? row.orders : [], generalInstructions: row.generalInstructions };
}
