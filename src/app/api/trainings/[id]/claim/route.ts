import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { ClaimTrainingResponseSchema } from "@/schemas/api/tnn";
import { UuidSchema } from "@/schemas/common/primitives";
import { claimBrowserTraining } from "@/services/server/tnnService";

/** This browser tab plays the training: the lease it holds it by, and where to start from. */
export const POST = withRoute(async (_request, ctx: RouteContext<"/api/trainings/[id]/claim">) => {
  const session = await requireSession();
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("Training not found");
  return jsonResponse(ClaimTrainingResponseSchema, await claimBrowserTraining(session, id.data));
});
