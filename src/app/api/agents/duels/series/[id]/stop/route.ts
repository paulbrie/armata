import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { SeriesResponseSchema } from "@/schemas/api/agents";
import { UuidSchema } from "@/schemas/common/primitives";
import { stopSeries } from "@/services/server/agentDuelsService";

/** #945: stops one of the viewer's duel series (an admin: any): no more arenas for it. */
export const POST = withRoute(async (_request, ctx: RouteContext<"/api/agents/duels/series/[id]/stop">) => {
  const session = await requireSession();
  const parsed = UuidSchema.safeParse((await ctx.params).id);
  if (!parsed.success) throw new NotFoundError("Series not found");
  const series = await stopSeries(session, parsed.data);
  return jsonResponse(SeriesResponseSchema, { series });
});
