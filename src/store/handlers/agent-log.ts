import { batch } from "subjecto";
import { $agentLog, initialAgentLogState } from "@/store/subjects";
import { agentsErrorMessage } from "@/store/handlers/agents";
import type { AgentLogsResponse } from "@/schemas/api/agents";

// $agentLog: one agent's page and its live log (#448). No I/O here.

/** How many lines the page holds (the oldest go). */
export const MAX_AGENT_LOG_LINES = 1000;

export function handleAgentLogOpened(agentId: string): void {
  batch(() => {
    const state = $agentLog.getValue();
    Object.assign(state, initialAgentLogState());
    state.agentId = agentId;
    state.status = "loading";
  });
}

/** The agent as it is now, and the lines after the last one held (a late answer for another agent is dropped). */
export function handleAgentLogLoaded(response: AgentLogsResponse): void {
  batch(() => {
    const state = $agentLog.getValue();
    if (state.agentId !== response.agent.id) return;
    state.agent = response.agent;
    const last = state.lines.at(-1)?.id ?? 0;
    const fresh = response.lines.filter((line) => line.id > last);
    if (fresh.length) {
      state.lines.push(...fresh);
      const excess = state.lines.length - MAX_AGENT_LOG_LINES;
      if (excess > 0) state.lines.splice(0, excess);
    }
    state.status = "ready";
    state.error = null;
  });
}

export function handleAgentLogFailed(error: unknown): void {
  batch(() => {
    const state = $agentLog.getValue();
    state.status = "error";
    state.error = agentsErrorMessage(error);
  });
}
