import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { OtherNetworksResponseSchema } from "@/schemas/api/agents";
import { listOtherNetworks } from "@/services/server/agentsService";

/** #925: other players' networks the viewer's agents may play beyond those shown on /networks (none for most). */
export const GET = withRoute(async () => {
  const session = await requireSession();
  return jsonResponse(OtherNetworksResponseSchema, await listOtherNetworks(session));
});
