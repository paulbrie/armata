import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ConflictError, NotFoundError, SignInFlowError } from "@/lib/errors";
import { verifyPassword } from "@/lib/auth/password";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { createUser, findUserByEmail, findUserByGoogleSub, findUserById, setUserPassword, toPublicUser, upsertGoogleUser } = await import(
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
    expect(await verifyPassword("correct horse battery", row!.passwordHash!)).toBe(true);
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
    expect(await verifyPassword("a brand new password", after!.passwordHash!)).toBe(true);
    expect(new Date(user.updatedAt).getTime()).toBeGreaterThanOrEqual(before!.updatedAt.getTime());
    await expect(setUserPassword("6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f", "whatever password")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  describe("upsertGoogleUser", () => {
    it("creates a password-less user on the first sign-in, then finds it by Google sub", async () => {
      const first = await upsertGoogleUser({ sub: "g-new", email: "New@Example.com" }, { admin: false });
      expect(first).toMatchObject({ created: true, user: { email: "new@example.com", role: "user" } });
      const row = await findUserByGoogleSub("g-new");
      expect(row).toMatchObject({ id: first.user.id, passwordHash: null });

      const again = await upsertGoogleUser({ sub: "g-new", email: "new@example.com" }, { admin: false });
      expect(again).toEqual({ created: false, user: first.user });
    });

    it("links an existing account with the same email (keeping its password)", async () => {
      const { user } = await upsertGoogleUser({ sub: "g-ana", email: "ana@example.com" }, { admin: false });
      expect(user.id).toBe(userId);
      const row = await findUserById(userId);
      expect(row).toMatchObject({ googleSub: "g-ana", role: "user" });
      expect(row!.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    });

    it("refuses an email already linked to another Google account", async () => {
      await expect(upsertGoogleUser({ sub: "g-other", email: "ana@example.com" }, { admin: false })).rejects.toBeInstanceOf(
        SignInFlowError,
      );
    });

    it("makes super admins admin, on creation and on later sign-ins, and never demotes", async () => {
      const created = await upsertGoogleUser({ sub: "g-boss", email: "boss@example.com" }, { admin: true });
      expect(created.user.role).toBe("admin");

      const promoted = await upsertGoogleUser({ sub: "g-new", email: "new@example.com" }, { admin: true });
      expect(promoted.user.role).toBe("admin");
      const stillAdmin = await upsertGoogleUser({ sub: "g-new", email: "new@example.com" }, { admin: false });
      expect(stillAdmin.user.role).toBe("admin");
    });
  });
});
