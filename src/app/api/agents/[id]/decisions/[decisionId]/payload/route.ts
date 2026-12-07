import { z } from "zod";
import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { DecisionPayloadResponseSchema } from "@/schemas/api/agents";
import { UuidSchema } from "@/schemas/common/primitives";
import { getDecisionPayload } from "@/services/server/battlesService";

const DecisionIdSchema = z.coerce.number().int().positive();

/** #454: exactly what the commander was sent for one of the agent's decisions (Claude's system prompt and message). */
export const GET = withRoute(async (_request, ctx: RouteContext<"/api/agents/[id]/decisions/[decisionId]/payload">) => {
  const session = await requireSession();
  const params = await ctx.params;
  const id = UuidSchema.safeParse(params.id);
  const decisionId = DecisionIdSchema.safeParse(params.decisionId);
  if (!id.success || !decisionId.success) throw new NotFoundError("Decision not found");
  return jsonResponse(DecisionPayloadResponseSchema, await getDecisionPayload(session, id.data, decisionId.data), {
    headers: { "cache-control": "no-store" },
  });
});
