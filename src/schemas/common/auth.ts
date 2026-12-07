import { z } from "zod";
import { RoleSchema } from "@/schemas/common/roles";
import { UuidSchema } from "@/schemas/common/primitives";

/** Who a request's session belongs to, as the account is now (sessionsService.resolveSession, #434). */
export const SessionClaimsSchema = z.object({
  sub: UuidSchema,
  email: z.string(),
  role: RoleSchema,
});

export type SessionClaims = z.output<typeof SessionClaimsSchema>;
