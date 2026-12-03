import { createHash } from "node:crypto";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  buildAuthorizationUrl,
  exchangeAuthorizationCode,
  GOOGLE_TOKEN_ENDPOINT,
  pkceChallenge,
  randomToken,
  safeEqual,
  signOAuthFlow,
  verifyGoogleIdToken,
  verifyOAuthFlow,
} from "@/lib/auth/google";
import { signSession, verifySession } from "@/lib/auth/session";
import { SignInFlowError } from "@/lib/errors";

const CLIENT_ID = "client.apps.googleusercontent.com";

let privateKey: CryptoKey;
let keys: JWTVerifyGetKey;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256" }] });
});

function idToken(claims: Record<string, unknown>, options: { issuer?: string; audience?: string } = {}) {
  return new SignJWT({ email: "Someone@Gmail.com", email_verified: true, nonce: "n1", ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setSubject("google-sub-1")
    .setIssuer(options.issuer ?? "https://accounts.google.com")
    .setAudience(options.audience ?? CLIENT_ID)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
}

describe("PKCE and random tokens", () => {
  it("makes 43-character base64url tokens, all different", () => {
    const a = randomToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomToken()).not.toBe(a);
  });

  it("derives the S256 challenge", async () => {
    const verifier = randomToken();
    expect(await pkceChallenge(verifier)).toBe(createHash("sha256").update(verifier).digest("base64url"));
  });

  it("compares strings in constant time", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("buildAuthorizationUrl", () => {
  it("asks Google for an OIDC code with PKCE, state and nonce", () => {
    const url = new URL(
      buildAuthorizationUrl({
        clientId: CLIENT_ID,
        redirectUri: "https://example.com/app/api/auth/callback/google",
        state: "s",
        nonce: "n",
        codeChallenge: "c",
      }),
    );
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: CLIENT_ID,
      redirect_uri: "https://example.com/app/api/auth/callback/google",
      response_type: "code",
      scope: "openid email profile",
      state: "s",
      nonce: "n",
      code_challenge: "c",
      code_challenge_method: "S256",
    });
  });
});

describe("the OAuth flow cookie", () => {
  const flow = { state: "state", nonce: "nonce", codeVerifier: randomToken(), next: "/dashboard" };

  it("round-trips", async () => {
    expect(await verifyOAuthFlow(await signOAuthFlow(flow))).toEqual(flow);
  });

  it("rejects missing, tampered and expired values", async () => {
    expect(await verifyOAuthFlow(undefined)).toBeNull();
    const token = await signOAuthFlow(flow);
    expect(await verifyOAuthFlow(`${token.slice(0, -2)}xx`)).toBeNull();
    vi.useFakeTimers({ now: Date.now() + 11 * 60 * 1000, toFake: ["Date"] });
    try {
      expect(await verifyOAuthFlow(token)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("can't be swapped with a session token (different audiences)", async () => {
    const session = await signSession({ id: "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f", email: "a@b.co", role: "admin" });
    expect(await verifyOAuthFlow(session)).toBeNull();
    expect(await verifySession(await signOAuthFlow(flow))).toBeNull();
  });
});

describe("verifyGoogleIdToken", () => {
  it("returns the identity, email lower-cased", async () => {
    expect(
      await verifyGoogleIdToken(await idToken({ name: "Some One" }), { clientId: CLIENT_ID, nonce: "n1", keys }),
    ).toEqual({
      sub: "google-sub-1",
      email: "someone@gmail.com",
      name: "Some One",
    });
  });

  it("accepts the bare issuer Google also uses", async () => {
    const token = await idToken({}, { issuer: "accounts.google.com" });
    await expect(verifyGoogleIdToken(token, { clientId: CLIENT_ID, nonce: "n1", keys })).resolves.toMatchObject({
      sub: "google-sub-1",
    });
  });

  it.each([
    ["another audience", () => idToken({}, { audience: "someone-else" }), "google_failed"],
    ["another issuer", () => idToken({}, { issuer: "https://evil.example" }), "google_failed"],
    ["a replayed nonce", () => idToken({ nonce: "old" }), "google_failed"],
    ["an unverified email", () => idToken({ email_verified: false }), "google_unverified"],
    ["no email", () => idToken({ email: undefined }), "google_failed"],
  ])("rejects %s", async (_label, make, reason) => {
    const attempt = verifyGoogleIdToken(await make(), { clientId: CLIENT_ID, nonce: "n1", keys });
    await expect(attempt).rejects.toBeInstanceOf(SignInFlowError);
    await expect(attempt).rejects.toMatchObject({ reason });
  });

  it("rejects a token signed by another key", async () => {
    const other = await generateKeyPair("RS256");
    const forged = await new SignJWT({ email: "a@b.co", email_verified: true, nonce: "n1" })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setSubject("x")
      .setIssuer("https://accounts.google.com")
      .setAudience(CLIENT_ID)
      .setExpirationTime("5m")
      .sign(other.privateKey);
    await expect(verifyGoogleIdToken(forged, { clientId: CLIENT_ID, nonce: "n1", keys })).rejects.toBeInstanceOf(
      SignInFlowError,
    );
  });
});

describe("exchangeAuthorizationCode", () => {
  const config = { clientId: CLIENT_ID, clientSecret: "shh" };

  it("posts the code with the PKCE verifier and returns the ID token", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({ id_token: "the.id.token", token_type: "Bearer" }),
    );
    const token = await exchangeAuthorizationCode({
      code: "code-1",
      codeVerifier: "verifier-1",
      redirectUri: "https://example.com/cb",
      config,
      fetchImpl,
    });
    expect(token).toBe("the.id.token");
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(GOOGLE_TOKEN_ENDPOINT);
    expect(init?.method).toBe("POST");
    expect(Object.fromEntries(new URLSearchParams(String(init?.body)))).toEqual({
      grant_type: "authorization_code",
      code: "code-1",
      code_verifier: "verifier-1",
      redirect_uri: "https://example.com/cb",
      client_id: CLIENT_ID,
      client_secret: "shh",
    });
  });

  it("turns an error answer, a bad body or a network failure into a SignInFlowError", async () => {
    const base = { code: "c", codeVerifier: "v", redirectUri: "https://example.com/cb", config };
    const answers: (typeof fetch)[] = [
      async () => Response.json({ error: "invalid_grant" }, { status: 400 }),
      async () => Response.json({ access_token: "no id token" }),
      async () => {
        throw new TypeError("fetch failed");
      },
    ];
    for (const fetchImpl of answers) {
      await expect(exchangeAuthorizationCode({ ...base, fetchImpl })).rejects.toMatchObject({
        reason: "google_failed",
      });
    }
  });
});
