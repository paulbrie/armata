import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { NotFoundError } from "@/lib/errors";
import { AgentMessageResponseSchema, SendAgentMessageRequestSchema } from "@/schemas/api/extension";
import { UuidSchema } from "@/schemas/common/primitives";
import { requireApiToken } from "@/services/server/apiTokensService";
import { sendAgentMessage } from "@/services/server/agentMessagesService";

/** An instruction to the agent: the worker reads it within seconds while the agent plays. */
export const POST = withRoute(async (request, ctx: RouteContext<"/api/ext/agents/[id]/messages">) => {
  const viewer = await requireApiToken(request);
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("Agent not found");
  const input = await parseJsonBody(request, SendAgentMessageRequestSchema);
  const message = await sendAgentMessage(viewer, id.data, input);
  return jsonResponse(AgentMessageResponseSchema, { message }, { status: 201 });
});
