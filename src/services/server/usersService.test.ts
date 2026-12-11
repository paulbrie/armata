import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ConflictError, ForbiddenError, NotFoundError, SignInFlowError } from "@/lib/errors";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));
vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return { ...actual, env: actual.parseEnv({ ...process.env, SUPER_ADMIN_EMAILS: "root@example.com" }) };
});

const { db } = await import("@/lib/db");
const { users } = await import("@/lib/db/schema");
const { eq } = await import("drizzle-orm");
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
  lookUpUser,
  setUserAccess,
  toPublicUser,
  upsertGoogleUser,
} = await import(
  "@/services/server/usersService"
);

describe("usersService", () => {
  let userId: string;

  beforeAll(async () => {
    const { user } = await createUser({ email: " Ana@Example.com " });
    userId = user.id;
  });

  it("authorises an account for an operator: normalized email, the default role, approved (#434: no password)", async () => {
    const row = await findUserById(userId);
    expect(row).toMatchObject({ email: "ana@example.com", role: "user", status: "approved", googleSub: null });
    expect(Object.keys(toPublicUser(row!)).sort()).toEqual(["createdAt", "email", "id", "role", "updatedAt"]);
  });

  it("finds by email case-insensitively", async () => {
    expect((await findUserByEmail("ANA@example.com"))?.id).toBe(userId);
    expect(await findUserByEmail("nobody@example.com")).toBeNull();
  });

  it("authorises an existing account again (and gives it a role when asked) instead of failing", async () => {
    const declined = await createUser({ email: "back@example.com" });
    await db.update(users).set({ status: "denied" }).where(eq(users.id, declined.user.id));
    expect(await createUser({ email: "back@example.com", role: "admin" })).toMatchObject({
      created: false,
      user: { id: declined.user.id, role: "admin" },
    });
    expect((await findUserById(declined.user.id))!.status).toBe("approved");
    await expect(createUser({ email: "not an email" })).rejects.toThrow();
  });

  describe("upsertGoogleUser", () => {
    it("creates a user on the first sign-in, then finds it by Google sub", async () => {
      const first = await upsertGoogleUser({ sub: "g-new", email: "New@Example.com", name: " New Person " }, { admin: false });
      expect(first).toMatchObject({ created: true, status: "pending", user: { email: "new@example.com", role: "user" } });
      const row = await findUserByGoogleSub("g-new");
      expect(row).toMatchObject({ id: first.user.id, status: "pending", name: "New Person" });
      expect(row!.accessRequestedAt).toBeInstanceOf(Date);

      expect(first.request).toEqual({ again: false });

      // #430: it waits for an admin; each try is recorded, but a try within a day isn't news for the admins
      const again = await upsertGoogleUser({ sub: "g-new", email: "new@example.com" }, { admin: false });
      expect(again).toMatchObject({ created: false, status: "pending", user: { id: first.user.id }, request: null });
      expect((await findUserByGoogleSub("g-new"))!.accessRequestedAt!.getTime()).toBeGreaterThanOrEqual(row!.accessRequestedAt!.getTime());
    });

    it("links an existing account with the same email (keeping its access)", async () => {
      const { user, status } = await upsertGoogleUser({ sub: "g-ana", email: "ana@example.com" }, { admin: false });
      expect(user.id).toBe(userId);
      expect(status).toBe("approved");
      const row = await findUserById(userId);
      expect(row).toMatchObject({ googleSub: "g-ana", role: "user" });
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

  it("tells the admins again of a request still waiting a day later, never of a declined or authorised account", async () => {
    const { user } = await upsertGoogleUser({ sub: "g-slow", email: "slow@example.com" }, { admin: false });
    await db.update(users).set({ accessRequestedAt: new Date(Date.now() - 25 * 3600 * 1000) }).where(eq(users.id, user.id));
    expect((await upsertGoogleUser({ sub: "g-slow", email: "slow@example.com" }, { admin: false })).request).toEqual({ again: true });
    await db.update(users).set({ status: "denied", accessRequestedAt: new Date(0) }).where(eq(users.id, user.id));
    expect((await upsertGoogleUser({ sub: "g-slow", email: "slow@example.com" }, { admin: false })).request).toBeNull();
    await db.update(users).set({ status: "approved" }).where(eq(users.id, user.id));
    expect((await upsertGoogleUser({ sub: "g-slow", email: "slow@example.com" }, { admin: false })).request).toBeNull();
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
      expect(list[0]).toMatchObject({ email: "wait@example.com", name: "Wai T", status: "pending", googleLinked: true });
      expect(list.slice(0, await countPendingUsers(admin)).every((user) => user.status === "pending")).toBe(true);
      expect(list.find((user) => user.email === "ana@example.com")).toMatchObject({ status: "approved", googleLinked: true, accessRequestedAt: null });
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
      expect(early).toMatchObject({ email: "early@example.com", status: "approved", googleLinked: false });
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

    it("keeps who asks from their sign-in, only while they ask (#908)", async () => {
      const profile = {
        picture: "https://lh3.googleusercontent.com/a/x",
        givenName: "Pro",
        familyName: "File",
        hostedDomain: "acme.io",
        locale: "fr",
        device: "Chrome on macOS",
        freeMail: false,
        at: "2026-12-11T12:00:00.000Z",
      };
      await upsertGoogleUser({ sub: "g-pro", email: "pro@acme.io", name: "Pro File", profile }, { admin: false });
      const listed = (await listUsersForAdmin(admin)).find((user) => user.email === "pro@acme.io");
      expect(listed).toMatchObject({ profile, lookup: null });
      // an authorised account's sign-ins aren't kept
      const boss = await upsertGoogleUser({ sub: "g-boss2", email: "boss2@example.com", profile }, { admin: true });
      expect((await findUserById(boss.user.id))!.profile).toBeNull();
    });

    it("looks someone up on an admin's button, in the background (#908)", async () => {
      const pro = (await findUserByEmail("pro@acme.io"))!;
      await expect(lookUpUser({ sub: userId, role: "user" }, pro.id)).rejects.toBeInstanceOf(ForbiddenError);

      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const run = vi.fn(async (subject: { email: string; profile: { hostedDomain: string | null } | null }) => {
        await gate;
        expect(subject).toMatchObject({ email: "pro@acme.io", profile: { hostedDomain: "acme.io" } });
        return { summary: "Pro File works at Acme.", confidence: "high" as const, links: [{ title: "Acme", url: "https://acme.io/team" }] };
      });
      const started = await lookUpUser(admin, pro.id, run);
      expect(started.user.lookup).toMatchObject({ status: "running", summary: null });
      // a second click while it runs starts nothing
      await lookUpUser(admin, pro.id, run);
      release();
      await started.done;
      expect(run).toHaveBeenCalledTimes(1);
      const after = (await listUsersForAdmin(admin)).find((user) => user.id === pro.id)!;
      expect(after.lookup).toMatchObject({ status: "done", summary: "Pro File works at Acme.", confidence: "high", links: [{ url: "https://acme.io/team" }] });

      const failed = await lookUpUser(admin, pro.id, async () => {
        throw new Error("Not logged in");
      });
      await failed.done;
      expect((await listUsersForAdmin(admin)).find((user) => user.id === pro.id)!.lookup).toMatchObject({ status: "failed", error: "Not logged in" });
    });

    it("shows a lookup cut short by a restart as failed (#908)", async () => {
      const pro = (await findUserByEmail("pro@acme.io"))!;
      const long = { status: "running", startedAt: "2026-01-01T00:00:00.000Z", finishedAt: null, summary: null, confidence: null, links: [], error: null };
      await db.update(users).set({ lookup: long }).where(eq(users.id, pro.id));
      expect((await listUsersForAdmin(admin)).find((user) => user.id === pro.id)!.lookup).toMatchObject({ status: "failed" });
      // and it can be started again
      const again = await lookUpUser(admin, pro.id, async () => ({ summary: "Again.", confidence: "low" as const, links: [] }));
      expect(again.user.lookup).toMatchObject({ status: "running" });
      await again.done;
    });

    it("starts one lookup for two clicks at once (#913)", async () => {
      const pro = (await findUserByEmail("pro@acme.io"))!;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const run = vi.fn(async () => {
        await gate;
        return { summary: "Once.", confidence: "medium" as const, links: [] };
      });
      const [first, second] = await Promise.all([lookUpUser(admin, pro.id, run), lookUpUser(admin, pro.id, run)]);
      expect(first.user.lookup?.status).toBe("running");
      expect(second.user.lookup?.status).toBe("running");
      release();
      await Promise.all([first.done, second.done]);
      expect(run).toHaveBeenCalledTimes(1);
      expect((await findUserById(pro.id))!.lookup).toMatchObject({ status: "done", summary: "Once." });
    });

    it("looks up only someone who asks to join or was declined (#913)", async () => {
      const run = vi.fn(async () => ({ summary: "x", confidence: "low" as const, links: [] }));
      const ana = (await findUserByEmail("ana@example.com"))!;
      await expect(lookUpUser(admin, ana.id, run)).rejects.toBeInstanceOf(ConflictError);
      await expect(lookUpUser(admin, admin.sub, run)).rejects.toBeInstanceOf(ConflictError);
      await expect(lookUpUser(admin, "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f", run)).rejects.toBeInstanceOf(NotFoundError);
      expect(run).not.toHaveBeenCalled();
      expect((await findUserById(ana.id))!.lookup).toBeNull();
      // a declined one may be
      const declined = await upsertGoogleUser({ sub: "g-no", email: "no@example.com" }, { admin: false });
      await setUserAccess(admin, declined.user.id, "denied");
      await (await lookUpUser(admin, declined.user.id, run)).done;
      expect(run).toHaveBeenCalledTimes(1);
    });
  });
});
