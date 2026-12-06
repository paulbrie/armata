import { jsonResponse, withRoute } from "@/lib/api/route";
import { ExposedNetworksResponseSchema } from "@/schemas/api/tnn";
import { listExposedNetworks } from "@/services/server/tnnService";

/** Anyone (#416): the networks their owners expose on the /networks page. */
export const GET = withRoute(async () => {
  const networks = await listExposedNetworks();
  return jsonResponse(ExposedNetworksResponseSchema, { networks }, { headers: { "cache-control": "no-store" } });
});
