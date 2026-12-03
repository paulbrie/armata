import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users, type UserRow } from "@/lib/db/schema";
import { isUniqueViolation } from "@/lib/db/errors";
import { withAuditLog } from "@/lib/audit";
import { hashPassword } from "@/lib/auth/password";
import { ConflictError, NotFoundError } from "@/lib/errors";
import { CreateUserInputSchema, PublicUserSchema, type CreateUserInput, type PublicUser } from "@/schemas/entities/user";
import { EmailSchema, NewPasswordSchema } from "@/schemas/common/primitives";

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
