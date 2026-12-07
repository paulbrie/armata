import "server-only";
import { childEnvironment, env } from "@/lib/env";
import { withAuditLog } from "@/lib/audit";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { ForbiddenError, UnavailableError } from "@/lib/errors";
import { terminalHub, type TerminalHub } from "@/lib/terminal/hub";
import { projectPath } from "@/services/server/labMapsService";
import type { SessionClaims } from "@/schemas/common/auth";
import type { TerminalInfo, TerminalOutputResponse, TerminalSize, TerminalsResponse } from "@/schemas/api/terminal";

/**
 * The admins' web terminal (#428): a shell on this server, in the browser (to log the Claude Code CLI in where the
 * app is deployed). Super admins only (SUPER_ADMIN_EMAILS, #441: not every admin), and only where ADMIN_TERMINAL=on. The shells are `terminalHub`'s; opening and
 * closing one is audited, what's typed is not (it may be a secret).
 */

let hub: TerminalHub = terminalHub;
let enabled = () => env.ADMIN_TERMINAL === "on";

/** Tests: another hub, the switch forced. */
export function setTerminalDeps(deps: { hub?: TerminalHub; enabled?: boolean } | null): void {
  hub = deps?.hub ?? terminalHub;
  enabled = deps?.enabled === undefined ? () => env.ADMIN_TERMINAL === "on" : () => deps.enabled === true;
}

function requireAdmin(session: SessionClaims): void {
  if (session.role !== "admin" || !isSuperAdmin(session.email)) throw new ForbiddenError("The terminal is for super admins");
}

function requireTerminal(session: SessionClaims): void {
  requireAdmin(session);
  if (!enabled()) throw new UnavailableError("The terminal is off on this server (ADMIN_TERMINAL=on turns it on)");
}

export function listTerminals(session: SessionClaims): TerminalsResponse {
  requireAdmin(session);
  return { enabled: enabled(), terminals: enabled() ? hub.list(session.sub) : [] };
}

export const openTerminal = withAuditLog(
  "terminal.open",
  async (session: SessionClaims, size: TerminalSize): Promise<TerminalInfo> => {
    requireTerminal(session);
    // in the project's folder (not the standalone server's), with the server's environment
    return hub.open(session.sub, size, { cwd: projectPath("."), env: childEnvironment() });
  },
  { describe: ([session], terminal) => ({ userId: session.sub, terminalId: terminal?.id }) },
);

export async function terminalOutput(session: SessionClaims, id: string, after: number, signal?: AbortSignal): Promise<TerminalOutputResponse> {
  requireTerminal(session);
  return hub.output(session.sub, id, after, { signal });
}

export function writeTerminal(session: SessionClaims, id: string, data: string): void {
  requireTerminal(session);
  hub.write(session.sub, id, data);
}

export function resizeTerminal(session: SessionClaims, id: string, size: TerminalSize): void {
  requireTerminal(session);
  hub.resize(session.sub, id, size);
}

export const closeTerminal = withAuditLog(
  "terminal.close",
  async (session: SessionClaims, id: string): Promise<void> => {
    requireAdmin(session);
    hub.close(session.sub, id);
  },
  { describe: ([session, id]) => ({ userId: session.sub, terminalId: id }) },
);
