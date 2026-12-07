import { jsonResponse, parseSearchParams, withRoute } from "@/lib/api/route";
import { AgentsResponseSchema } from "@/schemas/api/agents";
import { ExtAgentsQuerySchema } from "@/schemas/api/extension";
import { requireApiToken } from "@/services/server/apiTokensService";
import { listAgents, listAgentsInGame } from "@/services/server/agentsService";

/** The viewer's agents: all of them, or (#463) only those in the game the extension's tab shows (?room=, ?battle=). */
export const GET = withRoute(async (request) => {
  const viewer = await requireApiToken(request);
  const place = parseSearchParams(request, ExtAgentsQuerySchema);
  const agents = place.room || place.battle ? await listAgentsInGame(viewer, place) : await listAgents(viewer);
  return jsonResponse(AgentsResponseSchema, { agents }, { headers: { "cache-control": "no-store" } });
});
