import { z } from "zod";

/**
 * Google sign-in (src/app/api/auth/google, src/app/api/auth/callback/google): what we accept from the
 * browser and from Google. Client-safe: the login form reads the error codes too.
 */

/** GET /api/auth/google?next=/dashboard */
export const GoogleStartQuerySchema = z.object({
  next: z.string().max(2048).optional(),
});

/** GET /api/auth/callback/google: Google sends either code + state or error (+ state). */
export const GoogleCallbackQuerySchema = z.object({
  code: z.string().min(1).max(2048).optional(),
  state: z.string().min(1).max(512).optional(),
  error: z.string().max(256).optional(),
});

export type GoogleCallbackQuery = z.output<typeof GoogleCallbackQuerySchema>;

/** POST https://oauth2.googleapis.com/token (authorization_code grant), the fields we use. */
export const GoogleTokenResponseSchema = z.object({
  id_token: z.string().min(1),
  token_type: z.string().optional(),
  expires_in: z.number().optional(),
});

/** The verified ID token's claims we rely on (signature, iss, aud and exp are checked by jose). */
export const GoogleIdTokenClaimsSchema = z.object({
  sub: z.string().min(1).max(255),
  email: z.string(),
  email_verified: z.boolean(),
  nonce: z.string(),
  name: z.string().optional(),
  // #908: the "profile" scope's claims, kept on an access request for the admins
  given_name: z.string().optional(),
  family_name: z.string().optional(),
  picture: z.string().optional(),
  locale: z.string().optional(),
  /** the Google Workspace domain of a work or school account */
  hd: z.string().optional(),
});

/** The OAuth flow cookie's payload (#434: not signed; only random values and the return path). */
export const OAuthFlowSchema = z.object({
  state: z.string().min(1).max(256),
  nonce: z.string().min(1).max(256),
  codeVerifier: z.string().min(43).max(128),
  next: z.string().max(2048),
  /** when the sign-in started (ms since the epoch): a flow older than OAUTH_FLOW_TTL_SECONDS is refused */
  startedAt: z.number().int().nonnegative(),
});

export type OAuthFlow = z.output<typeof OAuthFlowSchema>;

/** `/login?error=…` after a failed Google sign-in, and what the login form says about it. */
export const SIGN_IN_ERRORS = {
  google_unavailable: "Google sign-in isn't configured on this server.",
  google_cancelled: "Google sign-in was cancelled.",
  google_expired: "The Google sign-in took too long or was started in another tab. Try again.",
  google_unverified: "Your Google account's email address isn't verified.",
  google_failed: "Google sign-in failed. Try again.",
  // #430: a new account waits for an admin; an admin may also have said no, or taken access away
  access_pending: "Your request to join was sent to the admin. You can sign in once they accept it.",
  access_denied: "This account isn't authorised to use Armata. Ask the admin if you think it should be.",
} as const;

export type SignInErrorCode = keyof typeof SIGN_IN_ERRORS;

export const SignInErrorCodeSchema = z.enum(Object.keys(SIGN_IN_ERRORS) as [SignInErrorCode, ...SignInErrorCode[]]);

/** The message for a `?error=` value, or null for anything we didn't send. */
export function signInErrorMessage(code: string | null | undefined): string | null {
  const parsed = SignInErrorCodeSchema.safeParse(code);
  return parsed.success ? SIGN_IN_ERRORS[parsed.data] : null;
}
