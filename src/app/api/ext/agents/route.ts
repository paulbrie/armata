import { jsonResponse, withRoute } from "@/lib/api/route";
import { AgentsResponseSchema } from "@/schemas/api/agents";
import { requireApiToken } from "@/services/server/apiTokensService";
import { listAgents } from "@/services/server/agentsService";

export const GET = withRoute(async (request) => {
  const viewer = await requireApiToken(request);
  const agents = await listAgents(viewer);
  return jsonResponse(AgentsResponseSchema, { agents }, { headers: { "cache-control": "no-store" } });
});
