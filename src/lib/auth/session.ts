import "server-only";
import { jwtVerify, SignJWT } from "jose";
import { env } from "@/lib/env";
import { publicEnv } from "@/lib/public-env";
import { JWT_AUDIENCE, JWT_ISSUER, OAUTH_FLOW_COOKIE, SESSION_COOKIE } from "@/lib/auth/constants";
import { SessionClaimsSchema, type SessionClaims } from "@/schemas/common/auth";
import type { Role } from "@/schemas/common/roles";

const secretKey = new TextEncoder().encode(env.JWT_SECRET);

export const SESSION_TTL_SECONDS = env.SESSION_TTL_HOURS * 60 * 60;

export interface SessionSubject {
  id: string;
  email: string;
  role: Role;
}

export function signSession(user: SessionSubject, ttlSeconds = SESSION_TTL_SECONDS): Promise<string> {
  return new SignJWT({ email: user.email, role: user.role })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(user.id)
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(secretKey);
}

/** The claims of a valid, unexpired token we issued; null for anything else. */
export async function verifySession(token: string | undefined): Promise<SessionClaims | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secretKey, {
      algorithms: ["HS256"],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    const claims = SessionClaimsSchema.safeParse(payload);
    return claims.success ? claims.data : null;
  } catch {
    return null;
  }
}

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
