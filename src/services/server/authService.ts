import "server-only";
import { withAuditLog } from "@/lib/audit";
import { DUMMY_PASSWORD_HASH, verifyPassword } from "@/lib/auth/password";
import { SESSION_TTL_SECONDS, signSession } from "@/lib/auth/session";
import { ForbiddenError, UnauthorizedError } from "@/lib/errors";
import { SIGN_IN_ERRORS } from "@/schemas/api/google-auth";
import { LoginRequestSchema, type LoginRequest } from "@/schemas/api/auth";
import type { SessionClaims } from "@/schemas/common/auth";
import type { PublicUser } from "@/schemas/entities/user";
import { findAuthorizedUser, findUserByEmail, toPublicUser } from "@/services/server/usersService";

export interface LoginResult {
  user: PublicUser;
  token: string;
  maxAgeSeconds: number;
}

/** Checks the credentials and issues a session token. One message for unknown email and wrong password. */
export const login = withAuditLog(
  "auth.login",
  async (input: LoginRequest): Promise<LoginResult> => {
    const { email, password } = LoginRequestSchema.parse(input);
    const row = await findUserByEmail(email);
    // compare even when the email is unknown, so response time doesn't tell which it was
    const passwordOk = await verifyPassword(password, row?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!row || !passwordOk) throw new UnauthorizedError("Invalid email or password");
    // #430: the right password isn't enough while an admin hasn't (or no longer) authorised the account
    if (row.status !== "approved") throw new ForbiddenError(SIGN_IN_ERRORS.access_denied);

    const user = toPublicUser(row);
    const token = await signSession(user);
    return { user, token, maxAgeSeconds: SESSION_TTL_SECONDS };
  },
  { describe: ([input], result) => ({ email: input.email, userId: result?.user.id }) },
);

/** The user behind a verified session; 401 when the account is gone or no longer authorised (#430). */
export async function getSessionUser(claims: SessionClaims): Promise<PublicUser> {
  const row = await findAuthorizedUser(claims.sub);
  if (!row) throw new UnauthorizedError("Session user no longer exists or isn't authorised");
  return toPublicUser(row);
}

/**
 * A verified session's claims, checked against the account as it is now (#430): 401 when it is gone or an admin took
 * its access away (a session is a 7-day JWT: this is what ends it early), and the role it has now, not the one signed
 * into the token.
 */
export async function authorizedClaims(claims: SessionClaims): Promise<SessionClaims> {
  const row = await findAuthorizedUser(claims.sub);
  if (!row) throw new UnauthorizedError("Your access to Armata was removed: sign in again");
  return { ...claims, email: row.email, role: row.role };
}
