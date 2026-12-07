import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));
vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return { ...actual, env: actual.parseEnv({ ...process.env, SUPER_ADMIN_EMAILS: "root@example.com,other-root@example.com" }) };
});

const { db } = await import("@/lib/db");
const { users } = await import("@/lib/db/schema");
const { eq } = await import("drizzle-orm");
const { createSession, resolveSession, startImpersonation, stopImpersonation } = await import("@/services/server/sessionsService");
const { createUser, setUserAccess } = await import("@/services/server/usersService");

describe("sessionsService: a super admin viewing the app as another account (#441)", () => {
  let root: string;
  let otherRoot: string;
  let admin: string;
  let ana: string;
  let pending: string;

  beforeAll(async () => {
    root = (await createUser({ email: "root@example.com", role: "admin" })).user.id;
    otherRoot = (await createUser({ email: "other-root@example.com", role: "admin" })).user.id;
    admin = (await createUser({ email: "boss@example.com", role: "admin" })).user.id;
    ana = (await createUser({ email: "ana@example.com" })).user.id;
    pending = (await createUser({ email: "waits@example.com" })).user.id;
    await db.update(users).set({ status: "pending" }).where(eq(users.id, pending));
  });

  const signIn = async (userId: string) => {
    const { token } = await createSession(userId);
    return { token, claims: (await resolveSession(token))! };
  };

  it("acts as the other account until stopped, then as the super admin again", async () => {
    const { token, claims } = await signIn(root);
    const viewing = await startImpersonation(token, claims, ana);
    const expected = { sub: ana, email: "ana@example.com", role: "user", impersonator: { sub: root, email: "root@example.com" } };
    expect(viewing).toEqual(expected);
    expect(await resolveSession(token)).toEqual(expected);

    // the super admin's other sessions (another browser) are their own
    const elsewhere = await signIn(root);
    expect(elsewhere.claims).toEqual({ sub: root, email: "root@example.com", role: "admin" });

    await stopImpersonation(token, viewing);
    expect(await resolveSession(token)).toEqual({ sub: root, email: "root@example.com", role: "admin" });
  });

  it("is for super admins alone, not while already viewing as someone, and only on an authorised account that isn't one", async () => {
    const boss = await signIn(admin);
    await expect(startImpersonation(boss.token, boss.claims, ana)).rejects.toThrow(/super admin/);

    const { token, claims } = await signIn(root);
    await expect(startImpersonation(token, claims, root)).rejects.toThrow(/your own/);
    await expect(startImpersonation(token, claims, otherRoot)).rejects.toThrow(/can't be viewed as/);
    await expect(startImpersonation(token, claims, pending)).rejects.toThrow(/authorised/);
    await expect(startImpersonation(token, claims, "6f9b7c1e-0000-4000-8000-00000000dead")).rejects.toThrow(/not found/);

    const viewing = await startImpersonation(token, claims, admin);
    expect(viewing.role).toBe("admin");
    await expect(startImpersonation(token, viewing, ana)).rejects.toThrow(/super admin/);

    // someone else's session token: refused
    await expect(startImpersonation(boss.token, claims, ana)).rejects.toThrow();
    expect(await resolveSession(boss.token)).toEqual(boss.claims);
  });

  it("ends by itself when the other account loses its access or the session's owner stops being a super admin", async () => {
    const { token, claims } = await signIn(root);
    await startImpersonation(token, claims, ana);

    await setUserAccess({ sub: root, role: "admin" }, ana, "denied");
    expect(await resolveSession(token)).toEqual({ sub: root, email: "root@example.com", role: "admin" });
    await setUserAccess({ sub: root, role: "admin" }, ana, "approved");
    expect((await resolveSession(token))!.sub).toBe(ana);

    // out of SUPER_ADMIN_EMAILS (here: the email changes; in life, the variable does)
    await db.update(users).set({ email: "former-root@example.com" }).where(eq(users.id, root));
    expect(await resolveSession(token)).toEqual({ sub: root, email: "former-root@example.com", role: "admin" });
    await db.update(users).set({ email: "root@example.com" }).where(eq(users.id, root));
  });
});
