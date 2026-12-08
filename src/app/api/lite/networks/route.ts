import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { LiteNetworkSummaryResponseSchema, LiteNetworksResponseSchema, SaveLiteNetworkRequestSchema } from "@/schemas/api/lite";
import { listLiteNetworks, saveLiteNetwork } from "@/services/server/liteNetworksService";

/** /lite's networks saved on the server: the viewer's, and a new one. */

export const GET = withRoute(async () => {
  const session = await requireSession();
  const networks = await listLiteNetworks(session);
  return jsonResponse(LiteNetworksResponseSchema, { networks }, { headers: { "cache-control": "no-store" } });
});

export const POST = withRoute(async (request) => {
  const session = await requireSession();
  const input = await parseJsonBody(request, SaveLiteNetworkRequestSchema);
  const network = await saveLiteNetwork(session, input);
  return jsonResponse(LiteNetworkSummaryResponseSchema, { network }, { status: 201 });
});
