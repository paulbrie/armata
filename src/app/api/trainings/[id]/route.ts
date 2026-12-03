import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { OkResponseSchema } from "@/schemas/api/common";
import { TrainingResponseSchema } from "@/schemas/api/tnn";
import { UuidSchema } from "@/schemas/common/primitives";
import { deleteTraining, getTraining } from "@/services/server/tnnService";

async function trainingId(ctx: RouteContext<"/api/trainings/[id]">): Promise<string> {
  const parsed = UuidSchema.safeParse((await ctx.params).id);
  if (!parsed.success) throw new NotFoundError("Training not found");
  return parsed.data;
}

export const GET = withRoute(async (_request, ctx: RouteContext<"/api/trainings/[id]">) => {
  const session = await requireSession();
  const training = await getTraining(session, await trainingId(ctx));
  return jsonResponse(TrainingResponseSchema, { training }, { headers: { "cache-control": "no-store" } });
});

export const DELETE = withRoute(async (_request, ctx: RouteContext<"/api/trainings/[id]">) => {
  const session = await requireSession();
  await deleteTraining(session, await trainingId(ctx));
  return jsonResponse(OkResponseSchema, { ok: true });
});
