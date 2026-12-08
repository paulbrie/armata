import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { OkResponseSchema } from "@/schemas/api/common";
import { LiteNetworkResponseSchema } from "@/schemas/api/lite";
import { UuidSchema } from "@/schemas/common/primitives";
import { deleteLiteNetwork, getLiteNetwork } from "@/services/server/liteNetworksService";

async function saveId(ctx: RouteContext<"/api/lite/networks/[id]">): Promise<string> {
  const parsed = UuidSchema.safeParse((await ctx.params).id);
  if (!parsed.success) throw new NotFoundError("Saved networks not found");
  return parsed.data;
}

export const GET = withRoute(async (_request, ctx: RouteContext<"/api/lite/networks/[id]">) => {
  const session = await requireSession();
  const network = await getLiteNetwork(session, await saveId(ctx));
  return jsonResponse(LiteNetworkResponseSchema, network, { headers: { "cache-control": "no-store" } });
});

export const DELETE = withRoute(async (_request, ctx: RouteContext<"/api/lite/networks/[id]">) => {
  const session = await requireSession();
  await deleteLiteNetwork(session, await saveId(ctx));
  return jsonResponse(OkResponseSchema, { ok: true });
});
