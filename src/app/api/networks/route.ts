import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NetworksResponseSchema } from "@/schemas/api/tnn";
import { listNetworks } from "@/services/server/tnnService";

export const GET = withRoute(async () => {
  const session = await requireSession();
  const networks = await listNetworks(session);
  return jsonResponse(NetworksResponseSchema, { networks }, { headers: { "cache-control": "no-store" } });
});
