import { z } from "zod";

/** Every error response: `{ error: { code, message, issues? } }` (src/lib/api/route.ts, src/proxy.ts). */
export const ApiIssueSchema = z.object({
  path: z.string(),
  message: z.string(),
});

export const ApiErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    issues: z.array(ApiIssueSchema).optional(),
  }),
});

export type ApiIssue = z.output<typeof ApiIssueSchema>;
export type ApiErrorBody = z.output<typeof ApiErrorBodySchema>;

export const OkResponseSchema = z.object({ ok: z.literal(true) });
export type OkResponse = z.output<typeof OkResponseSchema>;
