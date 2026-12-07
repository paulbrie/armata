import "server-only";
import { cookies } from "next/headers";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { UnauthorizedError } from "@/lib/errors";
import type { SessionClaims } from "@/schemas/common/auth";
import { resolveSession } from "@/services/server/sessionsService";

/**
 * The session of the current request, looked up from its cookie (src/proxy.ts already did; handlers don't trust
 * anything the proxy could have been bypassed for). Throws 401 when there is none, when it expired or was signed out,
 * and when the account is gone or no longer authorised (#430); the role is the account's current one.
 */
export async function requireSession(): Promise<SessionClaims> {
  const claims = await resolveSession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!claims) throw new UnauthorizedError();
  return claims;
}
