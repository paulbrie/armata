import "server-only";
import { cookies } from "next/headers";
import { SESSION_COOKIE, verifySession } from "@/lib/auth/session";
import { UnauthorizedError } from "@/lib/errors";
import type { SessionClaims } from "@/schemas/common/auth";

/**
 * The session of the current request, re-verified from the cookie (src/proxy.ts already checked it;
 * handlers don't trust anything the proxy could have been bypassed for). Throws 401 when missing.
 */
export async function requireSession(): Promise<SessionClaims> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const claims = await verifySession(token);
  if (!claims) throw new UnauthorizedError();
  return claims;
}
