import "server-only";
import type { Logger } from "pino";
import { ZodError } from "zod";
import { logger } from "@/lib/logger";
import { AppError } from "@/lib/errors";

export interface AuditOptions<Args extends unknown[], Result> {
  /**
   * What to record about the call. Arguments are never logged wholesale (they may hold passwords):
   * pick the fields worth keeping. `result` is undefined when the call failed.
   */
  describe?: (args: Args, result: Result | undefined) => Record<string, unknown>;
  logger?: Logger;
}

/**
 * Wraps a mutating service function so every call leaves an audit line on the "audit" logger:
 * `{ audit: true, action, outcome: "success" | "failure", durationMs, errorCode?, …describe() }`.
 * The wrapped function behaves exactly like the original (same result, same thrown error).
 */
export function withAuditLog<Args extends unknown[], Result>(
  action: string,
  fn: (...args: Args) => Promise<Result>,
  options: AuditOptions<Args, Result> = {},
): (...args: Args) => Promise<Result> {
  return async (...args: Args): Promise<Result> => {
    const log = (options.logger ?? logger).child({ audit: true, action });
    const startedAt = performance.now();
    const details = (result: Result | undefined): Record<string, unknown> => {
      try {
        return options.describe?.(args, result) ?? {};
      } catch {
        return { describeFailed: true };
      }
    };
    try {
      const result = await fn(...args);
      log.info({ outcome: "success", durationMs: Math.round(performance.now() - startedAt), ...details(result) }, action);
      return result;
    } catch (error) {
      const errorCode =
        error instanceof AppError ? error.code : error instanceof ZodError ? "validation_error" : "internal_error";
      log.warn(
        { outcome: "failure", errorCode, durationMs: Math.round(performance.now() - startedAt), ...details(undefined) },
        action,
      );
      throw error;
    }
  };
}
