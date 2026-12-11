import "server-only";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { env } from "@/lib/env";
import { publicEnv } from "@/lib/public-env";
import { SignInFlowError } from "@/lib/errors";
import {
  GoogleIdTokenClaimsSchema,
  GoogleTokenResponseSchema,
  OAuthFlowSchema,
  type OAuthFlow,
} from "@/schemas/api/google-auth";
import { EmailSchema } from "@/schemas/common/primitives";

/**
 * Google sign-in, OpenID Connect authorization-code flow with PKCE, state and nonce, on `jose` alone:
 *   1. authorization URL + an httpOnly "flow" cookie holding state, nonce and the PKCE verifier (random values a
 *      forger can't know: nothing to sign, #434);
 *   2. the callback checks state against that cookie, exchanges the code (with the verifier) for an
 *      ID token, verifies it against Google's JWKS (signature, iss, aud = our client id, exp, nonce).
 * The flow's orchestration lives in src/services/server/googleAuthService.ts.
 */

export const GOOGLE_AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
export const GOOGLE_JWKS_URI = "https://www.googleapis.com/oauth2/v3/certs";
export const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
export const GOOGLE_CALLBACK_PATH = "/api/auth/callback/google";

/** How long a started sign-in stays valid (the user picks an account / consents meanwhile). */
export const OAUTH_FLOW_TTL_SECONDS = 10 * 60;
// cached by jose: fetched on first use, refreshed when Google rotates its keys
const googleKeys = createRemoteJWKSet(new URL(GOOGLE_JWKS_URI));

export interface GoogleClientConfig {
  clientId: string;
  clientSecret: string;
}

export function googleClientConfig(): GoogleClientConfig | null {
  if (!env.AUTH_GOOGLE_ID || !env.AUTH_GOOGLE_SECRET) return null;
  return { clientId: env.AUTH_GOOGLE_ID, clientSecret: env.AUTH_GOOGLE_SECRET };
}

/**
 * The redirect URI registered with Google. APP_URL when set (behind nginx the request's own origin is the
 * internal one), else the request's origin (local development).
 */
export function googleRedirectUri(requestOrigin: string): string {
  return `${env.APP_URL ?? requestOrigin}${publicEnv.basePath}${GOOGLE_CALLBACK_PATH}`;
}

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

/** 32 random bytes, base64url (43 characters): state, nonce and the PKCE verifier. */
export function randomToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

/** PKCE S256: base64url(sha256(verifier)). */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

export interface AuthorizationRequest {
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
}

export function buildAuthorizationUrl(request: AuthorizationRequest): string {
  const url = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
  url.search = new URLSearchParams({
    client_id: request.clientId,
    redirect_uri: request.redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state: request.state,
    nonce: request.nonce,
    code_challenge: request.codeChallenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return url.toString();
}

/**
 * The flow cookie's value (#434: not signed, there is no secret). It holds only what we drew at random (state, nonce,
 * PKCE verifier), so a forged cookie can't match Google's answer; the return path is made safe again when used, and
 * the start time bounds it (the cookie's own max-age aside).
 */
export function encodeOAuthFlow(flow: OAuthFlow): string {
  return Buffer.from(JSON.stringify(flow)).toString("base64url");
}

/** The flow we started, or null when the cookie is missing, malformed or older than OAUTH_FLOW_TTL_SECONDS. */
export function readOAuthFlow(value: string | undefined, now = Date.now()): OAuthFlow | null {
  if (!value || value.length > 4096) return null;
  try {
    const flow = OAuthFlowSchema.safeParse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
    if (!flow.success) return null;
    const age = now - flow.data.startedAt;
    return age >= 0 && age <= OAUTH_FLOW_TTL_SECONDS * 1000 ? flow.data : null;
  } catch {
    return null;
  }
}

/** Constant-time string comparison (state values). */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export interface GoogleIdentity {
  /** Google's stable account id */
  sub: string;
  /** lower-cased, verified by Google */
  email: string;
  name?: string;
  /** #908: the profile claims Google gave (absent ones are null) */
  claims?: GoogleProfileClaims;
}

export interface GoogleProfileClaims {
  givenName: string | null;
  familyName: string | null;
  picture: string | null;
  locale: string | null;
  hostedDomain: string | null;
}

/** Verifies an ID token and returns the identity; only verified emails are accepted. */
export async function verifyGoogleIdToken(
  idToken: string,
  options: { clientId: string; nonce: string; keys?: JWTVerifyGetKey },
): Promise<GoogleIdentity> {
  let payload: unknown;
  try {
    ({ payload } = await jwtVerify(idToken, options.keys ?? googleKeys, {
      algorithms: ["RS256"],
      issuer: GOOGLE_ISSUERS,
      audience: options.clientId,
    }));
  } catch {
    throw new SignInFlowError("google_failed", "Google ID token failed verification");
  }
  const claims = GoogleIdTokenClaimsSchema.safeParse(payload);
  if (!claims.success) throw new SignInFlowError("google_failed", "Google ID token lacks required claims");
  if (!safeEqual(claims.data.nonce, options.nonce))
    throw new SignInFlowError("google_failed", "Google ID token nonce mismatch");
  if (!claims.data.email_verified) throw new SignInFlowError("google_unverified", "Google email is not verified");
  const email = EmailSchema.safeParse(claims.data.email);
  if (!email.success) throw new SignInFlowError("google_failed", "Google ID token has an unusable email");
  const { given_name, family_name, picture, locale, hd } = claims.data;
  return {
    sub: claims.data.sub,
    email: email.data,
    name: claims.data.name,
    claims: { givenName: given_name ?? null, familyName: family_name ?? null, picture: picture ?? null, locale: locale ?? null, hostedDomain: hd ?? null },
  };
}

/** Exchanges the authorization code (with the PKCE verifier) for Google's ID token. */
export async function exchangeAuthorizationCode(options: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  config: GoogleClientConfig;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(GOOGLE_TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: options.code,
        code_verifier: options.codeVerifier,
        redirect_uri: options.redirectUri,
        client_id: options.config.clientId,
        client_secret: options.config.clientSecret,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new SignInFlowError("google_failed", "Google token endpoint unreachable");
  }
  if (!response.ok) {
    throw new SignInFlowError("google_failed", `Google token endpoint answered ${response.status}`);
  }
  const body = GoogleTokenResponseSchema.safeParse(await response.json().catch(() => null));
  if (!body.success) throw new SignInFlowError("google_failed", "Google token response has no id_token");
  return body.data.id_token;
}
