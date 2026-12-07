import { jsonResponse, parseSearchParams, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { UuidSchema } from "@/schemas/common/primitives";
import { TerminalOutputQuerySchema, TerminalOutputResponseSchema } from "@/schemas/api/terminal";
import { terminalOutput } from "@/services/server/terminalService";

/** What the shell wrote after `after` (long-poll: answers when there's some, or after ~25 s). */
export const GET = withRoute(async (request, ctx: RouteContext<"/api/admin/terminal/[id]/output">) => {
  const session = await requireSession();
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("Terminal not found");
  const { after } = parseSearchParams(request, TerminalOutputQuerySchema);
  const output = await terminalOutput(session, id.data, after, request.signal);
  return jsonResponse(TerminalOutputResponseSchema, output, { headers: { "cache-control": "no-store" } });
});
