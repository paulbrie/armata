import { connection } from "next/server";
import { jsonResponse, withRoute } from "@/lib/api/route";
import { HealthResponseSchema } from "@/schemas/api/health";
import { checkHealth } from "@/services/server/healthService";

export const GET = withRoute(async () => {
  await connection(); // request time, never prerendered at build
  const health = await checkHealth();
  return jsonResponse(HealthResponseSchema, health, {
    status: health.status === "ok" ? 200 : 503,
    headers: { "cache-control": "no-store" },
  });
});
