import { beforeEach, describe, expect, it, vi } from "vitest";
import { $tokens, initialTokensState } from "@/store/subjects";
import { createToken, dismissTokenSecret, loadTokens, revokeToken } from "@/store/actions/tokens";
import { tokensApiClient } from "@/services/client/tokens-api-client";
import { ApiError } from "@/services/client/base-api-client";
import type { PublicApiToken } from "@/schemas/entities/api-token";

const token = (patch: Partial<PublicApiToken> = {}): PublicApiToken => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "Laptop",
  hint: "AbCd",
  createdAt: "2026-12-03T10:00:00.000Z",
  lastUsedAt: null,
  ...patch,
});
const SECRET = `armata_ext_${"a".repeat(39)}AbCd`;

describe("tokens actions", () => {
  beforeEach(() => {
    $tokens.next(initialTokensState());
    vi.restoreAllMocks();
  });

  it("loads the list", async () => {
    vi.spyOn(tokensApiClient, "list").mockResolvedValue({ tokens: [token()] });
    await loadTokens();
    expect($tokens.getValue()).toMatchObject({ status: "ready", list: [{ name: "Laptop" }] });
  });

  it("creates a token, shows its secret until dismissed", async () => {
    vi.spyOn(tokensApiClient, "create").mockResolvedValue({ token: token(), secret: SECRET });
    await expect(createToken({ name: "Laptop" })).resolves.toBe(true);
    expect($tokens.getValue()).toMatchObject({ creating: false, created: { id: token().id, secret: SECRET }, list: [{ name: "Laptop" }] });
    dismissTokenSecret();
    expect($tokens.getValue().created).toBeNull();
  });

  it("keeps a failed creation's message", async () => {
    vi.spyOn(tokensApiClient, "create").mockRejectedValue(new ApiError("You have 10 tokens already: revoke one first", 409, "conflict"));
    await expect(createToken({ name: "Laptop" })).resolves.toBe(false);
    expect($tokens.getValue()).toMatchObject({ creating: false, error: "You have 10 tokens already: revoke one first" });
  });

  it("revokes a token (and forgets its secret)", async () => {
    $tokens.getValue().list = [token()];
    $tokens.getValue().created = { id: token().id, secret: SECRET };
    const revoke = vi.spyOn(tokensApiClient, "revoke").mockResolvedValue({ ok: true });
    await revokeToken(token().id);
    expect(revoke).toHaveBeenCalledWith(token().id);
    expect($tokens.getValue()).toMatchObject({ list: [], created: null, busyIds: [] });
  });
});
