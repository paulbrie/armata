import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { OkResponseSchema } from "@/schemas/api/common";
import { NetworkResponseSchema, RenameNetworkRequestSchema } from "@/schemas/api/tnn";
import { UuidSchema } from "@/schemas/common/primitives";
import { deleteNetwork, renameNetwork } from "@/services/server/tnnService";

async function networkId(ctx: RouteContext<"/api/networks/[id]">): Promise<string> {
  const parsed = UuidSchema.safeParse((await ctx.params).id);
  if (!parsed.success) throw new NotFoundError("Network not found");
  return parsed.data;
}

export const PATCH = withRoute(async (request, ctx: RouteContext<"/api/networks/[id]">) => {
  const session = await requireSession();
  const id = await networkId(ctx);
  const input = await parseJsonBody(request, RenameNetworkRequestSchema);
  const network = await renameNetwork(session, id, input);
  return jsonResponse(NetworkResponseSchema, { network });
});

export const DELETE = withRoute(async (_request, ctx: RouteContext<"/api/networks/[id]">) => {
  const session = await requireSession();
  await deleteNetwork(session, await networkId(ctx));
  return jsonResponse(OkResponseSchema, { ok: true });
});
