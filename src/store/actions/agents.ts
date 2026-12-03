import { $agents } from "@/store/subjects";
import {
  handleAgentActionFailed,
  handleAgentBusy,
  handleAgentFormFailed,
  handleAgentFormStarted,
  handleAgentRemoved,
  handleAgentSaved,
  handleAgentsFailed,
  handleAgentsLoaded,
  handleAgentsLoading,
} from "@/store/handlers/agents";
import { agentsApiClient } from "@/services/client/agents-api-client";
import type { CreateAgentRequest, UpdateAgentRequest } from "@/schemas/api/agents";

/** Loads the user's agents into $agents (once at a time). */
export async function loadAgents(): Promise<void> {
  if ($agents.getValue().status === "loading") return;
  handleAgentsLoading();
  try {
    const { agents } = await agentsApiClient.list();
    handleAgentsLoaded(agents);
  } catch (error) {
    handleAgentsFailed(error);
  }
}

/** Connects an AI by its credential. Resolves to whether it worked (the form resets on success). */
export async function connectAgent(input: CreateAgentRequest): Promise<boolean> {
  if ($agents.getValue().saving) return false;
  handleAgentFormStarted();
  try {
    const { agent } = await agentsApiClient.create(input);
    handleAgentSaved(agent);
    return true;
  } catch (error) {
    handleAgentFormFailed(error);
    return false;
  }
}

async function withBusy(id: string, run: () => Promise<void>): Promise<void> {
  if ($agents.getValue().busyIds.includes(id)) return;
  handleAgentBusy(id, true);
  try {
    await run();
  } catch (error) {
    handleAgentActionFailed(error);
  } finally {
    handleAgentBusy(id, false);
  }
}

/** Changes an agent's settings (enabled, commander, model, interval, name). */
export function changeAgent(id: string, patch: UpdateAgentRequest): Promise<void> {
  return withBusy(id, async () => {
    const { agent } = await agentsApiClient.update(id, patch);
    handleAgentSaved(agent);
  });
}

/** Disconnects an agent (its battles and decisions go with it). */
export function removeAgent(id: string): Promise<void> {
  return withBusy(id, async () => {
    await agentsApiClient.remove(id);
    handleAgentRemoved(id);
  });
}
