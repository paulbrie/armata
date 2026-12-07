import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ForbiddenError, UnauthorizedError } from "@/lib/errors";
import { verifySession } from "@/lib/auth/session";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { authorizedClaims, login, getSessionUser } = await import("@/services/server/authService");
const { createUser, findUserByEmail, setUserAccess } = await import("@/services/server/usersService");

describe("authService", () => {
  beforeAll(async () => {
    await createUser({ email: "admin@example.com", password: "admin password 1", role: "admin" });
  });

  it("logs in with the right password and issues a token for the user", async () => {
    const result = await login({ email: "Admin@Example.com", password: "admin password 1" });
    expect(result.user).toMatchObject({ email: "admin@example.com", role: "admin" });
    expect(result.maxAgeSeconds).toBe(168 * 3600);
    const claims = await verifySession(result.token);
    expect(claims).toMatchObject({ sub: result.user.id, role: "admin" });
    expect(await getSessionUser(claims!)).toEqual(result.user);
  });

  it("gives the same error for a wrong password and an unknown email", async () => {
    const wrong = login({ email: "admin@example.com", password: "nope" });
    await expect(wrong).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(wrong).rejects.toThrow("Invalid email or password");
    await expect(login({ email: "ghost@example.com", password: "nope" })).rejects.toThrow("Invalid email or password");
  });

  it("refuses a session whose user is gone", async () => {
    const claims = { sub: "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f", email: "x@example.com", role: "user" as const, iat: 0, exp: 0 };
    await expect(getSessionUser(claims)).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("ends a session, and refuses the password, once an admin takes the account's access away (#430)", async () => {
    const bob = await createUser({ email: "bob@example.com", password: "bob password 1" });
    const { token } = await login({ email: "bob@example.com", password: "bob password 1" });
    const claims = (await verifySession(token))!;
    await expect(authorizedClaims(claims)).resolves.toMatchObject({ sub: bob.id, role: "user" });

    const admin = { sub: (await findUserByEmail("admin@example.com"))!.id, role: "admin" as const };
    await setUserAccess(admin, bob.id, "denied");
    await expect(authorizedClaims(claims)).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(getSessionUser(claims)).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(login({ email: "bob@example.com", password: "bob password 1" })).rejects.toBeInstanceOf(ForbiddenError);
    // a wrong password still says only that
    await expect(login({ email: "bob@example.com", password: "wrong" })).rejects.toThrow("Invalid email or password");
  });

  it("gives a session the account's current role, not the one signed into the token", async () => {
    const { token } = await login({ email: "admin@example.com", password: "admin password 1" });
    const claims = (await verifySession(token))!;
    expect(await authorizedClaims({ ...claims, role: "user" })).toMatchObject({ role: "admin" });
  });
});
