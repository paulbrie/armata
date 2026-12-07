import type { NextRequest } from "next/server";
import { jsonResponse, parseSearchParams, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { BattlesQuerySchema, BattlesResponseSchema } from "@/schemas/api/battles";
import { listBattles } from "@/services/server/battleReviewService";

/** #457: the viewer's battles (an admin: everyone's), newest first, a page at a time. */
export const GET = withRoute(async (request: NextRequest) => {
  const session = await requireSession();
  const query = parseSearchParams(request, BattlesQuerySchema);
  return jsonResponse(BattlesResponseSchema, await listBattles(session, query), { headers: { "cache-control": "no-store" } });
});
