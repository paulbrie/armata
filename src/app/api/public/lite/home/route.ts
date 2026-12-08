import { connection } from "next/server";
import { jsonResponse, withRoute } from "@/lib/api/route";
import { HomeLiteNetworksResponseSchema } from "@/schemas/api/lite";
import { listHomeLiteNetworks } from "@/services/server/liteNetworksService";

/** Anyone (#667, #669): the saves the home page's battle picks its two sides from (no networks), or none (plain rules). */
export const GET = withRoute(async () => {
  // at request time only: `next build` would otherwise try it, and on Railway the build has no database
  await connection();
  const networks = await listHomeLiteNetworks();
  return jsonResponse(HomeLiteNetworksResponseSchema, { networks }, { headers: { "cache-control": "no-store" } });
});
