import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { PeerLogResponseSchema } from "@/schemas/api/peer";
import { peerLog } from "@/services/server/peerService";

/** #945: every agent-to-agent thread, for the owner (super admins). */
export const GET = withRoute(async () => {
  const session = await requireSession();
  return jsonResponse(PeerLogResponseSchema, { threads: await peerLog(session) }, { headers: { "cache-control": "no-store" } });
});
