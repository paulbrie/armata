import { opsRoute } from "@/lib/api/ops";
import { OpsDuelsSchema } from "@/schemas/api/ops";
import { opsDuels } from "@/services/server/agentDuelsService";
export const GET = opsRoute("/api/ops/duels", OpsDuelsSchema, opsDuels);
