import { batch } from "subjecto";
import { $agents, $play } from "@/store/subjects";
import { ApiError } from "@/services/client/base-api-client";
import type { AgentFeedResponse, OtherLiteNetwork, OtherTnnNetwork } from "@/schemas/api/agents";
import type { ExposedLiteNetwork, LiteNetworkSummary } from "@/schemas/api/lite";
import type { ExposedNetwork } from "@/schemas/entities/tnn";
import type { CommanderPayload, PublicAgent } from "@/schemas/entities/agent";
import type { PublicDuel, PublicSeries } from "@/schemas/entities/duel";
import type { DrawerView } from "@/store/types";

// Handlers apply an outcome to the store: no I/O, no decisions beyond the mapping itself.

/** The message a failed agents / feed call shows. */
export function agentsErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "network_error") return "Can't reach the server. Check your connection and try again.";
    if (error.status === 401) return "Your session expired. Sign in again.";
    if (error.status === 403 && error.code === "csrf_failed") return "Your session expired. Reload the page and try again.";
    if (error.status < 500) return error.issues[0]?.message ?? error.message;
  }
  return "Something went wrong. Try again.";
}

// --- $agents -----------------------------------------------------------------------------------

export function handleAgentsLoading(): void {
  batch(() => {
    const state = $agents.getValue();
    state.status = "loading";
    state.error = null;
  });
}

export function handleAgentsLoaded(list: PublicAgent[]): void {
  batch(() => {
    const state = $agents.getValue();
    state.list = list;
    state.status = "ready";
    state.error = null;
  });
}

/** #767: the person's saves from /training an agent can play. */
export function handleAgentLiteNetworks(networks: LiteNetworkSummary[]): void {
  $agents.getValue().liteNetworks = networks;
}

/** #910: the networks shown on /networks, which an agent may play too; #925: and every other player's, for some. */
export function handleAgentSharedNetworks(
  lite: ExposedLiteNetwork[],
  tnn: ExposedNetwork[],
  others: { lite: OtherLiteNetwork[]; tnn: OtherTnnNetwork[] } = { lite: [], tnn: [] },
): void {
  batch(() => {
    const state = $agents.getValue();
    state.shared = { lite, tnn };
    state.others = others;
  });
}

export function handleAgentsFailed(error: unknown): void {
  batch(() => {
    const state = $agents.getValue();
    state.status = "error";
    state.error = agentsErrorMessage(error);
  });
}

export function handleAgentFormStarted(): void {
  batch(() => {
    const state = $agents.getValue();
    state.saving = true;
    state.formError = null;
  });
}

export function handleAgentFormFailed(error: unknown): void {
  batch(() => {
    const state = $agents.getValue();
    state.saving = false;
    state.formError = agentsErrorMessage(error);
  });
}

/** A created or changed agent: replaces its row (or adds it), here and in the feed's header. */
export function handleAgentSaved(agent: PublicAgent): void {
  batch(() => {
    const state = $agents.getValue();
    const index = state.list.findIndex((item) => item.id === agent.id);
    if (index >= 0) state.list.splice(index, 1, agent);
    else state.list.push(agent);
    state.saving = false;
    state.formError = null;
    const play = $play.getValue();
    if (play.agentId === agent.id) play.agent = agent;
  });
}

export function handleAgentRemoved(id: string): void {
  batch(() => {
    const state = $agents.getValue();
    const index = state.list.findIndex((item) => item.id === id);
    if (index >= 0) state.list.splice(index, 1);
  });
}

export function handleAgentBusy(id: string, busy: boolean): void {
  const state = $agents.getValue();
  const index = state.busyIds.indexOf(id);
  if (busy && index < 0) state.busyIds.push(id);
  if (!busy && index >= 0) state.busyIds.splice(index, 1);
}

export function handleAgentActionFailed(error: unknown): void {
  $agents.getValue().error = agentsErrorMessage(error);
}

/** #442: the doctrine editor opens on an agent, its text on the way. */
export function handleDoctrineOpening(agentId: string): void {
  $agents.getValue().doctrine = { agentId, status: "loading", saved: null, saving: false, error: null };
}

/** The agent's doctrine as saved (null: the built-in one); ignored when the editor moved on meanwhile. */
export function handleDoctrineLoaded(agentId: string, saved: string | null): void {
  batch(() => {
    const editor = $agents.getValue().doctrine;
    if (editor?.agentId !== agentId) return;
    editor.status = "ready";
    editor.saved = saved;
    editor.saving = false;
    editor.error = null;
  });
}

export function handleDoctrineSaving(agentId: string): void {
  batch(() => {
    const editor = $agents.getValue().doctrine;
    if (editor?.agentId !== agentId) return;
    editor.saving = true;
    editor.error = null;
  });
}

export function handleDoctrineFailed(agentId: string, error: unknown): void {
  batch(() => {
    const editor = $agents.getValue().doctrine;
    if (editor?.agentId !== agentId) return;
    if (editor.status === "loading") editor.status = "error";
    editor.saving = false;
    editor.error = agentsErrorMessage(error);
  });
}

export function handleDoctrineClosed(): void {
  $agents.getValue().doctrine = null;
}

// --- $agents.duels: agent duels ----------------------------------------------------------------------

export function handleDuelsLoading(): void {
  batch(() => {
    const duels = $agents.getValue().duels;
    duels.status = "loading";
    duels.error = null;
  });
}

export function handleDuelsLoaded(list: PublicDuel[], series: PublicSeries[] = []): void {
  batch(() => {
    const duels = $agents.getValue().duels;
    duels.list = list;
    duels.series = series;
    duels.status = "ready";
    duels.error = null;
  });
}

export function handleDuelsFailed(error: unknown): void {
  batch(() => {
    const duels = $agents.getValue().duels;
    duels.status = "error";
    duels.error = agentsErrorMessage(error);
  });
}

export function handleDuelStarting(): void {
  batch(() => {
    const duels = $agents.getValue().duels;
    duels.saving = true;
    duels.formError = null;
  });
}

/** A duel asked for: first in the list (newest first). */
export function handleDuelCreated(duel: PublicDuel): void {
  batch(() => {
    const duels = $agents.getValue().duels;
    duels.list.unshift(duel);
    duels.saving = false;
    duels.formError = null;
  });
}

export function handleDuelFailed(error: unknown): void {
  batch(() => {
    const duels = $agents.getValue().duels;
    duels.saving = false;
    duels.formError = agentsErrorMessage(error);
  });
}

// --- $play -------------------------------------------------------------------------------------

/** The most decisions the drawer keeps (the oldest go first). */
export const MAX_FEED_DECISIONS = 300;

export function handleAgentSelected(agentId: string | null): void {
  batch(() => {
    const play = $play.getValue();
    if (play.agentId === agentId) return;
    play.agentId = agentId;
    play.agent = $agents.getValue().list.find((agent) => agent.id === agentId) ?? null;
    play.battle = null;
    play.decisions = [];
    play.feedStatus = agentId ? "loading" : "idle";
    play.feedError = null;
    play.payload = null;
  });
}

/**
 * A feed answer: the agent and its latest battle, and decisions after the last one held (or the last ones).
 * A different battle than the one shown replaces the list; the same battle appends what's new.
 */
export function handleFeedLoaded(feed: AgentFeedResponse): void {
  batch(() => {
    const play = $play.getValue();
    if (play.agentId !== feed.agent.id) return;
    play.agent = feed.agent;
    const sameBattle = play.battle !== null && feed.battle !== null && play.battle.id === feed.battle.id;
    play.battle = feed.battle;
    if (!sameBattle) {
      play.decisions = feed.decisions.slice(-MAX_FEED_DECISIONS);
    } else if (feed.decisions.length) {
      const known = new Set(play.decisions.map((decision) => decision.id));
      const fresh = feed.decisions.filter((decision) => !known.has(decision.id));
      if (fresh.length) {
        play.decisions.push(...fresh);
        const excess = play.decisions.length - MAX_FEED_DECISIONS;
        if (excess > 0) play.decisions.splice(0, excess);
      }
    }
    play.feedStatus = "ready";
    play.feedError = null;
  });
}

export function handleFeedFailed(error: unknown): void {
  batch(() => {
    const play = $play.getValue();
    play.feedStatus = "error";
    play.feedError = agentsErrorMessage(error);
  });
}

export function handleDrawerToggled(open: boolean): void {
  $play.getValue().drawerOpen = open;
}

/** #454: a decision's payload asked for: shown as loading (another one open is replaced) */
export function handlePayloadOpened(decisionId: number): void {
  $play.getValue().payload = { decisionId, status: "loading", data: null, error: null };
}

/** A late answer for a payload no longer open is dropped. */
export function handlePayloadLoaded(decisionId: number, data: CommanderPayload | null): void {
  batch(() => {
    const payload = $play.getValue().payload;
    if (payload?.decisionId !== decisionId) return;
    payload.status = "ready";
    payload.data = data;
  });
}

export function handlePayloadFailed(decisionId: number, error: unknown): void {
  batch(() => {
    const payload = $play.getValue().payload;
    if (payload?.decisionId !== decisionId) return;
    payload.status = "error";
    payload.error = agentsErrorMessage(error);
  });
}

export function handlePayloadClosed(): void {
  $play.getValue().payload = null;
}

export function handleDrawerView(view: DrawerView): void {
  $play.getValue().drawerView = view;
}
