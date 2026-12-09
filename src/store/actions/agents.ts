import { $agents } from "@/store/subjects";
import {
  handleAgentActionFailed,
  handleAgentBusy,
  handleAgentFormFailed,
  handleAgentFormStarted,
  handleAgentLiteNetworks,
  handleAgentRemoved,
  handleAgentSaved,
  handleAgentsFailed,
  handleAgentsLoaded,
  handleAgentsLoading,
  handleDoctrineClosed,
  handleDoctrineFailed,
  handleDoctrineLoaded,
  handleDoctrineOpening,
  handleDoctrineSaving,
} from "@/store/handlers/agents";
import { agentsApiClient } from "@/services/client/agents-api-client";
import { liteNetworksApiClient } from "@/services/client/lite-networks-api-client";
import { playsOnArmata } from "@/schemas/entities/lite";
import { savedDoctrine } from "@/lib/armata/commanders/doctrine";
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

/**
 * #767: the person's saves from /training that play Armata, for the "lite" commander's picker (newest first). Can't be
 * read: none to pick (the agents still load; an agent already on one keeps it).
 */
export async function loadAgentLiteNetworks(): Promise<void> {
  try {
    const { networks } = await liteNetworksApiClient.list();
    handleAgentLiteNetworks(networks.filter(playsOnArmata));
  } catch {
    handleAgentLiteNetworks([]);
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

/** Runs an action on one agent, one at a time each; resolves to whether it went through. */
async function withBusy(id: string, run: () => Promise<void>): Promise<boolean> {
  if ($agents.getValue().busyIds.includes(id)) return false;
  handleAgentBusy(id, true);
  try {
    await run();
    return true;
  } catch (error) {
    handleAgentActionFailed(error);
    return false;
  } finally {
    handleAgentBusy(id, false);
  }
}

/**
 * Changes an agent's settings (enabled, commander, model, interval, name, general instructions). Resolves to
 * whether it was saved. General instructions alone don't restart a battle under way.
 */
export function changeAgent(id: string, patch: UpdateAgentRequest): Promise<boolean> {
  return withBusy(id, async () => {
    const { agent } = await agentsApiClient.update(id, patch);
    handleAgentSaved(agent);
  });
}

/** Disconnects an agent (its battles and decisions go with it). */
export function removeAgent(id: string): Promise<boolean> {
  return withBusy(id, async () => {
    await agentsApiClient.remove(id);
    handleAgentRemoved(id);
  });
}

/** #442: opens the doctrine editor on a Claude agent (one at a time), with its doctrine as saved. */
export async function openDoctrine(agentId: string): Promise<void> {
  handleDoctrineOpening(agentId);
  try {
    const { doctrine } = await agentsApiClient.doctrine(agentId);
    handleDoctrineLoaded(agentId, doctrine);
  } catch (error) {
    handleDoctrineFailed(agentId, error);
  }
}

/**
 * #442: saves the agent's own doctrine (null: back to the built-in one). It applies from the agent's next decision,
 * without a restart. Resolves to whether it was saved.
 */
export async function saveDoctrine(agentId: string, doctrine: string | null): Promise<boolean> {
  const editor = $agents.getValue().doctrine;
  if (editor?.agentId !== agentId || editor.saving) return false;
  handleDoctrineSaving(agentId);
  try {
    const { agent } = await agentsApiClient.setDoctrine(agentId, doctrine);
    handleAgentSaved(agent);
    handleDoctrineLoaded(agentId, savedDoctrine(doctrine));
    return true;
  } catch (error) {
    handleDoctrineFailed(agentId, error);
    return false;
  }
}

export function closeDoctrine(): void {
  handleDoctrineClosed();
}
