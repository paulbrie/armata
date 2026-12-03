import { jsonResponse, parseSearchParams, withRoute } from "@/lib/api/route";
import { NotFoundError } from "@/lib/errors";
import { ExtFeedQuerySchema, ExtFeedResponseSchema } from "@/schemas/api/extension";
import { UuidSchema } from "@/schemas/common/primitives";
import { requireApiToken } from "@/services/server/apiTokensService";
import { getAgentFeed } from "@/services/server/battlesService";
import { agentThread } from "@/services/server/agentMessagesService";

export const GET = withRoute(async (request, ctx: RouteContext<"/api/ext/agents/[id]/feed">) => {
  const viewer = await requireApiToken(request);
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("Agent not found");
  const query = parseSearchParams(request, ExtFeedQuerySchema);
  // getAgentFeed checks the viewer may see the agent (404 otherwise) before the chat is read
  const feed = await getAgentFeed(viewer, id.data, { after: query.after });
  const messages = await agentThread(id.data, query.afterMessage);
  return jsonResponse(ExtFeedResponseSchema, { ...feed, messages }, { headers: { "cache-control": "no-store" } });
});
