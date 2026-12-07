import "server-only";
import { env } from "@/lib/env";

/**
 * Super admins (#441): the accounts listed in SUPER_ADMIN_EMAILS. Above the admins: the server's terminal and
 * viewing the app as another account are theirs alone. Decided on the email the request acts as, so a super admin
 * viewing as someone else (impersonation) is not one meanwhile.
 */
export function isSuperAdmin(email: string): boolean {
  return env.SUPER_ADMIN_EMAILS.includes(email.toLowerCase());
}
