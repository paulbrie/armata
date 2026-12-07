import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { BattleReviewResponseSchema } from "@/schemas/api/battles";
import { UuidSchema } from "@/schemas/common/primitives";
import { getBattleReview } from "@/services/server/battleReviewService";

/** #457: a battle and every decision made in it, oldest first. */
export const GET = withRoute(async (_request, ctx: RouteContext<"/api/battles/[id]">) => {
  const session = await requireSession();
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("Battle not found");
  return jsonResponse(BattleReviewResponseSchema, await getBattleReview(session, id.data), { headers: { "cache-control": "no-store" } });
});
