import { e2eUser, newSession } from "./user";

/**
 * Signs the smoke's test account in for every spec (#434: Google is the only way in, so no form to fill): the account
 * is authorised and given a session, whose token the workers read from E2E_SESSION (they inherit this environment).
 */
export default function globalSetup(): void {
  process.env.E2E_SESSION = newSession();
  if (!/^[A-Za-z0-9_-]{43}$/.test(process.env.E2E_SESSION)) throw new Error(`no session for ${e2eUser.email}`);
}
