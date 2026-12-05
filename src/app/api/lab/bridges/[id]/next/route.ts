import { jsonResponse, parseSearchParams, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { bridgeHub } from "@/lib/lab-bridge/hub";
import { NextCommandsQuerySchema, NextCommandsResponseSchema } from "@/schemas/api/lab-bridge";
import { UuidSchema } from "@/schemas/common/primitives";
import { getBridge } from "@/services/server/labBridgeService";

/** The tab's look for the agent's commands: answers at once when some wait, else within `wait` seconds. */
export const GET = withRoute(async (request, ctx: RouteContext<"/api/lab/bridges/[id]/next">) => {
  const session = await requireSession();
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("The pairing was ended: connect again");
  const { wait, tab } = parseSearchParams(request, NextCommandsQuerySchema);
  await getBridge(session, id.data);
  const commands = await bridgeHub.take(id.data, wait * 1000, request.signal, tab ?? null);
  // as it is now (claimed or ended while the tab waited)
  const bridge = await getBridge(session, id.data);
  return jsonResponse(NextCommandsResponseSchema, { bridge, commands }, { headers: { "cache-control": "no-store" } });
});
