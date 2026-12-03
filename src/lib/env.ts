import "server-only";
import { z } from "zod";

/**
 * The server environment, parsed once at boot (src/instrumentation.ts imports this module) and on
 * first use. The single place that reads process.env (plus src/lib/public-env.ts for the build-time
 * public subset): import `env` instead.
 */
export const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: "DATABASE_URL must be a postgres:// URL" }),
  JWT_SECRET: z.string().min(32, { error: "JWT_SECRET must be at least 32 characters" }),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().max(24 * 90).default(168),
  CRON_SECRET: z.string().min(32, { error: "CRON_SECRET must be at least 32 characters" }).optional(),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});

export type Env = z.output<typeof EnvSchema>;

/** Parses an env-like record; empty strings count as unset. Throws a readable error on failure. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const defined = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== undefined && value !== ""));
  const result = EnvSchema.safeParse(defined);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export const env: Env = parseEnv(process.env);
