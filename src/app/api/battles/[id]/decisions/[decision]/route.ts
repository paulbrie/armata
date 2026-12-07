import { z } from "zod";
import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { DecisionDetailResponseSchema } from "@/schemas/api/battles";
import { UuidSchema } from "@/schemas/common/primitives";
import { getDecisionDetail } from "@/services/server/battleReviewService";

const DecisionIdSchema = z.coerce.number().int().positive();

/** #457: what one decision saw (its situation) and the orders exactly as sent. */
export const GET = withRoute(async (_request, ctx: RouteContext<"/api/battles/[id]/decisions/[decision]">) => {
  const session = await requireSession();
  const params = await ctx.params;
  const id = UuidSchema.safeParse(params.id);
  const decision = DecisionIdSchema.safeParse(params.decision);
  if (!id.success || !decision.success) throw new NotFoundError("Decision not found");
  return jsonResponse(DecisionDetailResponseSchema, await getDecisionDetail(session, id.data, decision.data), {
    headers: { "cache-control": "no-store" },
  });
});
