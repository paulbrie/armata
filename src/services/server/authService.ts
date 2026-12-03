import "server-only";
import { withAuditLog } from "@/lib/audit";
import { DUMMY_PASSWORD_HASH, verifyPassword } from "@/lib/auth/password";
import { SESSION_TTL_SECONDS, signSession } from "@/lib/auth/session";
import { UnauthorizedError } from "@/lib/errors";
import { LoginRequestSchema, type LoginRequest } from "@/schemas/api/auth";
import type { SessionClaims } from "@/schemas/common/auth";
import type { PublicUser } from "@/schemas/entities/user";
import { findUserByEmail, findUserById, toPublicUser } from "@/services/server/usersService";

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

    const user = toPublicUser(row);
    const token = await signSession(user);
    return { user, token, maxAgeSeconds: SESSION_TTL_SECONDS };
  },
  { describe: ([input], result) => ({ email: input.email, userId: result?.user.id }) },
);

/** The user behind a verified session; 401 when the account is gone. */
export async function getSessionUser(claims: SessionClaims): Promise<PublicUser> {
  const row = await findUserById(claims.sub);
  if (!row) throw new UnauthorizedError("Session user no longer exists");
  return toPublicUser(row);
}
