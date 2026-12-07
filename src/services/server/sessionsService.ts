import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, lt, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { sessions, users } from "@/lib/db/schema";
import { SESSION_TTL_SECONDS } from "@/lib/auth/session";
import type { SessionClaims } from "@/schemas/common/auth";

/**
 * Sign-in sessions (#434: Google is the only way in, and there is no JWT). The session cookie holds a random token;
 * the table keeps its SHA-256 hash. Looking a session up joins its user: an account that is gone or isn't authorised
 * (#430) has no session, and the role is the account's current one. Signing out deletes the row.
 */

/** A session token as the cookie carries it: 32 random bytes, base64url. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;
/** How rarely a session's lastUsedAt is written (every request reads it). */
const TOUCH_MS = 60_000;

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

export interface NewSession {
  /** for the cookie: never stored */
  token: string;
  maxAgeSeconds: number;
}

/** Opens a session for a user (Google sign-in; the e2e helper). Sweeps expired sessions on the way. */
export async function createSession(userId: string, ttlSeconds = SESSION_TTL_SECONDS): Promise<NewSession> {
  const token = randomBytes(32).toString("base64url");
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
  await db.insert(sessions).values({ userId, tokenHash: hashOf(token), expiresAt: new Date(Date.now() + ttlSeconds * 1000) });
  return { token, maxAgeSeconds: ttlSeconds };
}

/** Who a session cookie belongs to, as the account is now; null for a missing, unknown or expired session, or an account without access. */
export async function resolveSession(token: string | undefined | null): Promise<SessionClaims | null> {
  if (!token || !TOKEN_SHAPE.test(token)) return null;
  const now = new Date();
  const [row] = await db
    .select({ id: sessions.id, sub: users.id, email: users.email, role: users.role, lastUsedAt: sessions.lastUsedAt })
    .from(sessions)
    .innerJoin(users, and(eq(users.id, sessions.userId), eq(users.status, "approved")))
    .where(and(eq(sessions.tokenHash, hashOf(token)), gt(sessions.expiresAt, now)))
    .limit(1);
  if (!row) return null;
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > TOUCH_MS) {
    await db
      .update(sessions)
      .set({ lastUsedAt: now })
      .where(and(eq(sessions.id, row.id), or(isNull(sessions.lastUsedAt), lt(sessions.lastUsedAt, new Date(now.getTime() - TOUCH_MS)))));
  }
  return { sub: row.sub, email: row.email, role: row.role };
}

/** Signs a session out (its row goes; the cookie is cleared by the route). Unknown tokens are fine. */
export async function deleteSession(token: string | undefined | null): Promise<void> {
  if (!token || !TOKEN_SHAPE.test(token)) return;
  await db.delete(sessions).where(eq(sessions.tokenHash, hashOf(token)));
}
