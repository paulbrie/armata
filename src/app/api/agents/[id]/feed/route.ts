import { jsonResponse, parseSearchParams, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { AgentFeedQuerySchema, AgentFeedResponseSchema } from "@/schemas/api/agents";
import { UuidSchema } from "@/schemas/common/primitives";
import { getAgentFeed } from "@/services/server/battlesService";

export const GET = withRoute(async (request, ctx: RouteContext<"/api/agents/[id]/feed">) => {
  const session = await requireSession();
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("Agent not found");
  const query = parseSearchParams(request, AgentFeedQuerySchema);
  const feed = await getAgentFeed(session, id.data, query);
  return jsonResponse(AgentFeedResponseSchema, feed, { headers: { "cache-control": "no-store" } });
});
