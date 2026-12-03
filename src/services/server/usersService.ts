import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users, type UserRow } from "@/lib/db/schema";
import { isUniqueViolation } from "@/lib/db/errors";
import { withAuditLog } from "@/lib/audit";
import { hashPassword } from "@/lib/auth/password";
import { ConflictError, NotFoundError, SignInFlowError } from "@/lib/errors";
import { CreateUserInputSchema, PublicUserSchema, type CreateUserInput, type PublicUser } from "@/schemas/entities/user";
import { EmailSchema, NewPasswordSchema } from "@/schemas/common/primitives";
import type { Role } from "@/schemas/common/roles";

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

export const createUser = withAuditLog(
  "user.create",
  async (input: CreateUserInput): Promise<PublicUser> => {
    const { email, password, role } = CreateUserInputSchema.parse(input);
    const passwordHash = await hashPassword(password);
    try {
      const [row] = await db.insert(users).values({ email, passwordHash, role }).returning();
      return toPublicUser(row);
    } catch (error) {
      if (isUniqueViolation(error, "users_email_unique")) throw new ConflictError("A user with this email already exists");
      throw error;
    }
  },
  { describe: ([input], user) => ({ email: input.email, role: input.role ?? "user", userId: user?.id }) },
);

export const setUserPassword = withAuditLog(
  "user.set-password",
  async (userId: string, password: string): Promise<PublicUser> => {
    const passwordHash = await hashPassword(NewPasswordSchema.parse(password));
    const [row] = await db.update(users).set({ passwordHash }).where(eq(users.id, userId)).returning();
    if (!row) throw new NotFoundError("User not found");
    return toPublicUser(row);
  },
  { describe: ([userId]) => ({ userId }) },
);

export async function findUserByGoogleSub(sub: string): Promise<UserRow | null> {
  const [row] = await db.select().from(users).where(eq(users.googleSub, sub)).limit(1);
  return row ?? null;
}

export interface GoogleAccount {
  sub: string;
  /** lower-cased and verified by Google */
  email: string;
}

export interface GoogleUserResult {
  user: PublicUser;
  created: boolean;
}

/**
 * The user for a verified Google account: the one already linked to it, else the one with the same email
 * (linked now: Google vouched for the address), else a new password-less account. `admin` (a super admin
 * email) makes sure the account has the admin role; it never demotes anyone.
 */
export const upsertGoogleUser = withAuditLog(
  "user.google-sign-in",
  async (account: GoogleAccount, options: { admin: boolean }): Promise<GoogleUserResult> => {
    const email = EmailSchema.parse(account.email);
    const role: Role | undefined = options.admin ? "admin" : undefined;

    const linked = await findUserByGoogleSub(account.sub);
    if (linked) {
      if (!role || linked.role === role) return { user: toPublicUser(linked), created: false };
      const [row] = await db.update(users).set({ role }).where(eq(users.id, linked.id)).returning();
      return { user: toPublicUser(row), created: false };
    }

    const existing = await findUserByEmail(email);
    if (existing) {
      // another Google account already owns this email's user (Google reassigned the address): refuse
      if (existing.googleSub) throw new SignInFlowError("google_failed", "Email is linked to another Google account");
      const [row] = await db
        .update(users)
        .set({ googleSub: account.sub, ...(role ? { role } : {}) })
        .where(eq(users.id, existing.id))
        .returning();
      return { user: toPublicUser(row), created: false };
    }

    try {
      const [row] = await db
        .insert(users)
        .values({ email, googleSub: account.sub, passwordHash: null, role: role ?? "user" })
        .returning();
      return { user: toPublicUser(row), created: true };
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
    }),
  },
);
