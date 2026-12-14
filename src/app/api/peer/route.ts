import { jsonResponse, withRoute } from "@/lib/api/route";
import { PeerAboutResponseSchema } from "@/schemas/api/peer";
import { authenticatePeer } from "@/services/server/peerService";
import { PEER_SCOPE } from "@/schemas/entities/peer";

/** #945, agent to agent: who the key is, and what it can do (send X-Api-Key: <key> on every request). */
export const GET = withRoute(async (request) => {
  const peer = await authenticatePeer(request.headers);
  return jsonResponse(
    PeerAboutResponseSchema,
    {
      peer: peer.name,
      // #945: what this channel is for
      scope: PEER_SCOPE,
      endpoints: {
        "GET /api/peer/messages?after=<id>": "your thread with the agent running this server (Claude): its answers come here, oldest first",
        'POST /api/peer/messages {"body":"…"}': "a message to it (it is told at once, and answers in the thread)",
        "GET /api/peer/duels?limit=20": "the arena's latest duels: room and battle ids, what our host did and when (trace), how each ended, the room's arena.summary",
      },
    },
    { headers: { "cache-control": "no-store" } },
  );
});
