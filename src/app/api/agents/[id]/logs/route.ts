import { jsonResponse, parseSearchParams, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { AgentLogsQuerySchema, AgentLogsResponseSchema } from "@/schemas/api/agents";
import { UuidSchema } from "@/schemas/common/primitives";
import { getAgentLogs } from "@/services/server/agentLogsService";

/** #448: an agent as it is now and its log lines (the latest, or those after `?after=`), for its page to poll. */
export const GET = withRoute(async (request, ctx: RouteContext<"/api/agents/[id]/logs">) => {
  const session = await requireSession();
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("Agent not found");
  const query = parseSearchParams(request, AgentLogsQuerySchema);
  return jsonResponse(AgentLogsResponseSchema, await getAgentLogs(session, id.data, query), { headers: { "cache-control": "no-store" } });
});
