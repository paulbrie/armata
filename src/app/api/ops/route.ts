import { opsRoute } from "@/lib/api/ops";
import { OpsIndexSchema } from "@/schemas/api/ops";

export const GET = opsRoute("/api/ops", OpsIndexSchema, async () => ({
  endpoints: ["/api/ops/status", "/api/ops/agents", "/api/ops/duels", "/api/ops/logs"],
}));
