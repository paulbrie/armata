import { opsRoute } from "@/lib/api/ops";
import { OpsAgentsSchema } from "@/schemas/api/ops";
import { opsAgents } from "@/services/server/opsService";
export const GET = opsRoute("/api/ops/agents", OpsAgentsSchema, opsAgents);
