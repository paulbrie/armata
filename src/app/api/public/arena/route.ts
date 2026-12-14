import { connection } from "next/server";
import { jsonResponse, withRoute } from "@/lib/api/route";
import { PublicArenaResponseSchema } from "@/schemas/api/agents";
import { publicArena } from "@/services/server/agentDuelsService";

/** #945, anyone: the home page's arena, the latest duel series' score (no agents' ids, no credentials). */
export const GET = withRoute(async () => {
  // at request time only: `next build` has no database on Railway
  await connection();
  const series = await publicArena();
  return jsonResponse(PublicArenaResponseSchema, { series }, { headers: { "cache-control": "no-store" } });
});
