import { $agents } from "@/store/subjects";
import {
  handleAgentActionFailed,
  handleAgentBusy,
  handleAgentFormFailed,
  handleAgentFormStarted,
  handleAgentLiteNetworks,
  handleAgentSharedNetworks,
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
  handleDuelCreated,
  handleDuelFailed,
  handleDuelStarting,
  handleDuelsFailed,
  handleDuelsLoaded,
  handleDuelsLoading,
} from "@/store/handlers/agents";
import { agentsApiClient } from "@/services/client/agents-api-client";
import { exposedLiteApiClient, liteNetworksApiClient } from "@/services/client/lite-networks-api-client";
import { exposedNetworksApiClient } from "@/services/client/tnn-api-client";
import { playsOnArmata } from "@/schemas/entities/lite";
import { savedDoctrine } from "@/lib/armata/commanders/doctrine";
import type { CreateAgentRequest, CreateDuelRequest, UpdateAgentRequest } from "@/schemas/api/agents";
import type { DuelStatus } from "@/schemas/entities/duel";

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

/**
 * #910: the battlegroups and tiny nets people show on /networks, which an agent may play as well as its owner's own
 * (with who trained them). A list that can't be read: none of it to pick (an agent already on one keeps it).
 */
export async function loadAgentSharedNetworks(): Promise<void> {
  const [lite, tnn, others] = await Promise.all([
    exposedLiteApiClient.list().then(({ networks }) => networks, () => []),
    exposedNetworksApiClient.list().then(({ networks }) => networks, () => []),
    // #925: every other player's, for an admin or an account let see them all (none for others)
    agentsApiClient.otherNetworks().catch(() => ({ lite: [], tnn: [] })),
  ]);
  handleAgentSharedNetworks(lite, tnn, others);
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

// --- agent duels ---------------------------------------------------------------------------------

/** How often the Duel card asks how its duels are doing while one is waiting or under way. */
export const DUELS_POLL_MS = 10_000;
const ACTIVE_DUEL: DuelStatus[] = ["queued", "hosting", "playing"];

let duelsTimer: ReturnType<typeof setTimeout> | null = null;
let duelsInFlight = false;

/** Loads the person's duels (once at a time); a refresh keeps the list shown while it's under way. */
export async function loadDuels(): Promise<void> {
  if (duelsInFlight) return;
  duelsInFlight = true;
  if ($agents.getValue().duels.status !== "ready") handleDuelsLoading();
  try {
    const { duels, series } = await agentsApiClient.duels();
    handleDuelsLoaded(duels, series ?? []);
  } catch (error) {
    handleDuelsFailed(error);
  } finally {
    duelsInFlight = false;
  }
}

/** Whether a duel is waiting for the worker or under way (worth asking again). */
export const hasActiveDuel = () => {
  const { list, series } = $agents.getValue().duels;
  // (#945: a series going always has one, or is about to)
  return list.some((duel) => ACTIVE_DUEL.includes(duel.status)) || series.some((each) => each.active);
};

function scheduleDuels(): void {
  duelsTimer = setTimeout(async () => {
    const visible = typeof document === "undefined" || document.visibilityState === "visible";
    if (visible && hasActiveDuel()) await loadDuels();
    if (duelsTimer !== null) scheduleDuels();
  }, DUELS_POLL_MS);
}

/** Loads the duels, then refreshes them every DUELS_POLL_MS while one is waiting or under way, until `stopDuels()`. */
export async function watchDuels(): Promise<void> {
  stopDuels();
  scheduleDuels();
  await loadDuels();
}

export function stopDuels(): void {
  if (duelsTimer) clearTimeout(duelsTimer);
  duelsTimer = null;
}

/** #945: stops a duel series (no more arenas for it), then shows the duels as they are. Resolves to whether it stopped. */
export async function stopSeries(id: string): Promise<boolean> {
  try {
    await agentsApiClient.stopSeries(id);
    await loadDuels();
    return true;
  } catch (error) {
    handleDuelFailed(error);
    return false;
  }
}

/** Asks for a duel between two of the person's agents. Resolves to whether it was queued. */
export async function startDuel(input: CreateDuelRequest): Promise<boolean> {
  if ($agents.getValue().duels.saving) return false;
  handleDuelStarting();
  try {
    const { duel } = await agentsApiClient.createDuel(input);
    handleDuelCreated(duel);
    // #945: a series asked for: shown with its score
    if (input.series) await loadDuels();
    return true;
  } catch (error) {
    handleDuelFailed(error);
    return false;
  }
}
