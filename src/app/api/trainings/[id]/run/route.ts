import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { TrainingReportRequestSchema, TrainingReportResponseSchema } from "@/schemas/api/tnn";
import { UuidSchema } from "@/schemas/common/primitives";
import { reportBrowserTraining } from "@/services/server/tnnService";

/** The tab's reports on the training it plays (its lease renewed by each); answers the training's status. */
export const POST = withRoute(async (request, ctx: RouteContext<"/api/trainings/[id]/run">) => {
  const session = await requireSession();
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("Training not found");
  const report = await parseJsonBody(request, TrainingReportRequestSchema);
  return jsonResponse(TrainingReportResponseSchema, await reportBrowserTraining(session, id.data, report));
});
