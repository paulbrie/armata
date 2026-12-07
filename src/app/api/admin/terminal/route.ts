import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { OpenTerminalRequestSchema, OpenTerminalResponseSchema, TerminalsResponseSchema } from "@/schemas/api/terminal";
import { listTerminals, openTerminal } from "@/services/server/terminalService";

/** Admins (#428): whether the server's terminal is on, and their shells. */
export const GET = withRoute(async () => {
  const session = await requireSession();
  return jsonResponse(TerminalsResponseSchema, listTerminals(session), { headers: { "cache-control": "no-store" } });
});

/** A new shell on the server. */
export const POST = withRoute(async (request) => {
  const session = await requireSession();
  const size = await parseJsonBody(request, OpenTerminalRequestSchema);
  const terminal = await openTerminal(session, size);
  return jsonResponse(OpenTerminalResponseSchema, { terminal }, { status: 201, headers: { "cache-control": "no-store" } });
});
