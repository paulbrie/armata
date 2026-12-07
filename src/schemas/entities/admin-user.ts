import { z } from "zod";
import { EmailSchema, IsoDateTimeSchema, UuidSchema } from "@/schemas/common/primitives";
import { RoleSchema, UserStatusSchema } from "@/schemas/common/roles";

/** An account as the admins' Users page sees it (#430): who it is, whether it may sign in, how it signs in. */
export const AdminUserSchema = z.object({
  id: UuidSchema,
  email: z.email(),
  /** the name Google gave, when the account signed in with Google */
  name: z.string().nullable(),
  role: RoleSchema,
  status: UserStatusSchema,
  /** listed in SUPER_ADMIN_EMAILS: always authorised, an admin, and nobody can take that away here */
  superAdmin: z.boolean(),
  googleLinked: z.boolean(),
  hasPassword: z.boolean(),
  /** the last time it tried to sign in while not authorised */
  accessRequestedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
});

export type AdminUser = z.output<typeof AdminUserSchema>;

/** What an admin can decide about an account: let it in, or keep it out. */
export const AccessDecisionSchema = z.enum(["approved", "denied"]);
export type AccessDecision = z.output<typeof AccessDecisionSchema>;

/** Authorise an email before its owner ever signs in (they then sign in with Google, or get a password). */
export const AuthorizeEmailInputSchema = z.object({ email: EmailSchema });
export type AuthorizeEmailInput = z.input<typeof AuthorizeEmailInputSchema>;
