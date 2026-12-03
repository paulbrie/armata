import { z } from "zod";
import { CreateApiTokenInputSchema, PublicApiTokenSchema } from "@/schemas/entities/api-token";

/** GET /api/tokens: the signed-in user's live extension tokens */
export const ApiTokensResponseSchema = z.object({ tokens: z.array(PublicApiTokenSchema) });
export type ApiTokensResponse = z.output<typeof ApiTokensResponseSchema>;

/** POST /api/tokens */
export const CreateApiTokenRequestSchema = CreateApiTokenInputSchema;
export type CreateApiTokenRequest = z.input<typeof CreateApiTokenRequestSchema>;

/** The new token, and its secret: shown this once, never again. */
export const CreateApiTokenResponseSchema = z.object({ token: PublicApiTokenSchema, secret: z.string() });
export type CreateApiTokenResponse = z.output<typeof CreateApiTokenResponseSchema>;
