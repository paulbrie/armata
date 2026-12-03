import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { AgentResponseSchema, AgentsResponseSchema, CreateAgentRequestSchema } from "@/schemas/api/agents";
import { createAgent, listAgents } from "@/services/server/agentsService";

export const GET = withRoute(async () => {
  const session = await requireSession();
  const agents = await listAgents(session);
  return jsonResponse(AgentsResponseSchema, { agents }, { headers: { "cache-control": "no-store" } });
});

export const POST = withRoute(async (request) => {
  const session = await requireSession();
  const input = await parseJsonBody(request, CreateAgentRequestSchema);
  const agent = await createAgent(session, input);
  return jsonResponse(AgentResponseSchema, { agent }, { status: 201 });
});
