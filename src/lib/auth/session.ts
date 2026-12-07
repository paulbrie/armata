import "server-only";
import { env } from "@/lib/env";
import { publicEnv } from "@/lib/public-env";
import { OAUTH_FLOW_COOKIE, SESSION_COOKIE } from "@/lib/auth/constants";

/**
 * The session and sign-in cookies (#434: a session is a random token looked up in the database, sessionsService;
 * there is no JWT and no signing secret).
 */

export const SESSION_TTL_SECONDS = env.SESSION_TTL_HOURS * 60 * 60;

export const cookieSecure = env.COOKIE_SECURE ?? env.NODE_ENV === "production";
export const cookiePath = publicEnv.basePath || "/";

export interface CookieOptions {
  httpOnly: boolean;
  secure: boolean;
  sameSite: "lax" | "strict";
  path: string;
  maxAge: number;
}

export function sessionCookieOptions(maxAge = SESSION_TTL_SECONDS): CookieOptions {
  return { httpOnly: true, secure: cookieSecure, sameSite: "lax", path: cookiePath, maxAge };
}

/**
 * The OAuth flow cookie: httpOnly, SameSite=Lax (it must come back on Google's top-level redirect to the
 * callback), only sent to the auth API.
 */
export function oauthFlowCookieOptions(maxAge: number): CookieOptions {
  return { httpOnly: true, secure: cookieSecure, sameSite: "lax", path: `${publicEnv.basePath}/api/auth`, maxAge };
}

export { OAUTH_FLOW_COOKIE, SESSION_COOKIE };
