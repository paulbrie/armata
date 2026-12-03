import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { logger } from "@/lib/logger";
import type { HealthResponse } from "@/schemas/api/health";

export async function checkHealth(): Promise<HealthResponse> {
  const startedAt = performance.now();
  let ok = true;
  try {
    await db.execute(sql`select 1`);
  } catch (error) {
    ok = false;
    logger.error({ err: error }, "health: database check failed");
  }
  return {
    status: ok ? "ok" : "degraded",
    checks: { database: { ok, latencyMs: Math.round(performance.now() - startedAt) } },
    time: new Date().toISOString(),
  };
}
