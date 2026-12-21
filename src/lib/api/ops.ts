import { denialCounter } from "@/lib/ops/denials";
import { unstable_rethrow } from "next/navigation";
import { AppError, UnavailableError } from "@/lib/errors";
import { z } from "zod";
import { jsonResponse, parseSearchParams, withRoute } from "./route";
import { logger } from "@/lib/logger";
import { redactOps } from "@/lib/ops/redact";
import { OpsQuerySchema, type OpsQuery } from "@/schemas/api/ops";
import { authenticateOps } from "@/services/server/opsKeysService";

const firstDenial = denialCounter((count) => logger.warn({ count }, "additional ops authentication denials"));

export function opsRoute(route: string, schema: z.ZodType, read: (query: OpsQuery) => Promise<unknown>) {
  return withRoute(async (request) => {
    let who = "unknown";
    let success = false;
    let authenticated = false;
    try {
      await authenticateOps(request.headers, (name) => { who = name; });
      authenticated = true;
      const result = await read(parseSearchParams(request, OpsQuerySchema));
      const response = jsonResponse(schema, redactOps(result), { headers: { "cache-control": "no-store" } });
      success = true;
      return response;
    } catch (error) {
      unstable_rethrow(error);
      if (error instanceof AppError) throw error;
      // Drizzle errors may include the search text or other SQL parameters.
      logger.error({
        route, name: error instanceof Error ? error.name : "Unknown",
        paths: error instanceof z.ZodError ? error.issues.map((issue) => issue.path) : undefined,
      }, "ops read failed");
      throw new UnavailableError("Diagnostics unavailable");
    } finally {
      if (authenticated || firstDenial()) logger[success ? "info" : "warn"]({ audit: true, action: "ops.read", who, route, success }, "ops.read");
    }
  });
}
