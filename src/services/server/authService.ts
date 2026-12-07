import "server-only";
import { UnauthorizedError } from "@/lib/errors";
import type { SessionClaims } from "@/schemas/common/auth";
import type { PublicUser } from "@/schemas/entities/user";
import { findAuthorizedUser, toPublicUser } from "@/services/server/usersService";

// Signing in is Google's alone (#434: googleAuthService); sessions live in the database (sessionsService).

/** The user behind a session; 401 when the account is gone or no longer authorised (#430). */
export async function getSessionUser(claims: SessionClaims): Promise<PublicUser> {
  const row = await findAuthorizedUser(claims.sub);
  if (!row) throw new UnauthorizedError("Session user no longer exists or isn't authorised");
  return toPublicUser(row);
}
