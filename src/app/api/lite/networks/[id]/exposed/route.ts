import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { LiteNetworkSummaryResponseSchema, SetExposedLiteNetworkRequestSchema } from "@/schemas/api/lite";
import { UuidSchema } from "@/schemas/common/primitives";
import { setExposedLiteNetwork } from "@/services/server/liteNetworksService";

/** Its owner shows one of their saves on /networks (`{ exposed: true }`: anyone can download it), or takes it off. */
export const PUT = withRoute(async (request, ctx: RouteContext<"/api/lite/networks/[id]/exposed">) => {
  const session = await requireSession();
  const parsed = UuidSchema.safeParse((await ctx.params).id);
  if (!parsed.success) throw new NotFoundError("Saved networks not found");
  const { exposed } = await parseJsonBody(request, SetExposedLiteNetworkRequestSchema);
  const network = await setExposedLiteNetwork(session, parsed.data, exposed);
  return jsonResponse(LiteNetworkSummaryResponseSchema, { network });
});
