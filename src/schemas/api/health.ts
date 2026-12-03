import { z } from "zod";

/** GET /api/health: 200 when the database answers, 503 otherwise. */
export const HealthResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  checks: z.object({
    database: z.object({
      ok: z.boolean(),
      latencyMs: z.number().nonnegative(),
    }),
  }),
  time: z.iso.datetime(),
});

export type HealthResponse = z.output<typeof HealthResponseSchema>;
