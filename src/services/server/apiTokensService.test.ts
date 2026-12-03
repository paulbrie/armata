import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ConflictError, NotFoundError, UnauthorizedError } from "@/lib/errors";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { apiTokens, users } = await import("@/lib/db/schema");
const tokens = await import("@/services/server/apiTokensService");

const withBearer = (value: string | null) => new Request("https://app.test/api/ext/me", { headers: value ? { authorization: value } : {} });

describe("apiTokensService: extension tokens", () => {
  let ana: { sub: string; role: "user" };
  let bob: { sub: string; role: "user" };

  beforeAll(async () => {
    const rows = await db.insert(users).values([{ email: "ana@example.com" }, { email: "bob@example.com" }]).returning({ id: users.id });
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
