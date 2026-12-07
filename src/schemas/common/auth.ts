import { z } from "zod";
import { RoleSchema } from "@/schemas/common/roles";
import { UuidSchema } from "@/schemas/common/primitives";

/** Who a request's session belongs to, as the account is now (sessionsService.resolveSession, #434). */
export const SessionClaimsSchema = z.object({
  sub: UuidSchema,
  email: z.string(),
  role: RoleSchema,
  /**
   * #441: set while a super admin views the app as this account (impersonation): the super admin's own account. The
   * fields above are then the viewed account's, everything acts as it.
   */
  impersonator: z.object({ sub: UuidSchema, email: z.string() }).optional(),
});

export type SessionClaims = z.output<typeof SessionClaimsSchema>;
