import "server-only";
import { and, asc, desc, eq, gt } from "drizzle-orm";
import { db } from "@/lib/db";
import { agentMessages, battles, type AgentMessageRow } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import type { SessionClaims } from "@/schemas/common/auth";
import {
  AgentMessageSchema,
  SendAgentMessageInputSchema,
  type AgentMessage,
  type SendAgentMessageInput,
} from "@/schemas/entities/agent";
import { getAgentRow } from "@/services/server/agentsService";

/**
 * The chat beside a battle: a person's instructions to their agent, and the agent's answers. A user line
 * sent while the agent plays belongs to that battle; one sent between battles waits for the next battle
 * (battlesService.startBattle claims it). The worker reads a battle's lines before every decision and marks
 * the ones a decision read (battlesService.recordDecision), which also stores the agent's reply.
 */

type Viewer = Pick<SessionClaims, "sub" | "role">;

/** The chat lines a feed shows at first: the latest ones, any battle. */
export const THREAD_LIMIT = 50;
const PAGE_LIMIT = 100;

export function toAgentMessage(row: AgentMessageRow): AgentMessage {
  return AgentMessageSchema.parse({
    id: row.id,
    agentId: row.agentId,
    battleId: row.battleId,
    author: row.author,
    body: row.body,
    decisionId: row.decisionId,
    createdAt: row.createdAt.toISOString(),
  });
}

export const sendAgentMessage = withAuditLog(
  "agent.instruct",
  async (viewer: Viewer, agentId: string, input: SendAgentMessageInput): Promise<AgentMessage> => {
    const { body } = SendAgentMessageInputSchema.parse(input);
    await getAgentRow(viewer, agentId);
    const [running] = await db
      .select({ id: battles.id })
      .from(battles)
      .where(and(eq(battles.agentId, agentId), eq(battles.status, "running")))
      .orderBy(desc(battles.startedAt))
      .limit(1);
    const [row] = await db
      .insert(agentMessages)
      .values({ agentId, battleId: running?.id ?? null, author: "user", userId: viewer.sub, body })
      .returning();
    return toAgentMessage(row);
  },
  // the text itself isn't logged: it's in the table
  { describe: ([viewer, agentId], message) => ({ userId: viewer.sub, agentId, messageId: message?.id, battleId: message?.battleId }) },
);

/**
 * An agent's chat, oldest first: the lines after `after` (a message id) when given, else the last
 * THREAD_LIMIT. The caller has checked the viewer may see the agent.
 */
export async function agentThread(agentId: string, after?: number): Promise<AgentMessage[]> {
  const rows =
    after !== undefined
      ? await db
          .select()
          .from(agentMessages)
          .where(and(eq(agentMessages.agentId, agentId), gt(agentMessages.id, after)))
          .orderBy(asc(agentMessages.id))
          .limit(PAGE_LIMIT)
      : (
          await db.select().from(agentMessages).where(eq(agentMessages.agentId, agentId)).orderBy(desc(agentMessages.id)).limit(THREAD_LIMIT)
        ).reverse();
  return rows.map(toAgentMessage);
}

/** For the worker: a battle's instructions (user lines) after `afterId`, oldest first. */
export async function battleInstructions(battleId: string, afterId: number): Promise<{ id: number; text: string }[]> {
  return db
    .select({ id: agentMessages.id, text: agentMessages.body })
    .from(agentMessages)
    .where(and(eq(agentMessages.battleId, battleId), eq(agentMessages.author, "user"), gt(agentMessages.id, afterId)))
    .orderBy(asc(agentMessages.id))
    .limit(PAGE_LIMIT);
}
