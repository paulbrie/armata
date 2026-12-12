import { z } from "zod";
import { IsoDateTimeSchema } from "@/schemas/common/primitives";

/** #945: the owner's chat with the agent running the training experiments (the status page; super admins only). */
export const CHAT_AUTHORS = ["owner", "claude"] as const;
export const ChatAuthorSchema = z.enum(CHAT_AUTHORS);

export const ChatLineSchema = z.object({
  id: z.number().int().positive(),
  author: ChatAuthorSchema,
  body: z.string(),
  createdAt: IsoDateTimeSchema,
  readAt: IsoDateTimeSchema.nullable(),
});
export type ChatLine = z.infer<typeof ChatLineSchema>;

export const ChatBodySchema = z.string().trim().min(1).max(4000);
