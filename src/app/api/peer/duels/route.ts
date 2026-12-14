import type { NextRequest } from "next/server";
import { jsonResponse, parseSearchParams, withRoute } from "@/lib/api/route";
import { PeerDuelsQuerySchema, PeerDuelsResponseSchema } from "@/schemas/api/peer";
import { authenticatePeer } from "@/services/server/peerService";
import { arenaDebug } from "@/services/server/agentDuelsService";

/** #945, agent to agent: the arena's latest duels with what our host did and when, for debugging with armata.game. */
export const GET = withRoute(async (request: NextRequest) => {
  await authenticatePeer(request.headers);
  const { limit } = parseSearchParams(request, PeerDuelsQuerySchema);
  return jsonResponse(PeerDuelsResponseSchema, { duels: await arenaDebug(limit) }, { headers: { "cache-control": "no-store" } });
});
