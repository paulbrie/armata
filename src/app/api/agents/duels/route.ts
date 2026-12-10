import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { CreateDuelRequestSchema, DuelResponseSchema, DuelsResponseSchema } from "@/schemas/api/agents";
import { createDuel, listDuels } from "@/services/server/agentDuelsService";

export const GET = withRoute(async () => {
  const session = await requireSession();
  const duels = await listDuels(session);
  return jsonResponse(DuelsResponseSchema, { duels }, { headers: { "cache-control": "no-store" } });
});

export const POST = withRoute(async (request) => {
  const session = await requireSession();
  const input = await parseJsonBody(request, CreateDuelRequestSchema);
  const duel = await createDuel(session, input);
  return jsonResponse(DuelResponseSchema, { duel }, { status: 201 });
});
