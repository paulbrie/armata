import "server-only";
import { and, asc, desc, eq, gt } from "drizzle-orm";
import { db } from "@/lib/db";
import { battles, decisions, type BattleRow, type DecisionRow } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import type { SessionClaims } from "@/schemas/common/auth";
import {
  DecisionEntrySchema,
  DecisionSnapshotSchema,
  OrderOutcomeSchema,
  PublicBattleSchema,
  type BattleStatus,
  type DecisionEntry,
  type PublicAgent,
  type PublicBattle,
} from "@/schemas/entities/agent";
import type { AgentFeedQuery } from "@/schemas/api/agents";
import { getAgentRow, toPublicAgent } from "@/services/server/agentsService";
import type { BattleContext } from "@/lib/armata/situation";
import type { DecisionRecord } from "@/lib/armata/runner";

/** The battles agents play and every decision made in them: written by the worker, read by the feed. */

export function toPublicBattle(row: BattleRow): PublicBattle {
  return PublicBattleSchema.parse({
    id: row.id,
    agentId: row.agentId,
    room: row.room,
    battle: row.battle,
    playerId: row.playerId,
    side: row.side,
    faction: row.faction,
    status: row.status,
    result: row.result,
    scores: row.scores ?? null,
    startedAt: row.startedAt.toISOString(),
    endedAt: row.endedAt?.toISOString() ?? null,
  });
}

export function toDecisionEntry(row: DecisionRow): DecisionEntry {
  const snapshot = DecisionSnapshotSchema.safeParse(row.snapshot);
  const outcomes = OrderOutcomeSchema.array().safeParse(row.outcomes);
  return DecisionEntrySchema.parse({
    id: row.id,
    battleId: row.battleId,
    tick: row.tick,
    commander: row.commander,
    model: row.model,
    plan: row.plan,
    rationale: row.rationale,
    outcomes: outcomes.success ? outcomes.data : [],
    snapshot: snapshot.success ? snapshot.data : null,
    error: row.error,
    durationMs: row.durationMs,
    createdAt: row.createdAt.toISOString(),
  });
}

// --- the worker's side -------------------------------------------------------------------------

export const startBattle = withAuditLog(
  "battle.start",
  async (input: {
    agentId: string;
    room: string;
    battle: string;
    address: string;
    playerId: string;
    api: number;
    context: BattleContext;
  }): Promise<string> => {
    // a battle the agent was still marked as playing (the worker stopped mid-battle) is over for us
    await db
      .update(battles)
      .set({ status: "abandoned", endedAt: new Date() })
      .where(and(eq(battles.agentId, input.agentId), eq(battles.status, "running")));
    const [row] = await db
      .insert(battles)
      .values({
        agentId: input.agentId,
        room: input.room,
        battle: input.battle,
        address: input.address,
        playerId: input.playerId,
        side: input.context.me.side,
        faction: input.context.me.faction,
        api: input.api,
        context: input.context,
      })
      .returning({ id: battles.id });
    return row.id;
  },
  { describe: ([input], id) => ({ agentId: input.agentId, room: input.room, battleId: id }) },
);

export const finishBattle = withAuditLog(
  "battle.finish",
  async (
    battleId: string,
    outcome: { status: BattleStatus; result: string | null; scores: { us: number; them: number } | null },
  ): Promise<void> => {
    await db
      .update(battles)
      .set({ status: outcome.status, result: outcome.result, scores: outcome.scores, endedAt: new Date() })
      .where(eq(battles.id, battleId));
  },
  { describe: ([battleId, outcome]) => ({ battleId, status: outcome.status, result: outcome.result }) },
);

/** One decision; not audited line by line (it is its own record), the worker logs a summary. */
export async function recordDecision(battleId: string, record: DecisionRecord): Promise<number> {
  const [row] = await db
    .insert(decisions)
    .values({
      battleId,
      tick: record.tick,
      battleTimeS: record.timeS,
      phase: record.phase,
      commander: record.commander,
      model: record.model,
      situation: record.situation,
      snapshot: record.snapshot,
      plan: record.plan,
      rationale: record.rationale,
      orders: record.orders,
      outcomes: record.outcomes,
      error: record.error,
      durationMs: record.durationMs,
    })
    .returning({ id: decisions.id });
  return row.id;
}

// --- the feed ----------------------------------------------------------------------------------

export interface AgentFeed {
  agent: PublicAgent;
  battle: PublicBattle | null;
  decisions: DecisionEntry[];
}

const FEED_LIMIT = 100;

/**
 * An agent's latest battle and its decisions, oldest first: those after `after` (a decision id) when given,
 * else the last FEED_LIMIT. A client polling with the last id it holds gets only what is new.
 */
export async function getAgentFeed(viewer: Pick<SessionClaims, "sub" | "role">, agentId: string, query: AgentFeedQuery): Promise<AgentFeed> {
  const agent = toPublicAgent(await getAgentRow(viewer, agentId));
  const [battle] = await db.select().from(battles).where(eq(battles.agentId, agentId)).orderBy(desc(battles.startedAt)).limit(1);
  if (!battle) return { agent, battle: null, decisions: [] };

  const rows =
    query.after !== undefined
      ? await db
          .select()
          .from(decisions)
          .where(and(eq(decisions.battleId, battle.id), gt(decisions.id, query.after)))
          .orderBy(asc(decisions.id))
          .limit(FEED_LIMIT)
      : (
          await db.select().from(decisions).where(eq(decisions.battleId, battle.id)).orderBy(desc(decisions.id)).limit(FEED_LIMIT)
        ).reverse();
  return { agent, battle: toPublicBattle(battle), decisions: rows.map(toDecisionEntry) };
}
