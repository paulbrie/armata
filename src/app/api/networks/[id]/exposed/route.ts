import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { ExposeNetworkRequestSchema, NetworkResponseSchema } from "@/schemas/api/tnn";
import { UuidSchema } from "@/schemas/common/primitives";
import { setNetworkExposed } from "@/services/server/tnnService";

/** Shows a kept network on the public /networks page, or takes it off (#416). */
export const PUT = withRoute(async (request, ctx: RouteContext<"/api/networks/[id]/exposed">) => {
  const session = await requireSession();
  const parsed = UuidSchema.safeParse((await ctx.params).id);
  if (!parsed.success) throw new NotFoundError("Network not found");
  const input = await parseJsonBody(request, ExposeNetworkRequestSchema);
  const network = await setNetworkExposed(session, parsed.data, input);
  return jsonResponse(NetworkResponseSchema, { network });
});
