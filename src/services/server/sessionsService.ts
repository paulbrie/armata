import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, lt, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { withAuditLog } from "@/lib/audit";
import { db } from "@/lib/db";
import { sessions, users } from "@/lib/db/schema";
import { SESSION_TTL_SECONDS } from "@/lib/auth/session";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { ConflictError, ForbiddenError, NotFoundError, UnauthorizedError } from "@/lib/errors";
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

/** #441: the account a super admin's session views the app as (impersonation). */
const viewedUsers = alias(users, "viewed_users");

/**
 * Who a session cookie belongs to, as the account is now; null for a missing, unknown or expired session, or an account
 * without access. A super admin's session viewing as another account (#441) acts as that account, with `impersonator`
 * set; only while the session's own account is still a super admin and the other one is authorised and isn't one.
 */
export async function resolveSession(token: string | undefined | null): Promise<SessionClaims | null> {
  if (!token || !TOKEN_SHAPE.test(token)) return null;
  const now = new Date();
  const [row] = await db
    .select({
      id: sessions.id,
      sub: users.id,
      email: users.email,
      role: users.role,
      lastUsedAt: sessions.lastUsedAt,
      viewed: { sub: viewedUsers.id, email: viewedUsers.email, role: viewedUsers.role },
    })
    .from(sessions)
    .innerJoin(users, and(eq(users.id, sessions.userId), eq(users.status, "approved")))
    .leftJoin(viewedUsers, and(eq(viewedUsers.id, sessions.actingAsUserId), eq(viewedUsers.status, "approved")))
    .where(and(eq(sessions.tokenHash, hashOf(token)), gt(sessions.expiresAt, now)))
    .limit(1);
  if (!row) return null;
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > TOUCH_MS) {
    await db
      .update(sessions)
      .set({ lastUsedAt: now })
      .where(and(eq(sessions.id, row.id), or(isNull(sessions.lastUsedAt), lt(sessions.lastUsedAt, new Date(now.getTime() - TOUCH_MS)))));
  }
  if (row.viewed && isSuperAdmin(row.email) && !isSuperAdmin(row.viewed.email)) {
    return { ...row.viewed, impersonator: { sub: row.sub, email: row.email } };
  }
  return { sub: row.sub, email: row.email, role: row.role };
}

/**
 * #441: a super admin's session views the app as another account (to try what its owner sees): an authorised one,
 * not their own, not another super admin's. Returns the session's claims from now on.
 */
export const startImpersonation = withAuditLog(
  "session.impersonation.start",
  async (token: string | undefined | null, actor: SessionClaims, userId: string): Promise<SessionClaims> => {
    if (actor.impersonator || !isSuperAdmin(actor.email)) throw new ForbiddenError("Only a super admin may view the app as someone else");
    if (userId === actor.sub) throw new ConflictError("That is your own account");
    const [target] = await db.select({ id: users.id, email: users.email, role: users.role, status: users.status }).from(users).where(eq(users.id, userId)).limit(1);
    if (!target) throw new NotFoundError("User not found");
    if (target.status !== "approved") throw new ConflictError("Only an authorised account can be viewed as");
    if (isSuperAdmin(target.email)) throw new ForbiddenError("A super admin can't be viewed as");
    if (!token || !TOKEN_SHAPE.test(token)) throw new UnauthorizedError();
    const updated = await db
      .update(sessions)
      .set({ actingAsUserId: target.id })
      .where(and(eq(sessions.tokenHash, hashOf(token)), eq(sessions.userId, actor.sub)))
      .returning({ id: sessions.id });
    if (updated.length === 0) throw new UnauthorizedError();
    return { sub: target.id, email: target.email, role: target.role, impersonator: { sub: actor.sub, email: actor.email } };
  },
  { describe: ([, actor, userId]) => ({ userId: actor.sub, viewedUserId: userId }) },
);

/** #441: the session is its own account's again. Fine when it wasn't viewing as anyone. */
export const stopImpersonation = withAuditLog(
  "session.impersonation.stop",
  async (token: string | undefined | null, _claims: SessionClaims): Promise<void> => {
    // `_claims` is for the audit line alone
    if (!token || !TOKEN_SHAPE.test(token)) return;
    await db.update(sessions).set({ actingAsUserId: null }).where(eq(sessions.tokenHash, hashOf(token)));
  },
  { describe: ([, claims]) => ({ userId: claims.impersonator?.sub ?? claims.sub, viewedUserId: claims.impersonator ? claims.sub : undefined }) },
);

/** Signs a session out (its row goes; the cookie is cleared by the route). Unknown tokens are fine. */
export async function deleteSession(token: string | undefined | null): Promise<void> {
  if (!token || !TOKEN_SHAPE.test(token)) return;
  await db.delete(sessions).where(eq(sessions.tokenHash, hashOf(token)));
}
