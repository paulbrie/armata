import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ConflictError, NotFoundError, UnauthorizedError } from "@/lib/errors";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { apiTokens, users } = await import("@/lib/db/schema");
const { eq } = await import("drizzle-orm");
const tokens = await import("@/services/server/apiTokensService");

const withBearer = (value: string | null) => new Request("https://app.test/api/ext/me", { headers: value ? { authorization: value } : {} });

describe("apiTokensService: extension tokens", () => {
  let ana: { sub: string; role: "user" };
  let bob: { sub: string; role: "user" };

  beforeAll(async () => {
    const rows = await db.insert(users).values([{ email: "ana@example.com", status: "approved" }, { email: "bob@example.com", status: "approved" }]).returning({ id: users.id });
    ana = { sub: rows[0]!.id, role: "user" };
    bob = { sub: rows[1]!.id, role: "user" };
  });

  it("creates a token shown once, stores only its hash, and lets it stand for its user", async () => {
    const { token, secret } = await tokens.createApiToken(ana, { name: " Laptop " });
    expect(secret).toMatch(/^armata_ext_[A-Za-z0-9_-]{43}$/);
    expect(token).toMatchObject({ name: "Laptop", hint: secret.slice(-4), lastUsedAt: null });
    expect(JSON.stringify(await db.select().from(apiTokens))).not.toContain(secret);

    expect(await tokens.requireApiToken(withBearer(`Bearer ${secret}`))).toEqual({ sub: ana.sub, role: "user", email: "ana@example.com" });
    expect((await tokens.listApiTokens(ana))[0]!.lastUsedAt).not.toBeNull();
    expect(await tokens.listApiTokens(bob)).toEqual([]);
  });

  it("refuses a missing, malformed or unknown token", async () => {
    for (const header of [null, "Bearer", "Basic abc", "Bearer armata_ext_short", `Bearer armata_ext_${"a".repeat(43)}`]) {
      await expect(tokens.requireApiToken(withBearer(header))).rejects.toBeInstanceOf(UnauthorizedError);
    }
  });

  it("stops working while its user's access is taken away (#430), and works again when it is given back", async () => {
    const { secret } = await tokens.createApiToken(bob, { name: "Phone" });
    await db.update(users).set({ status: "denied" }).where(eq(users.id, bob.sub));
    await expect(tokens.requireApiToken(withBearer(`Bearer ${secret}`))).rejects.toBeInstanceOf(UnauthorizedError);
    await db.update(users).set({ status: "approved" }).where(eq(users.id, bob.sub));
    expect(await tokens.requireApiToken(withBearer(`Bearer ${secret}`))).toMatchObject({ sub: bob.sub });
  });

  it("revokes a token at once; only its owner can", async () => {
    const { token, secret } = await tokens.createApiToken(ana, { name: "Old" });
    await expect(tokens.revokeApiToken(bob, token.id)).rejects.toBeInstanceOf(NotFoundError);
    await tokens.revokeApiToken(ana, token.id);
    await expect(tokens.requireApiToken(withBearer(`Bearer ${secret}`))).rejects.toBeInstanceOf(UnauthorizedError);
    expect((await tokens.listApiTokens(ana)).map((item) => item.id)).not.toContain(token.id);
    await expect(tokens.revokeApiToken(ana, token.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it(`holds at most ${tokens.MAX_TOKENS} live tokens per user`, async () => {
    const live = (await tokens.listApiTokens(ana)).length;
    for (let i = live; i < tokens.MAX_TOKENS; i++) await tokens.createApiToken(ana, { name: `T${i}` });
    await expect(tokens.createApiToken(ana, { name: "One more" })).rejects.toBeInstanceOf(ConflictError);
  });
});
