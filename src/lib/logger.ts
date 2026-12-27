import "server-only";
import pino, { type DestinationStream, type Logger, type LoggerOptions } from "pino";
import { createOpsSink } from "@/lib/ops/sink";
import { env } from "@/lib/env";

const SENSITIVE_KEYS = [
  "password",
  "passwordHash",
  "token",
  "accessToken",
  "refreshToken",
  "authorization",
  "cookie",
  "secret",
  "jwtSecret",
  "JWT_SECRET",
  "CRON_SECRET",
  "DATABASE_URL",
  "SMTP_URL",
];

/** The keys redacted at the top level and up to two levels deep, plus the usual header spots. */
export const REDACT_PATHS = [
  ...SENSITIVE_KEYS.flatMap((key) => [key, `*.${key}`, `*.*.${key}`]),
  'headers["set-cookie"]',
  'req.headers["set-cookie"]',
  'res.headers["set-cookie"]',
];

export function buildLogger(options: LoggerOptions = {}, destination?: DestinationStream): Logger {
  const config: LoggerOptions = {
    level: env.LOG_LEVEL,
    base: { app: "armata" },
    redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
    timestamp: pino.stdTimeFunctions.isoTime,
    // "info", "error"… rather than pino's 30, 50: log viewers (Railway's) read the level as a word
    formatters: { level: (label) => ({ level: label }) },
    ...options,
  };
  return destination ? pino(config, destination) : pino(config);
}

const globals = globalThis as unknown as { __armataLogger?: Logger; __opsSink?: ReturnType<typeof createOpsSink> };

function startSink() {
  const sink = createOpsSink(async (rows) => (await import("@/services/server/opsStoreService")).appendOpsLogs(rows));
  if (env.NODE_ENV !== "test") setInterval(() => void sink.flush(), 1000).unref();
  return sink;
}

export const opsSink = globals.__opsSink ??= startSink();
export const logger = globals.__armataLogger ??= buildLogger({}, pino.multistream([
  { level: "trace", stream: process.stdout },
  { level: "trace", stream: opsSink },
]));
