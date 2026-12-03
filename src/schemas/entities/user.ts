import { z } from "zod";
import { EmailSchema, IsoDateTimeSchema, NewPasswordSchema, UuidSchema } from "@/schemas/common/primitives";
import { RoleSchema } from "@/schemas/common/roles";

export { ROLES, RoleSchema, type Role } from "@/schemas/common/roles";

/** A user as the API exposes it (never the password hash). Dates are ISO strings on the wire. */
export const PublicUserSchema = z.object({
  id: UuidSchema,
  email: z.email(),
  role: RoleSchema,
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

export type PublicUser = z.output<typeof PublicUserSchema>;

export const CreateUserInputSchema = z.object({
  email: EmailSchema,
  password: NewPasswordSchema,
  role: RoleSchema.default("user"),
});

export type CreateUserInput = z.input<typeof CreateUserInputSchema>;
