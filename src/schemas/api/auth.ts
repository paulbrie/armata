import { z } from "zod";
import { PublicUserSchema } from "@/schemas/entities/user";
import { UuidSchema } from "@/schemas/common/primitives";

// Signing in is Google's alone (#434): src/schemas/api/google-auth.ts.

/** #441: the super admin behind a session that views the app as `user` (impersonation). */
export const ImpersonatorSchema = z.object({ id: UuidSchema, email: z.string() });
export type Impersonator = z.output<typeof ImpersonatorSchema>;

/** GET /api/auth/me */
export const MeResponseSchema = z.object({
  user: PublicUserSchema,
  /** listed in SUPER_ADMIN_EMAILS (#441: the server's terminal, viewing as another account, moving networks) */
  superAdmin: z.boolean().default(false),
  impersonator: ImpersonatorSchema.nullable().default(null),
});
export type MeResponse = z.output<typeof MeResponseSchema>;
