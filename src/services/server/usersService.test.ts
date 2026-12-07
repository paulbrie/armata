import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ConflictError, ForbiddenError, NotFoundError, SignInFlowError } from "@/lib/errors";
import { verifyPassword } from "@/lib/auth/password";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));
vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return { ...actual, env: actual.parseEnv({ ...process.env, SUPER_ADMIN_EMAILS: "root@example.com" }) };
});

const {
  authorizeEmail,
  countPendingUsers,
  createUser,
  deleteUserAccount,
  findAuthorizedUser,
  findUserByEmail,
  findUserByGoogleSub,
  findUserById,
  listUsersForAdmin,
  setUserAccess,
  setUserPassword,
  toPublicUser,
  upsertGoogleUser,
} = await import(
  "@/services/server/usersService"
);

describe("usersService", () => {
  let userId: string;

  beforeAll(async () => {
    const user = await createUser({ email: " Ana@Example.com ", password: "correct horse battery" });
    userId = user.id;
  });

  it("creates a user with a normalized email, the default role, a bcrypt hash and access", async () => {
    const row = await findUserById(userId);
    expect(row).toMatchObject({ email: "ana@example.com", role: "user", status: "approved" });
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
      const first = await upsertGoogleUser({ sub: "g-new", email: "New@Example.com", name: " New Person " }, { admin: false });
      expect(first).toMatchObject({ created: true, status: "pending", user: { email: "new@example.com", role: "user" } });
      const row = await findUserByGoogleSub("g-new");
      expect(row).toMatchObject({ id: first.user.id, passwordHash: null, status: "pending", name: "New Person" });
      expect(row!.accessRequestedAt).toBeInstanceOf(Date);

      // #430: it waits for an admin; each try is recorded
      const again = await upsertGoogleUser({ sub: "g-new", email: "new@example.com" }, { admin: false });
      expect(again).toMatchObject({ created: false, status: "pending", user: { id: first.user.id } });
      expect((await findUserByGoogleSub("g-new"))!.accessRequestedAt!.getTime()).toBeGreaterThanOrEqual(row!.accessRequestedAt!.getTime());
    });

    it("links an existing account with the same email (keeping its password and its access)", async () => {
      const { user, status } = await upsertGoogleUser({ sub: "g-ana", email: "ana@example.com" }, { admin: false });
      expect(user.id).toBe(userId);
      expect(status).toBe("approved");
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

      expect(created.status).toBe("approved");

      const promoted = await upsertGoogleUser({ sub: "g-new", email: "new@example.com" }, { admin: true });
      expect(promoted).toMatchObject({ status: "approved", user: { role: "admin" } });
      const stillAdmin = await upsertGoogleUser({ sub: "g-new", email: "new@example.com" }, { admin: false });
      expect(stillAdmin.user.role).toBe("admin");
    });
  });

  describe("who may sign in (#430)", () => {
    const SUPER = "root@example.com";
    let admin: { sub: string; role: "admin" };

    beforeAll(async () => {
      const boss = await upsertGoogleUser({ sub: "g-admin", email: "admin2@example.com" }, { admin: true });
      admin = { sub: boss.user.id, role: "admin" };
    });

    it("is for admins only", async () => {
      const user = { sub: userId, role: "user" as const };
      await expect(listUsersForAdmin(user)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(countPendingUsers(user)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(authorizeEmail(user, { email: "x@example.com" })).rejects.toBeInstanceOf(ForbiddenError);
    });

    it("lists the ones waiting first, and counts them", async () => {
      await upsertGoogleUser({ sub: "g-wait", email: "wait@example.com", name: "Wai T" }, { admin: false });
      const list = await listUsersForAdmin(admin);
      expect(list[0]).toMatchObject({ email: "wait@example.com", name: "Wai T", status: "pending", googleLinked: true, hasPassword: false });
      expect(list.slice(0, await countPendingUsers(admin)).every((user) => user.status === "pending")).toBe(true);
      expect(list.find((user) => user.email === "ana@example.com")).toMatchObject({ status: "approved", hasPassword: true, accessRequestedAt: null });
    });

    it("accepts, takes away and gives back access", async () => {
      const wait = (await findUserByEmail("wait@example.com"))!;
      const before = await countPendingUsers(admin);
      expect(await setUserAccess(admin, wait.id, "approved")).toMatchObject({ status: "approved" });
      expect(await countPendingUsers(admin)).toBe(before - 1);
      expect(await findAuthorizedUser(wait.id)).not.toBeNull();
      await setUserAccess(admin, wait.id, "denied");
      expect(await findAuthorizedUser(wait.id)).toBeNull();
      // a declined account trying again stays out (and is seen trying)
      expect(await upsertGoogleUser({ sub: "g-wait", email: "wait@example.com" }, { admin: false })).toMatchObject({ status: "denied" });
      await setUserAccess(admin, wait.id, "approved");
      expect(await upsertGoogleUser({ sub: "g-wait", email: "wait@example.com" }, { admin: false })).toMatchObject({ status: "approved" });
    });

    it("never changes the admin's own access, or a super admin's", async () => {
      await expect(setUserAccess(admin, admin.sub, "denied")).rejects.toBeInstanceOf(ForbiddenError);
      await expect(deleteUserAccount(admin, admin.sub)).rejects.toBeInstanceOf(ForbiddenError);
      const root = await authorizeEmail(admin, { email: SUPER });
      expect(root.superAdmin).toBe(true);
      await expect(setUserAccess(admin, root.id, "denied")).rejects.toBeInstanceOf(ForbiddenError);
      await expect(setUserAccess(admin, "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f", "approved")).rejects.toBeInstanceOf(NotFoundError);
    });

    it("authorises an email beforehand: its first Google sign-in gets straight in", async () => {
      const early = await authorizeEmail(admin, { email: " Early@Example.com " });
      expect(early).toMatchObject({ email: "early@example.com", status: "approved", googleLinked: false, hasPassword: false });
      await expect(authorizeEmail(admin, { email: "early@example.com" })).rejects.toBeInstanceOf(ConflictError);
      const signIn = await upsertGoogleUser({ sub: "g-early", email: "early@example.com" }, { admin: false });
      expect(signIn).toMatchObject({ created: false, status: "approved", user: { id: early.id } });
    });

    it("authorising the email of someone waiting lets them in", async () => {
      const { user } = await upsertGoogleUser({ sub: "g-late", email: "late@example.com" }, { admin: false });
      expect(await authorizeEmail(admin, { email: "late@example.com" })).toMatchObject({ id: user.id, status: "approved" });
    });

    it("deletes only an account that isn't authorised", async () => {
      const late = (await findUserByEmail("late@example.com"))!;
      await expect(deleteUserAccount(admin, late.id)).rejects.toBeInstanceOf(ConflictError);
      await setUserAccess(admin, late.id, "denied");
      await deleteUserAccount(admin, late.id);
      expect(await findUserById(late.id)).toBeNull();
    });
  });
});
