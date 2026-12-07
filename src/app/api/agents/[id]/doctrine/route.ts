import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { AgentDoctrineResponseSchema, AgentResponseSchema, SetAgentDoctrineRequestSchema } from "@/schemas/api/agents";
import { UuidSchema } from "@/schemas/common/primitives";
import { getAgentDoctrine, setAgentDoctrine } from "@/services/server/agentsService";

async function agentId(ctx: RouteContext<"/api/agents/[id]/doctrine">): Promise<string> {
  const parsed = UuidSchema.safeParse((await ctx.params).id);
  if (!parsed.success) throw new NotFoundError("Agent not found");
  return parsed.data;
}

/** #442: the agent's own doctrine (null: the built-in one). */
export const GET = withRoute(async (_request, ctx: RouteContext<"/api/agents/[id]/doctrine">) => {
  const session = await requireSession();
  const doctrine = await getAgentDoctrine(session, await agentId(ctx));
  return jsonResponse(AgentDoctrineResponseSchema, { doctrine }, { headers: { "cache-control": "no-store" } });
});

/** Save it (null or "": back to the built-in one); the agent reads it from its next decision, without a restart. */
export const PUT = withRoute(async (request, ctx: RouteContext<"/api/agents/[id]/doctrine">) => {
  const session = await requireSession();
  const id = await agentId(ctx);
  const { doctrine } = await parseJsonBody(request, SetAgentDoctrineRequestSchema);
  const { agent } = await setAgentDoctrine(session, id, doctrine);
  return jsonResponse(AgentResponseSchema, { agent });
});
