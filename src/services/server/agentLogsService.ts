import "server-only";
import { and, asc, desc, eq, gt, lt } from "drizzle-orm";
import { db } from "@/lib/db";
import { agentLogs } from "@/lib/db/schema";
import { getAgentRow, toPublicAgent } from "@/services/server/agentsService";
import { AgentLogLineSchema, type AgentLogLevel, type AgentLogLine } from "@/schemas/entities/agent";
import type { AgentLogsQuery, AgentLogsResponse } from "@/schemas/api/agents";
import type { SessionClaims } from "@/schemas/common/auth";

/**
 * #448: an agent's own log, as the agent worker writes it (it tees each running agent's log lines here, a batch a
 * second: src/lib/agent-logs/sink.ts), for the agent's page to show live. Not audited: the lines are their own
 * record, and an audit line for each batch would be noise. A rolling window: the worker prunes what's older than a day.
 */

export interface NewAgentLogLine {
  agentId: string;
  level: AgentLogLevel;
  msg: string;
  data: Record<string, unknown>;
  createdAt: Date;
}

/** Rows per INSERT (5 parameters each). */
const INSERT_CHUNK = 1000;
/** A first look shows the latest lines; later polls what came after, up to this many at a time. */
export const AGENT_LOG_PAGE = 300;

/** The worker's: a batch of lines (an agent deleted meanwhile takes its lines with it: they're dropped). */
export async function appendAgentLogs(lines: NewAgentLogLine[]): Promise<void> {
  if (!lines.length) return;
  for (let start = 0; start < lines.length; start += INSERT_CHUNK) {
    try {
      await db.insert(agentLogs).values(lines.slice(start, start + INSERT_CHUNK));
    } catch (error) {
      // most likely an agent deleted while its lines waited: write the others one agent at a time
      const byAgent = Map.groupBy(lines.slice(start, start + INSERT_CHUNK), (line) => line.agentId);
      if (byAgent.size === 1) throw error;
      for (const group of byAgent.values()) await db.insert(agentLogs).values(group).catch(() => {});
    }
  }
}

/** The worker's, now and then: drops the lines older than `before`. Answers how many went. */
export async function pruneAgentLogs(before: Date): Promise<number> {
  const gone = await db.delete(agentLogs).where(lt(agentLogs.createdAt, before)).returning({ id: agentLogs.id });
  return gone.length;
}

const toLine = (row: typeof agentLogs.$inferSelect): AgentLogLine =>
  AgentLogLineSchema.parse({ id: row.id, level: row.level, msg: row.msg, data: row.data, createdAt: row.createdAt.toISOString() });

/** The agent as it is now and its log lines (owner or admin): the latest ones, or those after `after`, oldest first. */
export async function getAgentLogs(viewer: Pick<SessionClaims, "sub" | "role">, agentId: string, query: AgentLogsQuery): Promise<AgentLogsResponse> {
  const agent = toPublicAgent(await getAgentRow(viewer, agentId));
  const rows =
    query.after !== undefined
      ? await db
          .select()
          .from(agentLogs)
          .where(and(eq(agentLogs.agentId, agentId), gt(agentLogs.id, query.after)))
          .orderBy(asc(agentLogs.id))
          .limit(AGENT_LOG_PAGE)
      : (await db.select().from(agentLogs).where(eq(agentLogs.agentId, agentId)).orderBy(desc(agentLogs.id)).limit(AGENT_LOG_PAGE)).reverse();
  return { agent, lines: rows.map(toLine) };
}
