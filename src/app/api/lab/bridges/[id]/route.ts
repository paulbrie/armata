import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { BridgeOkResponseSchema, BridgeResponseSchema } from "@/schemas/api/lab-bridge";
import { UuidSchema } from "@/schemas/common/primitives";
import { closeBridge, getBridge } from "@/services/server/labBridgeService";

async function bridgeId(ctx: RouteContext<"/api/lab/bridges/[id]">): Promise<string> {
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("The pairing was ended: connect again");
  return id.data;
}

export const GET = withRoute(async (_request, ctx: RouteContext<"/api/lab/bridges/[id]">) => {
  const session = await requireSession();
  const bridge = await getBridge(session, await bridgeId(ctx));
  return jsonResponse(BridgeResponseSchema, { bridge }, { headers: { "cache-control": "no-store" } });
});

/** Disconnect: the agent's token stops working at once. */
export const DELETE = withRoute(async (_request, ctx: RouteContext<"/api/lab/bridges/[id]">) => {
  const session = await requireSession();
  await closeBridge(session, await bridgeId(ctx));
  return jsonResponse(BridgeOkResponseSchema, { ok: true });
});
