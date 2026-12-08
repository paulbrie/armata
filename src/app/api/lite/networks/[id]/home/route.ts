import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { LiteNetworkSummaryResponseSchema, SetHomeLiteNetworkRequestSchema } from "@/schemas/api/lite";
import { UuidSchema } from "@/schemas/common/primitives";
import { setHomeLiteNetwork } from "@/services/server/liteNetworksService";

/** #667: an admin shows one of their saves on the home page (`{ home: true }`), or stops showing it. */
export const PUT = withRoute(async (request, ctx: RouteContext<"/api/lite/networks/[id]/home">) => {
  const session = await requireSession();
  const parsed = UuidSchema.safeParse((await ctx.params).id);
  if (!parsed.success) throw new NotFoundError("Saved networks not found");
  const { home } = await parseJsonBody(request, SetHomeLiteNetworkRequestSchema);
  const network = await setHomeLiteNetwork(session, parsed.data, home);
  return jsonResponse(LiteNetworkSummaryResponseSchema, { network });
});
