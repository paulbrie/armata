import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { OkResponseSchema } from "@/schemas/api/common";
import { UuidSchema } from "@/schemas/common/primitives";
import { closeTerminal } from "@/services/server/terminalService";

/** Ends a shell (and what runs in it). */
export const DELETE = withRoute(async (_request, ctx: RouteContext<"/api/admin/terminal/[id]">) => {
  const session = await requireSession();
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("Terminal not found");
  await closeTerminal(session, id.data);
  return jsonResponse(OkResponseSchema, { ok: true });
});
