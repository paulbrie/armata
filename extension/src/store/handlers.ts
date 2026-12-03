import { batch } from "subjecto";
import type { AgentMessage, PublicAgent } from "@/schemas/entities/agent";
import type { ExtFeedResponse } from "@/schemas/api/extension";
import { ExtApiError } from "../api";
import { $commander } from "./subjects";
import type { Side, StoredPrefs } from "./types";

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
    if (prefs.agentId !== undefined) state.agentId = prefs.agentId;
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
    state.messages = [];
    state.unread = 0;
    state.feedError = null;
  });
}

/** The agents list; keeps the selection if it's still there, else picks the first. Returns the selected id. */
export function handleAgentsLoaded(agents: PublicAgent[]): string | null {
  let selected: string | null = null;
  batch(() => {
    const state = $commander.getValue();
    state.agents = agents;
    const keep = agents.find((agent) => agent.id === state.agentId) ?? agents[0] ?? null;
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
  state.messages = [];
  state.unread = 0;
  state.feedError = null;
  state.sendError = null;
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
    if (state.battle?.id !== feed.battle?.id) state.latest = null;
    state.battle = feed.battle;
    const newest = feed.decisions.at(-1);
    if (newest && (!state.latest || newest.id > state.latest.id)) state.latest = newest;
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

export function handleSide(side: Side): void {
  $commander.getValue().side = side;
}
