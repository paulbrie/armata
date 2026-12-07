import { $agents, $play } from "@/store/subjects";
import {
  handleAgentSelected,
  handleDrawerToggled,
  handleDrawerView,
  handleFeedFailed,
  handleFeedLoaded,
  handlePayloadClosed,
  handlePayloadFailed,
  handlePayloadLoaded,
  handlePayloadOpened,
} from "@/store/handlers/agents";
import { loadAgents } from "@/store/actions/agents";
import { agentsApiClient } from "@/services/client/agents-api-client";
import { ApiError } from "@/services/client/base-api-client";
import type { Navigate } from "@/store/actions/auth";
import type { DrawerView } from "@/store/types";

/** How often the drawer asks for new decisions while the page is visible. */
export const FEED_POLL_MS = 2000;

let pollTimer: ReturnType<typeof setTimeout> | null = null;
let polling = false;
let inFlight = false;

/** Fetches what's new for the selected agent once (decisions after the last one held). */
export async function refreshFeed(options: { navigate?: Navigate } = {}): Promise<void> {
  const { agentId, decisions } = $play.getValue();
  if (!agentId || inFlight) return;
  inFlight = true;
  try {
    const after = decisions.length ? decisions[decisions.length - 1]!.id : null;
    const feed = await agentsApiClient.feed(agentId, after);
    handleFeedLoaded(feed);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      stopFeed();
      options.navigate?.(`/login?next=${encodeURIComponent("/play")}`);
      return;
    }
    if (error instanceof ApiError && error.status === 404) {
      // the agent was disconnected meanwhile: pick another
      handleAgentSelected(null);
      await loadAgents();
      selectAgent($agents.getValue().list[0]?.id ?? null);
      return;
    }
    handleFeedFailed(error);
  } finally {
    inFlight = false;
  }
}

function schedule(options: { navigate?: Navigate }): void {
  if (!polling) return;
  pollTimer = setTimeout(async () => {
    if (typeof document === "undefined" || document.visibilityState === "visible") await refreshFeed(options);
    schedule(options);
  }, FEED_POLL_MS);
}

/**
 * Opens /play: loads the agents, selects `preferred` (or the one already selected, or the first), and polls
 * its feed until `stopFeed()`. Browser only.
 */
export async function startPlay(options: { navigate?: Navigate; preferred?: string | null } = {}): Promise<void> {
  stopFeed();
  polling = true;
  await loadAgents();
  if (!polling) return;
  const list = $agents.getValue().list;
  const current = $play.getValue().agentId;
  const pick = [options.preferred, current].find((id) => id && list.some((agent) => agent.id === id)) ?? list[0]?.id ?? null;
  handleAgentSelected(pick);
  await refreshFeed(options);
  schedule(options);
}

export function stopFeed(): void {
  polling = false;
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
}

/** Shows another agent's feed in the drawer. */
export function selectAgent(agentId: string | null): void {
  if ($play.getValue().agentId === agentId) return;
  handleAgentSelected(agentId);
  void refreshFeed();
}

export function setDrawerOpen(open: boolean): void {
  if ($play.getValue().drawerOpen !== open) handleDrawerToggled(open);
}

export function showDrawerView(view: DrawerView): void {
  if ($play.getValue().drawerView !== view) handleDrawerView(view);
}

/** #454: opens one decision's payload (exactly what its commander was sent), loading it from the server. */
export async function showDecisionPayload(decisionId: number): Promise<void> {
  const agentId = $play.getValue().agentId;
  if (!agentId) return;
  handlePayloadOpened(decisionId);
  try {
    const { payload } = await agentsApiClient.decisionPayload(agentId, decisionId);
    handlePayloadLoaded(decisionId, payload);
  } catch (error) {
    handlePayloadFailed(decisionId, error);
  }
}

export function closeDecisionPayload(): void {
  if ($play.getValue().payload) handlePayloadClosed();
}
