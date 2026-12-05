import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { ClaimBridgeRequestSchema, ClaimBridgeResponseSchema } from "@/schemas/api/lab-bridge";
import { claimBridge } from "@/services/server/labBridgeService";

/** An agent claims the code a /lab tab shows: its token to work in that tab (no session; rate-limited per address). */
export const POST = withRoute(async (request) => {
  const { code, agent } = await parseJsonBody(request, ClaimBridgeRequestSchema);
  const claimed = await claimBridge(code, agent);
  return jsonResponse(ClaimBridgeResponseSchema, claimed, { status: 201 });
});
