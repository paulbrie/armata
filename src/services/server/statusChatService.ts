import "server-only";
import { and, asc, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { statusChat, type StatusChatRow } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { ForbiddenError } from "@/lib/errors";
import type { SessionClaims } from "@/schemas/common/auth";
import { ChatBodySchema, ChatLineSchema, type ChatLine } from "@/schemas/entities/status-chat";

/**
 * #945: the owner's chat with the agent running the training experiments, on the status page. Only a super admin
 * (themselves, not viewing as someone) reads or writes it there; the agent, on the box, takes their lines
 * (`npm run status:chat -- watch`) and answers (`… reply`).
 */
export const THREAD_LIMIT = 200;

type Actor = Pick<SessionClaims, "email" | "impersonator">;

function assertOwner(actor: Actor): void {
  if (actor.impersonator || !isSuperAdmin(actor.email)) throw new ForbiddenError("The training chat is for super admins");
}

export function toChatLine(row: StatusChatRow): ChatLine {
  return ChatLineSchema.parse({
    id: row.id,
    author: row.author,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt?.toISOString() ?? null,
  });
}

/** The lines after `after` (an id), oldest first; else the latest THREAD_LIMIT. */
export async function chatThread(actor: Actor, after?: number): Promise<ChatLine[]> {
  assertOwner(actor);
  const rows =
    after !== undefined
      ? await db.select().from(statusChat).where(gt(statusChat.id, after)).orderBy(asc(statusChat.id)).limit(THREAD_LIMIT)
      : (await db.select().from(statusChat).orderBy(desc(statusChat.id)).limit(THREAD_LIMIT)).reverse();
  return rows.map(toChatLine);
}

export const postOwnerLine = withAuditLog(
  "status.chat",
  async (actor: Actor, body: string): Promise<ChatLine> => {
    assertOwner(actor);
    const [row] = await db.insert(statusChat).values({ author: "owner", body: ChatBodySchema.parse(body) }).returning();
    return toChatLine(row);
  },
  // the text itself isn't logged: it's in the table
  { describe: (_args, line) => ({ lineId: line?.id }) },
);

/** For the agent on the box: the latest lines, oldest first. */
export async function latestLines(limit: number): Promise<ChatLine[]> {
  return (await db.select().from(statusChat).orderBy(desc(statusChat.id)).limit(limit)).reverse().map(toChatLine);
}

/** For the agent on the box: the owner's lines it hasn't taken, oldest first, now marked read. */
export async function takeOwnerLines(): Promise<ChatLine[]> {
  const rows = await db.select().from(statusChat).where(and(eq(statusChat.author, "owner"), isNull(statusChat.readAt))).orderBy(asc(statusChat.id));
  if (!rows.length) return [];
  const readAt = new Date();
  await db.update(statusChat).set({ readAt }).where(inArray(statusChat.id, rows.map((row) => row.id)));
  return rows.map((row) => toChatLine({ ...row, readAt }));
}

/** For the agent on the box: its answer. */
export const postAgentLine = withAuditLog(
  "status.chat.reply",
  async (body: string): Promise<ChatLine> => {
    const [row] = await db.insert(statusChat).values({ author: "claude", body: ChatBodySchema.parse(body) }).returning();
    return toChatLine(row);
  },
  { describe: (_args, line) => ({ lineId: line?.id }) },
);
