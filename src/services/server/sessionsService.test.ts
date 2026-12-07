import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { UnauthorizedError } from "@/lib/errors";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { sessions, users } = await import("@/lib/db/schema");
const { eq } = await import("drizzle-orm");
const { logger } = await import("@/lib/logger");
const { createSession, deleteSession, resolveSession } = await import("@/services/server/sessionsService");
const { getSessionUser } = await import("@/services/server/authService");
const { createUser, findUserByEmail, setUserAccess } = await import("@/services/server/usersService");

describe("sessionsService (#434: database sessions, no JWT)", () => {
  afterEach(() => vi.restoreAllMocks());
  let ana: string;
  let admin: string;

  beforeAll(async () => {
    ana = (await createUser({ email: "ana@example.com" })).user.id;
    admin = (await createUser({ email: "boss@example.com", role: "admin" })).user.id;
  });

  it("opens a session whose token only the cookie has, and resolves it to the account as it is", async () => {
    const { token, maxAgeSeconds } = await createSession(ana);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(maxAgeSeconds).toBe(168 * 3600);
    expect(JSON.stringify(await db.select().from(sessions))).not.toContain(token);

    const claims = await resolveSession(token);
    expect(claims).toEqual({ sub: ana, email: "ana@example.com", role: "user" });
    expect(await getSessionUser(claims!)).toMatchObject({ id: ana, email: "ana@example.com" });
    const [row] = await db.select().from(sessions).where(eq(sessions.userId, ana));
    expect(row!.lastUsedAt).not.toBeNull();

    // the role is read each time, not kept in the cookie
    await db.update(users).set({ role: "admin" }).where(eq(users.id, ana));
    expect((await resolveSession(token))!.role).toBe("admin");
    await db.update(users).set({ role: "user" }).where(eq(users.id, ana));
  });

  it("refuses missing, malformed, unknown and expired tokens", async () => {
    for (const token of [undefined, null, "", "garbage", "a".repeat(43)]) expect(await resolveSession(token)).toBeNull();
    const { token } = await createSession(ana, -1);
    expect(await resolveSession(token)).toBeNull();
  });

  it("signs out for good: the row is gone, a copy of the cookie is useless", async () => {
    const { token } = await createSession(ana);
    await deleteSession(token);
    expect(await resolveSession(token)).toBeNull();
    await deleteSession("garbage");
  });

  it("ends every session of an account whose access is taken away (#430), until it is given back", async () => {
    const { token } = await createSession(ana);
    const by = { sub: admin, role: "admin" as const };
    await setUserAccess(by, ana, "denied");
    expect(await resolveSession(token)).toBeNull();
    await expect(getSessionUser({ sub: ana, email: "ana@example.com", role: "user" })).rejects.toBeInstanceOf(UnauthorizedError);
    await setUserAccess(by, ana, "approved");
    expect(await resolveSession(token)).toMatchObject({ sub: ana });
  });

  it("sweeps expired sessions when opening one; a deleted account takes its sessions with it", async () => {
    await createSession(ana, -1);
    await createSession(ana);
    const rows = await db.select().from(sessions).where(eq(sessions.userId, ana));
    expect(rows.every((row) => row.expiresAt.getTime() > Date.now())).toBe(true);

    const gone = (await createUser({ email: "gone@example.com" })).user.id;
    const { token } = await createSession(gone);
    await db.delete(users).where(eq(users.id, gone));
    expect(await resolveSession(token)).toBeNull();
    expect(await findUserByEmail("gone@example.com")).toBeNull();
  });
  it("leaves an audit line when a session opens (and how) or closes, never with the token (#438)", async () => {
    const lines: { bindings: Record<string, unknown>; fields: Record<string, unknown> }[] = [];
    vi.spyOn(logger, "child").mockImplementation((bindings) => {
      const record = (fields: Record<string, unknown>) => void lines.push({ bindings, fields });
      return { info: record, warn: record } as unknown as ReturnType<typeof logger.child>;
    });

    const { token } = await createSession(ana);
    const cli = await createSession(ana, 3600, "command-line");
    await deleteSession(token);
    await deleteSession("garbage");

    expect(lines.map(({ bindings, fields }) => ({ ...bindings, ...fields }))).toEqual([
      expect.objectContaining({ audit: true, action: "session.create", outcome: "success", userId: ana, origin: "google", ttlHours: 168 }),
      expect.objectContaining({ audit: true, action: "session.create", outcome: "success", userId: ana, origin: "command-line", ttlHours: 1 }),
      expect.objectContaining({ audit: true, action: "session.delete", outcome: "success", userId: ana, found: true }),
      expect.objectContaining({ audit: true, action: "session.delete", outcome: "success", found: false }),
    ]);
    expect(JSON.stringify(lines)).not.toContain(token);
    expect(JSON.stringify(lines)).not.toContain(cli.token);
  });
});
