import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { OkResponseSchema } from "@/schemas/api/common";
import { UuidSchema } from "@/schemas/common/primitives";
import { TerminalInputRequestSchema } from "@/schemas/api/terminal";
import { writeTerminal } from "@/services/server/terminalService";

/** Keys for the shell. */
export const POST = withRoute(async (request, ctx: RouteContext<"/api/admin/terminal/[id]/input">) => {
  const session = await requireSession();
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("Terminal not found");
  const { data } = await parseJsonBody(request, TerminalInputRequestSchema);
  writeTerminal(session, id.data, data);
  return jsonResponse(OkResponseSchema, { ok: true });
});
