import { z } from "zod";
import { RoleSchema } from "@/schemas/common/roles";
import { UuidSchema } from "@/schemas/common/primitives";

/** The verified JWT payload (src/lib/auth/session.ts). */
export const SessionClaimsSchema = z.object({
  sub: UuidSchema,
  email: z.string(),
  role: RoleSchema,
  iat: z.number().int(),
  exp: z.number().int(),
});

export type SessionClaims = z.output<typeof SessionClaimsSchema>;
