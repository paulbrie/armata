import { connection } from "next/server";
import { jsonResponse, withRoute } from "@/lib/api/route";
import { ExposedLiteNetworksResponseSchema } from "@/schemas/api/lite";
import { listExposedLiteNetworks } from "@/services/server/liteNetworksService";

/** Anyone: the battlegroups their owners show on /networks (names and numbers, no networks, never their owner). */
export const GET = withRoute(async () => {
  // at request time only: `next build` would otherwise try it, and on Railway the build has no database
  await connection();
  const networks = await listExposedLiteNetworks();
  return jsonResponse(ExposedLiteNetworksResponseSchema, { networks }, { headers: { "cache-control": "no-store" } });
});
