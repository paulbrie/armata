import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { OkResponseSchema } from "@/schemas/api/common";
import { AddTrainingBattlesRequestSchema } from "@/schemas/api/lite";
import { addTrainingBattles } from "@/services/server/trainingBattlesService";

/** A training tab's latest battles, added to its person's count (the home page's total). */
export const POST = withRoute(async (request) => {
  const session = await requireSession();
  const { battles } = await parseJsonBody(request, AddTrainingBattlesRequestSchema);
  await addTrainingBattles(session, battles);
  return jsonResponse(OkResponseSchema, { ok: true });
});
