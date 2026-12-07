import { connection } from "next/server";
import { jsonResponse, withRoute } from "@/lib/api/route";
import { ExposedNetworksResponseSchema } from "@/schemas/api/tnn";
import { listExposedNetworks } from "@/services/server/tnnService";

/** Anyone (#416): the networks their owners expose on the /networks page. */
export const GET = withRoute(async () => {
  // at request time only: `next build` would otherwise try it, and on Railway the build has no database
  await connection();
  const networks = await listExposedNetworks();
  return jsonResponse(ExposedNetworksResponseSchema, { networks }, { headers: { "cache-control": "no-store" } });
});
