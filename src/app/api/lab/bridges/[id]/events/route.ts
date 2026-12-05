import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { bridgeHub } from "@/lib/lab-bridge/hub";
import { BridgeOkResponseSchema, PageEventRequestSchema } from "@/schemas/api/lab-bridge";
import { UuidSchema } from "@/schemas/common/primitives";
import { getBridge } from "@/services/server/labBridgeService";

/** Something the tab tells the agent unasked: a test's result, a training started or ended, the person's line. */
export const POST = withRoute(async (request, ctx: RouteContext<"/api/lab/bridges/[id]/events">) => {
  const session = await requireSession();
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("The pairing was ended: connect again");
  const event = await parseJsonBody(request, PageEventRequestSchema);
  await getBridge(session, id.data);
  bridgeHub.addEvent(id.data, event);
  return jsonResponse(BridgeOkResponseSchema, { ok: true });
});
