import { $agentLog } from "@/store/subjects";
import { handleAgentLogFailed, handleAgentLogLoaded, handleAgentLogOpened } from "@/store/handlers/agent-log";
import { agentsApiClient } from "@/services/client/agents-api-client";
import { ApiError } from "@/services/client/base-api-client";
import type { Navigate } from "@/store/actions/auth";

/** How often the page asks for new lines while it's visible. */
export const AGENT_LOG_POLL_MS = 2000;

let pollTimer: ReturnType<typeof setTimeout> | null = null;
let polling = false;
let inFlight = false;

/** Fetches the agent and its lines after the last one held, once. */
export async function refreshAgentLog(options: { navigate?: Navigate } = {}): Promise<void> {
  const { agentId, lines } = $agentLog.getValue();
  if (!agentId || inFlight) return;
  inFlight = true;
  try {
    handleAgentLogLoaded(await agentsApiClient.logs(agentId, lines.at(-1)?.id ?? null));
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 404)) stopAgentLog();
    if (error instanceof ApiError && error.status === 401) {
      options.navigate?.(`/login?next=${encodeURIComponent(`/agents/${agentId}`)}`);
      return;
    }
    handleAgentLogFailed(error);
  } finally {
    inFlight = false;
  }
}

function schedule(options: { navigate?: Navigate }): void {
  if (!polling) return;
  pollTimer = setTimeout(async () => {
    if (typeof document === "undefined" || document.visibilityState === "visible") await refreshAgentLog(options);
    schedule(options);
  }, AGENT_LOG_POLL_MS);
}

/** Opens an agent's page (#448): loads it and its latest lines, then polls for new ones until `stopAgentLog()`. */
export async function openAgentLog(agentId: string, options: { navigate?: Navigate } = {}): Promise<void> {
  stopAgentLog();
  polling = true;
  handleAgentLogOpened(agentId);
  await refreshAgentLog(options);
  schedule(options);
}

export function stopAgentLog(): void {
  polling = false;
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
}
