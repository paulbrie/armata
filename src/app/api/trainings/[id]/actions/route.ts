import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { TrainingActionRequestSchema, TrainingActionResponseSchema } from "@/schemas/api/tnn";
import { UuidSchema } from "@/schemas/common/primitives";
import { trainingAction } from "@/services/server/tnnService";

export const POST = withRoute(async (request, ctx: RouteContext<"/api/trainings/[id]/actions">) => {
  const session = await requireSession();
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("Training not found");
  const action = await parseJsonBody(request, TrainingActionRequestSchema);
  const result = await trainingAction(session, id.data, action);
  return jsonResponse(TrainingActionResponseSchema, result);
});
