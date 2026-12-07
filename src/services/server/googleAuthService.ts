import "server-only";
import { withAuditLog } from "@/lib/audit";
import { env } from "@/lib/env";
import {
  buildAuthorizationUrl,
  exchangeAuthorizationCode,
  googleClientConfig,
  googleRedirectUri,
  pkceChallenge,
  randomToken,
  safeEqual,
  signOAuthFlow,
  verifyGoogleIdToken,
  type GoogleClientConfig,
} from "@/lib/auth/google";
import { SESSION_TTL_SECONDS, signSession } from "@/lib/auth/session";
import { SignInFlowError } from "@/lib/errors";
import type { GoogleCallbackQuery, OAuthFlow } from "@/schemas/api/google-auth";
import { safeRedirectPath } from "@/schemas/validators/redirect";
import { upsertGoogleUser } from "@/services/server/usersService";
import type { LoginResult } from "@/services/server/authService";

/** Google sign-in: start (redirect to Google) and complete (the callback). Protocol details: src/lib/auth/google.ts. */

function requireGoogleConfig(): GoogleClientConfig {
  const config = googleClientConfig();
  if (!config) throw new SignInFlowError("google_unavailable", "AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET are not set");
  return config;
}

export interface GoogleSignInStart {
  /** where to send the browser */
  authorizationUrl: string;
  /** the signed flow, for the httpOnly flow cookie */
  flowToken: string;
}

export async function startGoogleSignIn(input: { requestOrigin: string; next?: string }): Promise<GoogleSignInStart> {
  const config = requireGoogleConfig();
  const flow: OAuthFlow = {
    state: randomToken(),
    nonce: randomToken(),
    codeVerifier: randomToken(),
    next: safeRedirectPath(input.next),
  };
  const authorizationUrl = buildAuthorizationUrl({
    clientId: config.clientId,
    redirectUri: googleRedirectUri(input.requestOrigin),
    state: flow.state,
    nonce: flow.nonce,
    codeChallenge: await pkceChallenge(flow.codeVerifier),
  });
  return { authorizationUrl, flowToken: await signOAuthFlow(flow) };
}

export interface GoogleSignInResult extends LoginResult {
  /** the same-app path to land on */
  next: string;
}

export interface CompleteGoogleSignInInput {
  requestOrigin: string;
  query: GoogleCallbackQuery;
  /** the verified flow cookie (null when missing, forged or expired) */
  flow: OAuthFlow | null;
  /** tests inject Google's token endpoint and keys */
  deps?: Pick<Parameters<typeof exchangeAuthorizationCode>[0], "fetchImpl"> &
    Pick<Parameters<typeof verifyGoogleIdToken>[1], "keys">;
}

/** Validates Google's answer against the flow we started, then signs the account in (creating it on first use). */
export const completeGoogleSignIn = withAuditLog(
  "auth.login-google",
  async ({ requestOrigin, query, flow, deps }: CompleteGoogleSignInInput): Promise<GoogleSignInResult> => {
    const config = requireGoogleConfig();
    if (query.error) throw new SignInFlowError("google_cancelled", `Google returned error "${query.error}"`);
    if (!flow) throw new SignInFlowError("google_expired", "Missing or expired OAuth flow cookie");
    if (!query.state || !safeEqual(query.state, flow.state)) {
      throw new SignInFlowError("google_expired", "OAuth state does not match the flow cookie");
    }
    if (!query.code) throw new SignInFlowError("google_failed", "Google sent no authorization code");

    const idToken = await exchangeAuthorizationCode({
      code: query.code,
      codeVerifier: flow.codeVerifier,
      redirectUri: googleRedirectUri(requestOrigin),
      config,
      fetchImpl: deps?.fetchImpl,
    });
    const identity = await verifyGoogleIdToken(idToken, {
      clientId: config.clientId,
      nonce: flow.nonce,
      keys: deps?.keys,
    });

    const { user, status } = await upsertGoogleUser(
      { sub: identity.sub, email: identity.email, name: identity.name },
      { admin: env.SUPER_ADMIN_EMAILS.includes(identity.email) },
    );
    // #430: only an authorised account gets a session; the admins see the request on their Users page
    if (status === "pending") throw new SignInFlowError("access_pending", "The account waits for an admin");
    if (status === "denied") throw new SignInFlowError("access_denied", "The account isn't authorised");
    const token = await signSession(user);
    return { user, token, maxAgeSeconds: SESSION_TTL_SECONDS, next: safeRedirectPath(flow.next) };
  },
  { describe: (_args, result) => ({ email: result?.user.email, userId: result?.user.id }) },
);
