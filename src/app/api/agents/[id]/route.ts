import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { AgentResponseSchema, UpdateAgentRequestSchema } from "@/schemas/api/agents";
import { OkResponseSchema } from "@/schemas/api/common";
import { UuidSchema } from "@/schemas/common/primitives";
import { deleteAgent, updateAgent } from "@/services/server/agentsService";

async function agentId(ctx: RouteContext<"/api/agents/[id]">): Promise<string> {
  const parsed = UuidSchema.safeParse((await ctx.params).id);
  if (!parsed.success) throw new NotFoundError("Agent not found");
  return parsed.data;
}

export const PATCH = withRoute(async (request, ctx: RouteContext<"/api/agents/[id]">) => {
  const session = await requireSession();
  const id = await agentId(ctx);
  const patch = await parseJsonBody(request, UpdateAgentRequestSchema);
  const agent = await updateAgent(session, id, patch);
  return jsonResponse(AgentResponseSchema, { agent });
});

export const DELETE = withRoute(async (_request, ctx: RouteContext<"/api/agents/[id]">) => {
  const session = await requireSession();
  await deleteAgent(session, await agentId(ctx));
  return jsonResponse(OkResponseSchema, { ok: true });
});
