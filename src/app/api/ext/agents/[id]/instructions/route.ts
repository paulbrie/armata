import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { NotFoundError } from "@/lib/errors";
import { ExtAgentResponseSchema, SetGeneralInstructionsRequestSchema } from "@/schemas/api/extension";
import { UuidSchema } from "@/schemas/common/primitives";
import { requireApiToken } from "@/services/server/apiTokensService";
import { updateAgent } from "@/services/server/agentsService";

/** The agent's general instructions (every battle): a battle under way reads them within seconds, no restart. */
export const PUT = withRoute(async (request, ctx: RouteContext<"/api/ext/agents/[id]/instructions">) => {
  const viewer = await requireApiToken(request);
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("Agent not found");
  const { generalInstructions } = await parseJsonBody(request, SetGeneralInstructionsRequestSchema);
  const agent = await updateAgent(viewer, id.data, { generalInstructions });
  return jsonResponse(ExtAgentResponseSchema, { agent });
});
