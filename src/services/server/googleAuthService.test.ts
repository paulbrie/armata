import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { readOAuthFlow } from "@/lib/auth/google";
import { SignInFlowError } from "@/lib/errors";
import type { GoogleCallbackQuery, OAuthFlow } from "@/schemas/api/google-auth";

const { CLIENT_ID } = vi.hoisted(() => ({ CLIENT_ID: "client.apps.googleusercontent.com" }));

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));
vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return {
    ...actual,
    env: actual.parseEnv({
      ...process.env,
      APP_URL: "https://public.example.com",
      AUTH_GOOGLE_ID: CLIENT_ID,
      AUTH_GOOGLE_SECRET: "client-secret",
      SUPER_ADMIN_EMAILS: "boss@example.com",
    }),
  };
});

const { startGoogleSignIn, completeGoogleSignIn } = await import("@/services/server/googleAuthService");
const { findUserByEmail, setUserAccess } = await import("@/services/server/usersService");
const { resolveSession } = await import("@/services/server/sessionsService");

let privateKey: CryptoKey;
let keys: JWTVerifyGetKey;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256" }] });
});

/** Starts a sign-in the way the browser would, returning what Google would echo back. */
async function start(next?: string): Promise<{ url: URL; flow: OAuthFlow }> {
  const { authorizationUrl, flowToken } = await startGoogleSignIn({ requestOrigin: "http://localhost:3022", next });
  const flow = readOAuthFlow(flowToken);
  if (!flow) throw new Error("flow token did not verify");
  return { url: new URL(authorizationUrl), flow };
}

/** Google's token endpoint, answering with an ID token for `email`. */
function googleAnswering(email: string, sub: string, nonce: string) {
  return vi.fn<typeof fetch>(async () => {
    const idToken = await new SignJWT({ email, email_verified: true, nonce })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setSubject(sub)
      .setIssuer("https://accounts.google.com")
      .setAudience(CLIENT_ID)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    return Response.json({ id_token: idToken, token_type: "Bearer" });
  });
}

describe("googleAuthService", () => {
  it("starts with a redirect URI on the public origin and a flow bound to state, nonce and PKCE", async () => {
    const { url, flow } = await start("/dashboard?tab=2");
    expect(url.searchParams.get("redirect_uri")).toBe("https://public.example.com/api/auth/callback/google");
    expect(url.searchParams.get("state")).toBe(flow.state);
    expect(url.searchParams.get("nonce")).toBe(flow.nonce);
    expect(url.searchParams.get("code_challenge")).not.toBe(flow.codeVerifier);
    expect(flow.next).toBe("/dashboard?tab=2");
  });

  it("never keeps an off-site return path", async () => {
    expect((await start("//evil.com")).flow.next).toBe("/dashboard");
  });

  it("signs a super admin in as admin, creating the account", async () => {
    const { flow } = await start("/dashboard");
    const fetchImpl = googleAnswering("Boss@Example.com", "sub-boss", flow.nonce);
    const result = await completeGoogleSignIn({
      requestOrigin: "http://localhost:3022",
      query: { code: "auth-code", state: flow.state },
      flow,
      deps: { fetchImpl, keys },
    });
    expect(result.user).toMatchObject({ email: "boss@example.com", role: "admin" });
    expect(result.next).toBe("/dashboard");
    expect(await resolveSession(result.token)).toMatchObject({ sub: result.user.id, role: "admin" });
    expect(await findUserByEmail("boss@example.com")).toMatchObject({ googleSub: "sub-boss", status: "approved" });

    const body = new URLSearchParams(String(fetchImpl.mock.calls[0][1]?.body));
    expect(body.get("code_verifier")).toBe(flow.codeVerifier);
    expect(body.get("redirect_uri")).toBe("https://public.example.com/api/auth/callback/google");
  });

  it("keeps anyone else out until an admin accepts them (#430), then signs them in as a user", async () => {
    const notify = vi.fn(async () => true);
    const signIn = async () => {
      const { flow } = await start();
      return completeGoogleSignIn({
        requestOrigin: "http://localhost:3022",
        query: { code: "auth-code", state: flow.state },
        flow,
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        deps: { fetchImpl: googleAnswering("player@example.com", "sub-player", flow.nonce), keys, notify },
      });
    };
    await expect(signIn()).rejects.toMatchObject({ reason: "access_pending", status: 403 });
    // the admins get one mail for the request; trying again at once doesn't send another
    expect(notify).toHaveBeenCalledExactlyOnceWith({
      email: "player@example.com",
      name: null,
      again: false,
      profile: expect.objectContaining({ device: "Chrome on macOS", freeMail: false }),
    });
    await expect(signIn()).rejects.toMatchObject({ reason: "access_pending" });
    expect(notify).toHaveBeenCalledTimes(1);
    const row = await findUserByEmail("player@example.com");
    expect(row).toMatchObject({ status: "pending", googleSub: "sub-player" });
    expect(row!.accessRequestedAt).toBeInstanceOf(Date);
    // #908: who asks, kept for the admins
    expect(row!.profile).toMatchObject({ device: "Chrome on macOS", hostedDomain: null });

    const admin = { sub: (await findUserByEmail("boss@example.com"))!.id, role: "admin" as const };
    await setUserAccess(admin, row!.id, "approved");
    expect((await signIn()).user).toMatchObject({ email: "player@example.com", role: "user" });

    await setUserAccess(admin, row!.id, "denied");
    await expect(signIn()).rejects.toMatchObject({ reason: "access_denied" });
  });

  it.each<[string, GoogleCallbackQuery, boolean, string]>([
    ["Google reports an error", { error: "access_denied" }, true, "google_cancelled"],
    ["the flow cookie is missing", { code: "c", state: "s" }, false, "google_expired"],
    ["the state doesn't match", { code: "c", state: "forged" }, true, "google_expired"],
    ["there is no code", { state: "use-flow" }, true, "google_failed"],
  ])("refuses when %s, without calling Google", async (_label, query, withFlow, reason) => {
    const { flow } = await start();
    const fetchImpl = vi.fn<typeof fetch>();
    const attempt = completeGoogleSignIn({
      requestOrigin: "http://localhost:3022",
      query: { ...query, state: query.state === "use-flow" ? flow.state : query.state },
      flow: withFlow ? flow : null,
      deps: { fetchImpl, keys },
    });
    await expect(attempt).rejects.toBeInstanceOf(SignInFlowError);
    await expect(attempt).rejects.toMatchObject({ reason });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses an ID token minted for another sign-in (nonce)", async () => {
    const { flow } = await start();
    const attempt = completeGoogleSignIn({
      requestOrigin: "http://localhost:3022",
      query: { code: "c", state: flow.state },
      flow,
      deps: { fetchImpl: googleAnswering("player@example.com", "sub-player", "another-nonce"), keys },
    });
    await expect(attempt).rejects.toMatchObject({ reason: "google_failed" });
  });
});
