import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { AgentCommandRequestSchema, AgentCommandResponseSchema } from "@/schemas/api/lab-bridge";
import { bearerOf } from "@/services/server/apiTokensService";
import { requireBridgeAgent, runBridgeCommand } from "@/services/server/labBridgeService";

/** One of the agent's commands: the server's (the trainings, the networks) or the tab's (answered within 30 s). */
export const POST = withRoute(async (request) => {
  const agent = await requireBridgeAgent(bearerOf(request));
  const command = await parseJsonBody(request, AgentCommandRequestSchema);
  const data = await runBridgeCommand(agent, command);
  return jsonResponse(AgentCommandResponseSchema, { ok: true, data }, { headers: { "cache-control": "no-store" } });
});
