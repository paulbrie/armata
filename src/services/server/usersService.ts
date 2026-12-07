import "server-only";
import { and, count, desc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { users, type NewUserRow, type UserRow } from "@/lib/db/schema";
import { isUniqueViolation } from "@/lib/db/errors";
import { withAuditLog } from "@/lib/audit";
import { env } from "@/lib/env";
import { ConflictError, ForbiddenError, NotFoundError, SignInFlowError } from "@/lib/errors";
import { CreateUserInputSchema, PublicUserSchema, type CreateUserInput, type PublicUser } from "@/schemas/entities/user";
import { EmailSchema } from "@/schemas/common/primitives";
import type { UserStatus } from "@/schemas/common/roles";
import type { SessionClaims } from "@/schemas/common/auth";
import {
  AdminUserSchema,
  AuthorizeEmailInputSchema,
  type AccessDecision,
  type AdminUser,
  type AuthorizeEmailInput,
} from "@/schemas/entities/admin-user";

export function toPublicUser(row: UserRow): PublicUser {
  return PublicUserSchema.parse({
    id: row.id,
    email: row.email,
    role: row.role,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

export async function findUserByEmail(email: string): Promise<UserRow | null> {
  const normalized = EmailSchema.parse(email);
  const [row] = await db.select().from(users).where(eq(users.email, normalized)).limit(1);
  return row ?? null;
}

export async function findUserById(id: string): Promise<UserRow | null> {
  const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return row ?? null;
}

export interface CreatedUser {
  user: PublicUser;
  created: boolean;
}

/**
 * An operator authorises an account (`npm run user:create`, the e2e setup): a new one, approved, or an existing one,
 * approved now (and given `role` when one is passed). Its owner signs in with Google (#434: there are no passwords).
 */
export const createUser = withAuditLog(
  "user.create",
  async (input: CreateUserInput): Promise<CreatedUser> => {
    const { email, role } = CreateUserInputSchema.parse(input);
    const existing = await findUserByEmail(email);
    if (existing) {
      const [row] = await db
        .update(users)
        .set({ status: "approved", ...(role ? { role } : {}) })
        .where(eq(users.id, existing.id))
        .returning();
      return { user: toPublicUser(row), created: false };
    }
    try {
      const [row] = await db.insert(users).values({ email, role: role ?? "user", status: "approved" }).returning();
      return { user: toPublicUser(row), created: true };
    } catch (error) {
      if (isUniqueViolation(error, "users_email_unique")) throw new ConflictError("A user with this email already exists");
      throw error;
    }
  },
  { describe: ([input], result) => ({ email: input.email, role: input.role, userId: result?.user.id, created: result?.created }) },
);

export async function findUserByGoogleSub(sub: string): Promise<UserRow | null> {
  const [row] = await db.select().from(users).where(eq(users.googleSub, sub)).limit(1);
  return row ?? null;
}

export interface GoogleAccount {
  sub: string;
  /** lower-cased and verified by Google */
  email: string;
  /** the account's display name, when Google gives it */
  name?: string;
}

export interface GoogleUserResult {
  user: PublicUser;
  created: boolean;
  /** whether it may sign in (#430): only `approved` gets a session */
  status: UserStatus;
  /**
   * The admins should hear of this sign-in (#430): a new account waiting, or one still waiting that last asked a day
   * ago or more (`again`). Null otherwise (authorised, declined, or asked again within a day).
   */
  request: { again: boolean } | null;
}

/** A waiting account asking again sooner than this isn't mailed again. */
export const REQUEST_REMINDER_MS = 24 * 60 * 60 * 1000;

/**
 * The user for a verified Google account: the one already linked to it, else the one with the same email
 * (linked now: Google vouched for the address; an admin may have authorised that email beforehand), else a new
 * account that waits for an admin (#430). `admin` (a super admin email) makes sure the account has the
 * admin role and is authorised; it never demotes anyone. A sign-in by an account that isn't authorised is recorded
 * (`accessRequestedAt`), for the admins' Users page.
 */
export const upsertGoogleUser = withAuditLog(
  "user.google-sign-in",
  async (account: GoogleAccount, options: { admin: boolean }): Promise<GoogleUserResult> => {
    const email = EmailSchema.parse(account.email);
    const name = account.name?.trim().slice(0, 200) || null;
    const promote = options.admin ? ({ role: "admin", status: "approved" } as const) : {};

    /** What this sign-in changes on an existing row (nothing when it's an authorised account as it was). */
    const changesFor = (row: UserRow): Partial<NewUserRow> => {
      const changes: Partial<NewUserRow> = {};
      if (options.admin && row.role !== "admin") changes.role = "admin";
      if (options.admin && row.status !== "approved") changes.status = "approved";
      if (name && row.name !== name) changes.name = name;
      if (!options.admin && row.status !== "approved") changes.accessRequestedAt = new Date();
      return changes;
    };
    /** `before`: the row as it was (null for a new one), to tell whether this request is news for the admins. */
    const result = (row: UserRow, created: boolean, before: UserRow | null): GoogleUserResult => {
      const asked = before?.accessRequestedAt?.getTime();
      const news = row.status === "pending" && (created || asked === undefined || Date.now() - asked >= REQUEST_REMINDER_MS);
      return { user: toPublicUser(row), created, status: row.status, request: news ? { again: !created && asked !== undefined } : null };
    };

    const linked = await findUserByGoogleSub(account.sub);
    if (linked) {
      const changes = changesFor(linked);
      if (Object.keys(changes).length === 0) return result(linked, false, linked);
      const [row] = await db.update(users).set(changes).where(eq(users.id, linked.id)).returning();
      return result(row, false, linked);
    }

    const existing = await findUserByEmail(email);
    if (existing) {
      // another Google account already owns this email's user (Google reassigned the address): refuse
      if (existing.googleSub) throw new SignInFlowError("google_failed", "Email is linked to another Google account");
      const [row] = await db
        .update(users)
        .set({ googleSub: account.sub, ...changesFor(existing) })
        .where(eq(users.id, existing.id))
        .returning();
      return result(row, false, existing);
    }

    try {
      const [row] = await db
        .insert(users)
        .values({
          email,
          googleSub: account.sub,
          name,
          role: "user",
          status: "pending",
          accessRequestedAt: new Date(),
          ...promote,
          ...(options.admin ? { accessRequestedAt: null } : {}),
        })
        .returning();
      return result(row, true, null);
    } catch (error) {
      // a concurrent first sign-in of the same account won the race: signing in again finds it
      if (isUniqueViolation(error)) throw new SignInFlowError("google_failed", "Concurrent first Google sign-in");
      throw error;
    }
  },
  {
    describe: ([account, options], result) => ({
      email: account.email,
      admin: options.admin,
      userId: result?.user.id,
      created: result?.created,
      status: result?.status,
      request: result?.request ? (result.request.again ? "again" : "new") : undefined,
    }),
  },
);

// --- the admins' Users page (#430) ------------------------------------------------------------------------

type Actor = Pick<SessionClaims, "sub" | "role">;

const isSuperAdmin = (email: string) => env.SUPER_ADMIN_EMAILS.includes(email);

export function toAdminUser(row: UserRow): AdminUser {
  return AdminUserSchema.parse({
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    status: row.status,
    superAdmin: isSuperAdmin(row.email),
    googleLinked: row.googleSub !== null,
    accessRequestedAt: row.accessRequestedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  });
}

function requireAdmin(actor: Actor): void {
  if (actor.role !== "admin") throw new ForbiddenError("Only admins manage who may sign in");
}

/** An account another admin may act on: not their own, not a super admin's (SUPER_ADMIN_EMAILS). */
async function manageableUser(actor: Actor, id: string): Promise<UserRow> {
  const row = await findUserById(id);
  if (!row) throw new NotFoundError("User not found");
  if (row.id === actor.sub) throw new ForbiddenError("You can't change your own access");
  if (isSuperAdmin(row.email)) throw new ForbiddenError("A super admin (SUPER_ADMIN_EMAILS) is always authorised");
  return row;
}

/** Every account: the ones waiting for an answer first (latest request first), then the newest. */
export async function listUsersForAdmin(actor: Actor): Promise<AdminUser[]> {
  requireAdmin(actor);
  const rows = await db
    .select()
    .from(users)
    .orderBy(sql`case when ${users.status} = 'pending' then 0 else 1 end`, desc(users.accessRequestedAt), desc(users.createdAt));
  return rows.map(toAdminUser);
}

/** How many accounts wait for an admin's answer. */
export async function countPendingUsers(actor: Actor): Promise<number> {
  requireAdmin(actor);
  const [row] = await db.select({ count: count() }).from(users).where(eq(users.status, "pending"));
  return row?.count ?? 0;
}

/**
 * Authorises an email before its owner signs in: an account, approved, that their first Google
 * sign-in links (same email). An account that already exists with that email is approved instead.
 */
export const authorizeEmail = withAuditLog(
  "user.authorize-email",
  async (actor: Actor, input: AuthorizeEmailInput): Promise<AdminUser> => {
    requireAdmin(actor);
    const { email } = AuthorizeEmailInputSchema.parse(input);
    const existing = await findUserByEmail(email);
    if (existing) {
      if (existing.status === "approved") throw new ConflictError(`${email} is already authorised`);
      const [row] = await db.update(users).set({ status: "approved" }).where(eq(users.id, existing.id)).returning();
      return toAdminUser(row);
    }
    try {
      const [row] = await db.insert(users).values({ email, status: "approved" }).returning();
      return toAdminUser(row);
    } catch (error) {
      if (isUniqueViolation(error, "users_email_unique")) throw new ConflictError(`${email} has just been added`);
      throw error;
    }
  },
  { describe: ([actor, input], user) => ({ by: actor.sub, email: input.email, userId: user?.id }) },
);

/**
 * Lets an account in (`approved`: accept a request, give access back) or keeps it out (`denied`: decline a request,
 * take access away). Taking it away works at once: every call re-checks the account (requireSession, the extension
 * and bridge tokens) and the agent worker stops playing its AIs.
 */
export const setUserAccess = withAuditLog(
  "user.set-access",
  async (actor: Actor, id: string, status: AccessDecision): Promise<AdminUser> => {
    requireAdmin(actor);
    const target = await manageableUser(actor, id);
    if (target.status === status) return toAdminUser(target);
    const [row] = await db.update(users).set({ status }).where(eq(users.id, target.id)).returning();
    return toAdminUser(row);
  },
  { describe: ([actor, id, status], user) => ({ by: actor.sub, userId: id, status, email: user?.email }) },
);

/**
 * Deletes an account that isn't authorised (a request nobody wants to keep; it may ask again by signing in), with
 * everything it owns. An authorised account loses its access first (`setUserAccess`), so a deletion is never a
 * single slip.
 */
export const deleteUserAccount = withAuditLog(
  "user.delete",
  async (actor: Actor, id: string): Promise<void> => {
    requireAdmin(actor);
    const target = await manageableUser(actor, id);
    if (target.status === "approved") throw new ConflictError("Remove this account's access before deleting it");
    await db.delete(users).where(eq(users.id, target.id));
  },
  { describe: ([actor, id]) => ({ by: actor.sub, userId: id }) },
);

/** The account behind a session or a token, when it may still use the app (exists and is authorised). */
export async function findAuthorizedUser(id: string): Promise<UserRow | null> {
  const [row] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, id), eq(users.status, "approved")))
    .limit(1);
  return row ?? null;
}
