import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { OkResponseSchema } from "@/schemas/api/common";
import { UuidSchema } from "@/schemas/common/primitives";
import { ResizeTerminalRequestSchema } from "@/schemas/api/terminal";
import { resizeTerminal } from "@/services/server/terminalService";

/** The browser terminal's new size: the shell's programs redraw for it. */
export const POST = withRoute(async (request, ctx: RouteContext<"/api/admin/terminal/[id]/resize">) => {
  const session = await requireSession();
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("Terminal not found");
  const size = await parseJsonBody(request, ResizeTerminalRequestSchema);
  resizeTerminal(session, id.data, size);
  return jsonResponse(OkResponseSchema, { ok: true });
});
