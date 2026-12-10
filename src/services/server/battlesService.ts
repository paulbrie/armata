import "server-only";
import { z } from "zod";
import { and, asc, desc, eq, getTableColumns, gt, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { agentMessages, agents, battles, decisions, type BattleRow, type DecisionRow } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import { NotFoundError } from "@/lib/errors";
import type { SessionClaims } from "@/schemas/common/auth";
import {
  CommanderPayloadSchema,
  DecisionEntrySchema,
  DecisionSnapshotSchema,
  LiveStateSchema,
  OrderOutcomeSchema,
  PublicBattleSchema,
  type BattleStatus,
  type DecisionEntry,
  type LiveState,
  type PublicAgent,
  type PublicBattle,
} from "@/schemas/entities/agent";
import type { AgentFeedQuery, DecisionPayloadResponse } from "@/schemas/api/agents";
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

/**
 * A decision as the feed reads it: everything but what the commander was sent (#454: a few KB each, polled every
 * 2 s), and whether there is one (GET /api/agents/:id/decisions/:decisionId/payload has it); nor the general
 * instructions it had (#465: up to 10,000 characters, the same in every decision of a battle; a decision's detail in
 * the battle review has them). The rows keep both: they are the decision's input.
 */
const { payload, generalInstructions, ...decisionColumns } = getTableColumns(decisions);
void payload; // left out on purpose
void generalInstructions; // likewise
export const DECISION_FEED_COLUMNS = { ...decisionColumns, hasPayload: sql<boolean>`${decisions.payload} is not null` };
export type DecisionFeedRow = Omit<DecisionRow, "payload" | "generalInstructions"> & { hasPayload: boolean };

export function toDecisionEntry(row: DecisionFeedRow): DecisionEntry {
  const snapshot = DecisionSnapshotSchema.safeParse(row.snapshot);
  const outcomes = OrderOutcomeSchema.array().safeParse(row.outcomes);
  const instructions = z.array(z.string()).safeParse(row.instructions);
  return DecisionEntrySchema.parse({
    id: row.id,
    battleId: row.battleId,
    tick: row.tick,
    commander: row.commander,
    model: row.model,
    plan: row.plan,
    rationale: row.rationale,
    explanation: row.explanation,
    hasPayload: row.hasPayload,
    outcomes: outcomes.success ? outcomes.data : [],
    instructions: instructions.success ? instructions.data : [],
    // #465: not in lists (still sent, empty: extensions already installed expect the field)
    generalInstructions: "",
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
    // instructions sent while no battle ran are for this one
    await db
      .update(agentMessages)
      .set({ battleId: row.id })
      .where(and(eq(agentMessages.agentId, input.agentId), isNull(agentMessages.battleId), eq(agentMessages.author, "user")));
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

/** The battle as it stands (the runner, every 2 s): not audited (it's a view, not a change anyone made). */
export async function setBattleLive(battleId: string, state: LiveState): Promise<void> {
  await db.update(battles).set({ live: state, liveAt: new Date() }).where(eq(battles.id, battleId));
}

/**
 * One decision; not audited line by line (it is its own record), the worker logs a summary. Also marks the
 * instructions it read, and adds the commander's reply to the chat.
 */
export async function recordDecision(battleId: string, record: DecisionRecord): Promise<number> {
  return db.transaction(async (tx) => {
    const [row] = await tx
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
        explanation: record.explanation,
        orders: record.orders,
        outcomes: record.outcomes,
        instructions: record.instructions,
        generalInstructions: record.generalInstructions,
        error: record.error,
        durationMs: record.durationMs,
        payload: record.payload,
      })
      .returning({ id: decisions.id });
    if (record.seenInstructionIds.length) {
      await tx
        .update(agentMessages)
        .set({ decisionId: row.id })
        .where(and(inArray(agentMessages.id, record.seenInstructionIds), eq(agentMessages.battleId, battleId), isNull(agentMessages.decisionId)));
    }
    const reply = record.reply.trim().slice(0, 1000);
    if (reply) {
      const [battle] = await tx.select({ agentId: battles.agentId }).from(battles).where(eq(battles.id, battleId)).limit(1);
      if (battle) {
        await tx.insert(agentMessages).values({ agentId: battle.agentId, battleId, author: "agent", body: reply, decisionId: row.id });
      }
    }
    return row.id;
  });
}

// --- the feed ----------------------------------------------------------------------------------

export interface AgentFeed {
  agent: PublicAgent;
  battle: PublicBattle | null;
  decisions: DecisionEntry[];
  /** the latest battle as it stands (the runner's, every 2 s), and when it was written */
  live: LiveState | null;
  liveAt: string | null;
}

const FEED_LIMIT = 100;

/**
 * An agent's latest battle and its decisions, oldest first: those after `after` (a decision id) when given,
 * else the last FEED_LIMIT. A client polling with the last id it holds gets only what is new.
 */
export async function getAgentFeed(viewer: Pick<SessionClaims, "sub" | "role">, agentId: string, query: AgentFeedQuery): Promise<AgentFeed> {
  const agent = toPublicAgent(await getAgentRow(viewer, agentId));
  const [battle] = await db.select().from(battles).where(eq(battles.agentId, agentId)).orderBy(desc(battles.startedAt)).limit(1);
  if (!battle) return { agent, battle: null, decisions: [], live: null, liveAt: null };

  const rows =
    query.after !== undefined
      ? await db
          .select(DECISION_FEED_COLUMNS)
          .from(decisions)
          .where(and(eq(decisions.battleId, battle.id), gt(decisions.id, query.after)))
          .orderBy(asc(decisions.id))
          .limit(FEED_LIMIT)
      : (
          await db.select(DECISION_FEED_COLUMNS).from(decisions).where(eq(decisions.battleId, battle.id)).orderBy(desc(decisions.id)).limit(FEED_LIMIT)
        ).reverse();
  // (a state of another shape, from before a change of it, isn't shown)
  const live = LiveStateSchema.safeParse(battle.live);
  return {
    agent,
    battle: toPublicBattle(battle),
    decisions: rows.map(toDecisionEntry),
    live: live.success ? live.data : null,
    liveAt: live.success ? (battle.liveAt?.toISOString() ?? null) : null,
  };
}

/** #454: exactly what the commander was sent for one of the agent's decisions (owner or admin); null when nothing was. */
export async function getDecisionPayload(
  viewer: Pick<SessionClaims, "sub" | "role">,
  agentId: string,
  decisionId: number,
): Promise<DecisionPayloadResponse> {
  await getAgentRow(viewer, agentId);
  const [row] = await db
    .select({ payload: decisions.payload })
    .from(decisions)
    .innerJoin(battles, eq(battles.id, decisions.battleId))
    .where(and(eq(decisions.id, decisionId), eq(battles.agentId, agentId)))
    .limit(1);
  if (!row) throw new NotFoundError("Decision not found");
  const payload = CommanderPayloadSchema.safeParse(row.payload);
  return { payload: payload.success ? payload.data : null };
}

// --- the operators' check (#449: `npm run agent:doctor`) --------------------------------------------

/** One agent as the doctor reports it: its settings and status, and how its latest battle went. */
export interface AgentHealth {
  id: string;
  name: string;
  commander: string;
  model: string | null;
  enabled: boolean;
  status: string;
  statusDetail: string | null;
  lastSeenAt: Date | null;
  battle: { room: string; side: string; status: string; startedAt: Date; endedAt: Date | null } | null;
  /** the latest battle's decisions (at most the last 200) */
  decisions: number;
  failed: number;
  ordersSent: number;
  ordersAdmitted: number;
  lastDecisionAt: Date | null;
  lastError: string | null;
}

/** Every agent, with its latest battle's decisions summed up: read only, for the command line. */
export async function agentsHealth(): Promise<AgentHealth[]> {
  const rows = await db.select().from(agents).orderBy(asc(agents.createdAt));
  const health: AgentHealth[] = [];
  for (const agent of rows) {
    const [battle] = await db.select().from(battles).where(eq(battles.agentId, agent.id)).orderBy(desc(battles.startedAt)).limit(1);
    const recent = battle
      ? await db
          .select({ error: decisions.error, outcomes: decisions.outcomes, createdAt: decisions.createdAt })
          .from(decisions)
          .where(eq(decisions.battleId, battle.id))
          .orderBy(desc(decisions.id))
          .limit(200)
      : [];
    const outcomes = recent.flatMap((row) => {
      const parsed = z.array(OrderOutcomeSchema).safeParse(row.outcomes);
      return parsed.success ? parsed.data : [];
    });
    health.push({
      id: agent.id,
      name: agent.name,
      commander: agent.commander,
      model: agent.model,
      enabled: agent.enabled,
      status: agent.status,
      statusDetail: agent.statusDetail,
      lastSeenAt: agent.lastSeenAt,
      battle: battle ? { room: battle.room, side: battle.side, status: battle.status, startedAt: battle.startedAt, endedAt: battle.endedAt } : null,
      decisions: recent.length,
      failed: recent.filter((row) => row.error).length,
      ordersSent: outcomes.filter((outcome) => outcome.status !== "unsent").length,
      ordersAdmitted: outcomes.filter((outcome) => outcome.status === "admitted").length,
      lastDecisionAt: recent[0]?.createdAt ?? null,
      lastError: recent.find((row) => row.error)?.error ?? null,
    });
  }
  return health;
}
