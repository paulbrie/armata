import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { CreateTrainingRequestSchema, TrainingResponseSchema, TrainingsResponseSchema } from "@/schemas/api/tnn";
import { createTraining, listTrainings, serverTraining } from "@/services/server/tnnService";

export const GET = withRoute(async () => {
  const session = await requireSession();
  const trainings = await listTrainings(session);
  return jsonResponse(TrainingsResponseSchema, { trainings, serverTraining: serverTraining() }, { headers: { "cache-control": "no-store" } });
});

export const POST = withRoute(async (request) => {
  const session = await requireSession();
  const input = await parseJsonBody(request, CreateTrainingRequestSchema);
  const training = await createTraining(session, input);
  return jsonResponse(TrainingResponseSchema, { training }, { status: 201 });
});
