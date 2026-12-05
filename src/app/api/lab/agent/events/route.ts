import { jsonResponse, parseSearchParams, withRoute } from "@/lib/api/route";
import { bridgeHub } from "@/lib/lab-bridge/hub";
import { AgentEventsQuerySchema, AgentEventsResponseSchema } from "@/schemas/api/lab-bridge";
import { bearerOf } from "@/services/server/apiTokensService";
import { requireBridgeAgent } from "@/services/server/labBridgeService";

/** What the tab said since `after` (a test's result, a training started or ended, the person's lines). */
export const GET = withRoute(async (request) => {
  const { bridge } = await requireBridgeAgent(bearerOf(request));
  const { after, wait } = parseSearchParams(request, AgentEventsQuerySchema);
  const events = await bridgeHub.events(bridge.id, after, wait * 1000, request.signal);
  return jsonResponse(AgentEventsResponseSchema, events, { headers: { "cache-control": "no-store" } });
});
