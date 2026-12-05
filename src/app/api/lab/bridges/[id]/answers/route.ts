import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { bridgeHub } from "@/lib/lab-bridge/hub";
import { BridgeOkResponseSchema, CommandAnswerRequestSchema } from "@/schemas/api/lab-bridge";
import { UuidSchema } from "@/schemas/common/primitives";
import { getBridge } from "@/services/server/labBridgeService";

/** The tab's answer to one of the agent's commands (an answer nobody waits for any more is dropped). */
export const POST = withRoute(async (request, ctx: RouteContext<"/api/lab/bridges/[id]/answers">) => {
  const session = await requireSession();
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("The pairing was ended: connect again");
  const answer = await parseJsonBody(request, CommandAnswerRequestSchema);
  await getBridge(session, id.data);
  bridgeHub.answer(id.data, answer);
  return jsonResponse(BridgeOkResponseSchema, { ok: true });
});
