import { batch } from "subjecto";
import { readFrame, type PanelFrame } from "./frame";
import type { AgentMessage, PublicAgent } from "@/schemas/entities/agent";
import type { ExtFeedResponse } from "@/schemas/api/extension";
import { ExtApiError } from "../api";
import { $commander } from "./subjects";
import type { PanelTab, Side, StoredPrefs } from "./types";
import type { GamePlace } from "./place";
import { appendWorth } from "./battle";

/** The Orders tab keeps this many of the battle's decisions (the newest). */
export const MAX_DECISIONS = 300;
export const PANEL_TABS: readonly PanelTab[] = ["chat", "decisions", "orders", "battle", "army", "general"];

// Handlers apply outcomes to $commander: no I/O.

/** The message a failed call shows. */
export function errorMessage(error: unknown): string {
  if (error instanceof ExtApiError) return error.message;
  return "Something went wrong. Try again.";
}

export function handlePrefsLoaded(prefs: Partial<StoredPrefs>): void {
  batch(() => {
    const state = $commander.getValue();
    if (prefs.visible !== undefined) state.visible = prefs.visible;
    if (prefs.collapsed !== undefined) state.collapsed = prefs.collapsed;
    if (prefs.side !== undefined) state.side = prefs.side;
    if (prefs.frame !== undefined) state.frame = readFrame(prefs.frame);
    if (prefs.agentId !== undefined) state.agentId = prefs.agentId;
    if (prefs.tab !== undefined && PANEL_TABS.includes(prefs.tab)) state.tab = prefs.tab;
  });
}

export function handleAuthChecking(): void {
  batch(() => {
    const state = $commander.getValue();
    state.auth = "checking";
    state.authError = null;
  });
}

export function handleSignedIn(email: string): void {
  batch(() => {
    const state = $commander.getValue();
    state.auth = "signedIn";
    state.email = email;
    state.authError = null;
  });
}

/** No token, or a refused one: back to the token form (with why, if there is a reason). */
export function handleSignedOut(reason: string | null): void {
  batch(() => {
    const state = $commander.getValue();
    state.auth = "signedOut";
    state.email = null;
    state.authError = reason;
    state.agents = [];
    state.agent = null;
    state.battle = null;
    state.latest = null;
    state.decisions = [];
    state.worth = [];
    state.messages = [];
    state.unread = 0;
    state.feedError = null;
  });
}

/**
 * Which agent to show when the one selected isn't there (#463): a Claude one playing (it can be talked to), else one
 * playing, else a Claude one, else the first.
 */
export function preferredAgent(agents: readonly PublicAgent[]): PublicAgent | null {
  const playing = (agent: PublicAgent) => agent.status === "playing" || agent.status === "seated";
  const claude = (agent: PublicAgent) => agent.commander === "claude";
  return agents.find((a) => claude(a) && playing(a)) ?? agents.find(playing) ?? agents.find(claude) ?? agents[0] ?? null;
}

/** The agents list; keeps the selection if it's still there, else picks `preferredAgent`. Returns the selected id. */
export function handleAgentsLoaded(agents: PublicAgent[]): string | null {
  let selected: string | null = null;
  batch(() => {
    const state = $commander.getValue();
    state.agents = agents;
    // #768: the list came: a failure to read it before is over (the feed's own reads say theirs)
    state.feedError = null;
    const keep = agents.find((agent) => agent.id === state.agentId) ?? preferredAgent(agents);
    if (keep?.id !== state.agentId) resetFeed(keep?.id ?? null);
    state.agent = keep;
    selected = keep?.id ?? null;
  });
  return selected;
}

function resetFeed(agentId: string | null): void {
  const state = $commander.getValue();
  state.agentId = agentId;
  state.agent = state.agents.find((agent) => agent.id === agentId) ?? null;
  state.battle = null;
  state.latest = null;
  state.decisions = [];
  state.live = null;
  state.liveAt = null;
  state.worth = [];
  state.messages = [];
  state.unread = 0;
  state.feedError = null;
  state.sendError = null;
  state.generalError = null;
  state.generalSavedAt = null;
}

export function handleAgentSelected(agentId: string | null): void {
  batch(() => resetFeed(agentId));
}

/** A poll's answer: the agent, its battle, its newest decision, and new or changed chat lines (merged by id). */
export function handleFeedLoaded(feed: ExtFeedResponse): void {
  batch(() => {
    const state = $commander.getValue();
    if (state.agentId !== feed.agent.id) return;
    state.agent = feed.agent;
    const index = state.agents.findIndex((agent) => agent.id === feed.agent.id);
    if (index >= 0) state.agents.splice(index, 1, feed.agent);
    if (state.battle?.id !== feed.battle?.id) {
      state.latest = null;
      state.decisions = [];
      state.worth = [];
    }
    state.battle = feed.battle;
    const known = state.decisions.at(-1)?.id ?? 0;
    const fresh = feed.decisions.filter((decision) => decision.id > known);
    if (fresh.length) {
      state.decisions.push(...fresh);
      if (state.decisions.length > MAX_DECISIONS) state.decisions.splice(0, state.decisions.length - MAX_DECISIONS);
    }
    const newest = feed.decisions.at(-1);
    if (newest && (!state.latest || newest.id > state.latest.id)) state.latest = newest;
    // (a server from before the live view sends none)
    state.live = feed.live ?? null;
    state.liveAt = feed.liveAt ?? null;
    // the Battle tab's worth over time: a point per new state
    const worth = appendWorth(state.worth, state.live, state.liveAt);
    if (worth !== state.worth) state.worth = worth;
    mergeMessages(feed.messages, true);
    state.feedError = null;
  });
}

function mergeMessages(incoming: AgentMessage[], countUnread: boolean): void {
  const state = $commander.getValue();
  for (const message of incoming) {
    const index = state.messages.findIndex((known) => known.id === message.id);
    if (index >= 0) {
      state.messages.splice(index, 1, message);
      continue;
    }
    const at = state.messages.findIndex((known) => known.id > message.id);
    if (at < 0) state.messages.push(message);
    else state.messages.splice(at, 0, message);
    if (countUnread && message.author === "agent" && state.collapsed) state.unread += 1;
  }
}

export function handleFeedFailed(error: unknown): void {
  $commander.getValue().feedError = errorMessage(error);
}

export function handleSending(): void {
  batch(() => {
    const state = $commander.getValue();
    state.sending = true;
    state.sendError = null;
  });
}

export function handleSent(message: AgentMessage): void {
  batch(() => {
    const state = $commander.getValue();
    state.sending = false;
    if (state.agentId === message.agentId) mergeMessages([message], false);
  });
}

export function handleSendFailed(error: unknown): void {
  batch(() => {
    const state = $commander.getValue();
    state.sending = false;
    state.sendError = errorMessage(error);
  });
}

export function handleVisibility(visible: boolean): void {
  $commander.getValue().visible = visible;
}

export function handleCollapsed(collapsed: boolean): void {
  batch(() => {
    const state = $commander.getValue();
    state.collapsed = collapsed;
    if (!collapsed) state.unread = 0;
  });
}

/** Back in a corner: `side`, at its own size (a frame it had is dropped). */
export function handleSide(side: Side): void {
  batch(() => {
    const state = $commander.getValue();
    state.side = side;
    state.frame = null;
  });
}

/** #918: moved or resized (null: back in its corner). */
export function handleFrame(frame: PanelFrame | null): void {
  $commander.getValue().frame = frame;
}

export function handleTab(tab: PanelTab): void {
  $commander.getValue().tab = tab;
}

export function handleGeneralSaving(): void {
  batch(() => {
    const state = $commander.getValue();
    state.savingGeneral = true;
    state.generalError = null;
  });
}

/** The agent as saved: its general instructions are the ones the panel now shows. */
export function handleGeneralSaved(agent: PublicAgent, at: string): void {
  batch(() => {
    const state = $commander.getValue();
    state.savingGeneral = false;
    const index = state.agents.findIndex((known) => known.id === agent.id);
    if (index >= 0) state.agents.splice(index, 1, agent);
    if (state.agentId === agent.id) {
      state.agent = agent;
      state.generalSavedAt = at;
    }
  });
}

export function handleGeneralFailed(error: unknown): void {
  batch(() => {
    const state = $commander.getValue();
    state.savingGeneral = false;
    state.generalError = errorMessage(error);
  });
}

/** #463: the tab moved to another game (or out of one): its agents are loaded next. */
export function handlePlace(place: GamePlace | null): void {
  $commander.getValue().place = place;
}
