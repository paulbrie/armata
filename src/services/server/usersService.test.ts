import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ConflictError, NotFoundError } from "@/lib/errors";
import { verifyPassword } from "@/lib/auth/password";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { createUser, findUserByEmail, findUserById, setUserPassword, toPublicUser } = await import(
  "@/services/server/usersService"
);

describe("usersService", () => {
  let userId: string;

  beforeAll(async () => {
    const user = await createUser({ email: " Ana@Example.com ", password: "correct horse battery" });
    userId = user.id;
  });

  it("creates a user with a normalized email, the default role and a bcrypt hash", async () => {
    const row = await findUserById(userId);
    expect(row).toMatchObject({ email: "ana@example.com", role: "user" });
    expect(row!.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    expect(await verifyPassword("correct horse battery", row!.passwordHash)).toBe(true);
  });

  it("never exposes the hash", async () => {
    const row = await findUserById(userId);
    expect(Object.keys(toPublicUser(row!)).sort()).toEqual(["createdAt", "email", "id", "role", "updatedAt"]);
  });

  it("finds by email case-insensitively", async () => {
    expect((await findUserByEmail("ANA@example.com"))?.id).toBe(userId);
    expect(await findUserByEmail("nobody@example.com")).toBeNull();
  });

  it("turns a duplicate email into a ConflictError (unique violation)", async () => {
    await expect(createUser({ email: "ana@example.com", password: "another password" })).rejects.toBeInstanceOf(ConflictError);
  });

  it("rejects weak passwords before touching the database", async () => {
    await expect(createUser({ email: "weak@example.com", password: "short" })).rejects.toThrow();
    expect(await findUserByEmail("weak@example.com")).toBeNull();
  });

  it("sets a new password and bumps updatedAt", async () => {
    const before = await findUserById(userId);
    const user = await setUserPassword(userId, "a brand new password");
    const after = await findUserById(userId);
    expect(await verifyPassword("a brand new password", after!.passwordHash)).toBe(true);
    expect(new Date(user.updatedAt).getTime()).toBeGreaterThanOrEqual(before!.updatedAt.getTime());
    await expect(setUserPassword("6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f", "whatever password")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});
