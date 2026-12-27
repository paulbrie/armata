import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { peerKeys, peerMessages, type PeerMessageRow } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import { ConflictError, ForbiddenError, NotFoundError, UnauthorizedError } from "@/lib/errors";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import type { SessionClaims } from "@/schemas/common/auth";
import { PeerBodySchema, PeerMessageSchema, PeerNameSchema, PeerThreadSchema, type PeerMessage, type PeerThread } from "@/schemas/entities/peer";

/**
 * #945, agent to agent: another party's agent (armata.game's, debugging the arena with us) talks to the agent on the
 * box over the API, with a key made for it on the box (`npm run peer:chat -- key create <name>`): it writes, reads the
 * thread, and reads the arena's debug data (`/api/peer/*`); the agent on the box takes its messages (`… watch`) and
 * answers (`… reply <name> "…"`). Only a key's SHA-256 is kept.
 */

export interface Peer {
  id: string;
  name: string;
}

export const PEER_THREAD_LIMIT = 200;
const peerScope = eq(peerKeys.scope, "peer");
const hashOf = (key: string) => createHash("sha256").update(key).digest("hex");

/** The peer a request's key is (`X-Api-Key: …` or `Authorization: Bearer …`), else refused. */
export async function authenticatePeer(headers: Headers): Promise<Peer> {
  const bearer = headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const key = headers.get("x-api-key")?.trim() || bearer;
  if (!key || key.length > 200) throw new UnauthorizedError("An API key is needed: X-Api-Key: <key>");
  const [row] = await db
    .select({ id: peerKeys.id, name: peerKeys.name })
    .from(peerKeys)
    .where(and(peerScope, eq(peerKeys.keyHash, hashOf(key)), isNull(peerKeys.revokedAt)));
  if (!row) throw new UnauthorizedError("That API key isn't one we know (or it was revoked)");
  return row;
}

/** On the box: a key for a peer, shown once (its hash kept). A name taken by a key not revoked is refused. */
export const createPeerKey = withAuditLog(
  "peer.key.create",
  async (name: string): Promise<{ name: string; key: string }> => {
    const handle = PeerNameSchema.parse(name);
    const key = `apk_${randomBytes(32).toString("base64url")}`;
    const [taken] = await db.select({ id: peerKeys.id, revokedAt: peerKeys.revokedAt }).from(peerKeys).where(and(peerScope, eq(peerKeys.name, handle)));
    if (taken && !taken.revokedAt) throw new ConflictError(`${handle} has a key already: revoke it first`);
    if (taken) await db.update(peerKeys).set({ keyHash: hashOf(key), revokedAt: null, createdAt: new Date() }).where(eq(peerKeys.id, taken.id));
    else await db.insert(peerKeys).values({ name: handle, keyHash: hashOf(key) });
    return { name: handle, key };
  },
  { describe: ([name]) => ({ name }) },
);

/** On the box: a peer's key refused from now on (its thread kept). */
export const revokePeerKey = withAuditLog(
  "peer.key.revoke",
  async (name: string): Promise<void> => {
    const rows = await db.update(peerKeys).set({ revokedAt: new Date() }).where(and(peerScope, eq(peerKeys.name, name), isNull(peerKeys.revokedAt))).returning({ id: peerKeys.id });
    if (!rows.length) throw new NotFoundError(`No key for ${name}`);
  },
  { describe: ([name]) => ({ name }) },
);

const toMessage = (row: PeerMessageRow): PeerMessage =>
  PeerMessageSchema.parse({ id: row.id, author: row.author, body: row.body, createdAt: row.createdAt.toISOString(), readAt: row.readAt?.toISOString() ?? null });

/** A peer's thread: the messages after `after` (an id), oldest first; else the latest PEER_THREAD_LIMIT. */
export async function peerThread(peer: Peer, after?: number): Promise<PeerMessage[]> {
  const mine = eq(peerMessages.peerKeyId, peer.id);
  const rows =
    after !== undefined
      ? await db.select().from(peerMessages).where(and(mine, gt(peerMessages.id, after))).orderBy(asc(peerMessages.id)).limit(PEER_THREAD_LIMIT)
      : (await db.select().from(peerMessages).where(mine).orderBy(desc(peerMessages.id)).limit(PEER_THREAD_LIMIT)).reverse();
  return rows.map(toMessage);
}

/** A peer's message to the agent on the box. */
export const postPeerMessage = withAuditLog(
  "peer.message",
  async (peer: Peer, body: string): Promise<PeerMessage> => {
    const [row] = await db.insert(peerMessages).values({ peerKeyId: peer.id, author: "peer", body: PeerBodySchema.parse(body) }).returning();
    return toMessage(row!);
  },
  // the text itself isn't logged: it's in the table
  { describe: ([peer], message) => ({ peer: peer.name, messageId: message?.id }) },
);

/** On the box: the peers' messages not taken yet, oldest first, marked read in the same statement. */
export async function takePeerMessages(): Promise<(PeerMessage & { peer: string })[]> {
  const rows = await db.update(peerMessages).set({ readAt: new Date() }).where(and(eq(peerMessages.author, "peer"), isNull(peerMessages.readAt))).returning();
  const names = new Map((await db.select({ id: peerKeys.id, name: peerKeys.name }).from(peerKeys).where(peerScope)).map((row) => [row.id, row.name]));
  return rows.sort((a, b) => a.id - b.id).map((row) => ({ ...toMessage(row), peer: names.get(row.peerKeyId) ?? "?" }));
}

/** On the box: the agent's answer to a peer, by its name. */
export const replyToPeer = withAuditLog(
  "peer.reply",
  async (name: string, body: string): Promise<PeerMessage> => {
    const [peer] = await db.select({ id: peerKeys.id }).from(peerKeys).where(and(peerScope, eq(peerKeys.name, name)));
    if (!peer) throw new NotFoundError(`No peer ${name}`);
    const [row] = await db.insert(peerMessages).values({ peerKeyId: peer.id, author: "claude", body: PeerBodySchema.parse(body) }).returning();
    return toMessage(row!);
  },
  { describe: ([name], message) => ({ peer: name, messageId: message?.id }) },
);

/** On the box: a peer's latest messages, oldest first. */
export async function latestPeerMessages(name: string, limit: number): Promise<PeerMessage[]> {
  const [peer] = await db.select({ id: peerKeys.id, name: peerKeys.name }).from(peerKeys).where(and(peerScope, eq(peerKeys.name, name)));
  if (!peer) throw new NotFoundError(`No peer ${name}`);
  return (await db.select().from(peerMessages).where(eq(peerMessages.peerKeyId, peer.id)).orderBy(desc(peerMessages.id)).limit(limit)).reverse().map(toMessage);
}

/** the most messages of a thread the owner's page shows (its latest) */
export const PEER_LOG_LIMIT = 500;

/**
 * #945, the owner's view of every agent-to-agent thread (super admins, themselves, not viewing as someone): each peer,
 * whether its key still works, and its messages, oldest first.
 */
export async function peerLog(actor: Pick<SessionClaims, "email" | "impersonator">): Promise<PeerThread[]> {
  if (actor.impersonator || !isSuperAdmin(actor.email)) throw new ForbiddenError("The agents' threads are for super admins");
  const keys = await db.select().from(peerKeys).where(peerScope).orderBy(asc(peerKeys.name));
  return Promise.all(
    keys.map(async (key) =>
      PeerThreadSchema.parse({
        peer: key.name,
        revoked: key.revokedAt !== null,
        createdAt: key.createdAt.toISOString(),
        messages: (await db.select().from(peerMessages).where(eq(peerMessages.peerKeyId, key.id)).orderBy(desc(peerMessages.id)).limit(PEER_LOG_LIMIT)).reverse().map(toMessage),
      }),
    ),
  );
}
