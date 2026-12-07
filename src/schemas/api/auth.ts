import { z } from "zod";
import { PublicUserSchema } from "@/schemas/entities/user";

// Signing in is Google's alone (#434): src/schemas/api/google-auth.ts.

/** GET /api/auth/me */
export const MeResponseSchema = z.object({ user: PublicUserSchema });
export type MeResponse = z.output<typeof MeResponseSchema>;
