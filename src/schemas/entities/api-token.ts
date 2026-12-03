import { z } from "zod";
import { IsoDateTimeSchema, UuidSchema } from "@/schemas/common/primitives";

/** A browser-extension token as its owner sees it: never the token itself after creation. */

/** `armata_ext_` + 43 base64url characters (32 random bytes). */
export const API_TOKEN_PREFIX = "armata_ext_";
export const ApiTokenSecretSchema = z
  .string({ error: "Paste your token" })
  .trim()
  .regex(/^armata_ext_[A-Za-z0-9_-]{43}$/, { error: "That isn't an Armata extension token" });

export const ApiTokenNameSchema = z
  .string({ error: "Name is required" })
  .trim()
  .min(1, { error: "Name is required" })
  .max(40, { error: "Name is too long (40 characters max)" });

export const PublicApiTokenSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  /** its last four characters */
  hint: z.string(),
  createdAt: IsoDateTimeSchema,
  lastUsedAt: IsoDateTimeSchema.nullable(),
});
export type PublicApiToken = z.output<typeof PublicApiTokenSchema>;

export const CreateApiTokenInputSchema = z.object({ name: ApiTokenNameSchema });
export type CreateApiTokenInput = z.input<typeof CreateApiTokenInputSchema>;
