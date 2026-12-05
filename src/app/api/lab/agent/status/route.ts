import { jsonResponse, withRoute } from "@/lib/api/route";
import { bridgeHub } from "@/lib/lab-bridge/hub";
import { AgentStatusResponseSchema } from "@/schemas/api/lab-bridge";
import { bearerOf } from "@/services/server/apiTokensService";
import { requireBridgeAgent, toPublicLabBridge } from "@/services/server/labBridgeService";

/** The agent's pairing, and whether its tab is listening. */
export const GET = withRoute(async (request) => {
  const { bridge } = await requireBridgeAgent(bearerOf(request));
  const lastPageAt = bridgeHub.lastPageAt(bridge.id);
  return jsonResponse(
    AgentStatusResponseSchema,
    {
      bridge: toPublicLabBridge(bridge),
      connected: bridgeHub.listening(bridge.id),
      lastPageAt: lastPageAt === null ? null : new Date(lastPageAt).toISOString(),
    },
    { headers: { "cache-control": "no-store" } },
  );
});
