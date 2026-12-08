import { connection } from "next/server";
import { jsonResponse, withRoute } from "@/lib/api/route";
import { HomeLiteNetworkResponseSchema } from "@/schemas/api/lite";
import { getHomeLiteNetwork } from "@/services/server/liteNetworksService";

/** Anyone (#667): the save the home page's battle plays (its networks for West), or none (plain rules). */
export const GET = withRoute(async () => {
  // at request time only: `next build` would otherwise try it, and on Railway the build has no database
  await connection();
  const home = await getHomeLiteNetwork();
  return jsonResponse(HomeLiteNetworkResponseSchema, home, { headers: { "cache-control": "no-store" } });
});
