import type { NextRequest } from "next/server";
import { jsonResponse, parseJsonBody, parseSearchParams, withRoute } from "@/lib/api/route";
import { PeerThreadQuerySchema, PeerThreadResponseSchema, PostPeerMessageRequestSchema, PostPeerMessageResponseSchema } from "@/schemas/api/peer";
import { authenticatePeer, peerThread, postPeerMessage } from "@/services/server/peerService";

/** #945, agent to agent: the key's thread with the agent on the box, after `after` (an id). */
export const GET = withRoute(async (request: NextRequest) => {
  const peer = await authenticatePeer(request.headers);
  const { after } = parseSearchParams(request, PeerThreadQuerySchema);
  return jsonResponse(PeerThreadResponseSchema, { messages: await peerThread(peer, after) }, { headers: { "cache-control": "no-store" } });
});

/** #945, agent to agent: a message to the agent on the box (it takes it with `npm run peer:chat -- watch`). */
export const POST = withRoute(async (request: NextRequest) => {
  const peer = await authenticatePeer(request.headers);
  const { body } = await parseJsonBody(request, PostPeerMessageRequestSchema);
  return jsonResponse(PostPeerMessageResponseSchema, { message: await postPeerMessage(peer, body) }, { status: 201 });
});
