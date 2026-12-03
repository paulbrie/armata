import { z } from "zod";
import { EmailSchema, PasswordInputSchema } from "@/schemas/common/primitives";
import { PublicUserSchema } from "@/schemas/entities/user";

/** POST /api/auth/login: the route handler, the login form (zodResolver) and AuthApiClient share it. */
export const LoginRequestSchema = z.object({
  email: EmailSchema,
  password: PasswordInputSchema,
});

export type LoginRequest = z.input<typeof LoginRequestSchema>;

export const LoginResponseSchema = z.object({ user: PublicUserSchema });
export type LoginResponse = z.output<typeof LoginResponseSchema>;

/** GET /api/auth/me */
export const MeResponseSchema = z.object({ user: PublicUserSchema });
export type MeResponse = z.output<typeof MeResponseSchema>;
