import { z } from "zod";
import { IsoDateTimeSchema } from "@/schemas/common/primitives";

/**
 * #945: an opinion on the training experiments (the status page's form, `POST /api/status/opinions`), and what came of
 * it: new (not read yet), read, trying (being tried on the training servers), adopted, declined (the reply says why).
 */
export const OPINION_STATUSES = ["new", "read", "trying", "adopted", "declined"] as const;
export const OpinionStatusSchema = z.enum(OPINION_STATUSES);
export type OpinionStatus = z.infer<typeof OpinionStatusSchema>;

export const OpinionSchema = z.object({
  id: z.number().int().positive(),
  author: z.string(),
  about: z.string().nullable(),
  body: z.string(),
  status: OpinionStatusSchema,
  reply: z.string().nullable(),
  createdAt: IsoDateTimeSchema,
  answeredAt: IsoDateTimeSchema.nullable(),
});
export type Opinion = z.infer<typeof OpinionSchema>;

/** One line of text, no control characters, trimmed. */
const line = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !/[\u0000-\u001f\u007f]/.test(s), "one line, no control characters");

export const SubmitOpinionInputSchema = z.object({
  author: line(1, 80),
  about: line(1, 80).optional(),
  opinion: z
    .string()
    .trim()
    .min(10)
    .max(4000)
    .refine((s) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s), "no control characters"),
});
export type SubmitOpinionInput = z.infer<typeof SubmitOpinionInputSchema>;

export const AnswerOpinionInputSchema = z.object({
  status: OpinionStatusSchema,
  reply: z.string().trim().min(1).max(2000).optional(),
});
export type AnswerOpinionInput = z.infer<typeof AnswerOpinionInputSchema>;
