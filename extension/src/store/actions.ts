import { ApiTokenSecretSchema } from "@/schemas/entities/api-token";
import type { AgentMessage } from "@/schemas/entities/agent";
import { ExtApiError, type ExtApi } from "../api";
import { TOKEN_KEY } from "../messages";
import { $commander } from "./subjects";
import {
  errorMessage,
  handleAgentSelected,
  handleAgentsLoaded,
  handleAuthChecking,
  handleCollapsed,
  handleFeedFailed,
  handleFeedLoaded,
  handleFrame,
  handleGeneralFailed,
  handleGeneralSaved,
  handleGeneralSaving,
  handlePlace,
  handlePrefsLoaded,
  handleSendFailed,
  handleSending,
  handleSent,
  handleSide,
  handleSignedIn,
  handleSignedOut,
  handleTab,
  handleVisibility,
} from "./handlers";
import type { PanelTab, StoredPrefs } from "./types";
import { samePlace, type GamePlace } from "./place";
import type { PanelFrame } from "./frame";

/** How often the panel asks for what's new while it's shown and the tab visible. */
export const POLL_MS = 2000;
/** #463: in a game, the agents in it are asked again every this many polls (an AI is seated a while after the room opens) */
export const AGENTS_EVERY_POLLS = 3;
export const PREFS_KEY = "prefs";

/** chrome.storage.local, or a map in tests. */
export interface Storage {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

let deps: { api: ExtApi; storage: Storage } | null = null;
/** the toolbar icon asked for the panel: the stored prefs (hidden, folded) don't put it away again */
let shownByIcon = false;
/** the stored prefs were read (before that, saving would overwrite them with the defaults) */
let prefsLoaded = false;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let inFlight = false;

/** Wires the API and storage in (content.tsx; tests with stubs). */
export function configureCommander(next: { api: ExtApi; storage: Storage }): void {
  deps = next;
}

function need() {
  if (!deps) throw new Error("configureCommander() first");
  return deps;
}

async function savePrefs(): Promise<void> {
  const { visible, collapsed, side, frame, agentId, tab } = $commander.getValue();
  const prefs: StoredPrefs = { visible, collapsed, side, frame, agentId, tab };
  await need().storage.set(PREFS_KEY, prefs).catch(() => {});
}

/**
 * Where the next poll's chat starts: before the oldest of our lines no decision has read yet (so its "seen"
 * comes back), else after the last line held. Null: the latest lines.
 */
export function chatCursor(messages: readonly AgentMessage[]): number | null {
  const unread = messages.filter((message) => message.author === "user" && message.decisionId === null);
  if (unread.length) return Math.min(...unread.map((message) => message.id)) - 1;
  return messages.at(-1)?.id ?? null;
}

/** Page load: the panel's prefs, then the stored token (if any) is checked. */
export async function bootCommander(): Promise<void> {
  const { storage } = need();
  const prefs = await storage.get(PREFS_KEY).catch(() => null);
  if (prefs && typeof prefs === "object") {
    handlePrefsLoaded(shownByIcon ? { ...(prefs as Partial<StoredPrefs>), visible: true, collapsed: false } : (prefs as Partial<StoredPrefs>));
  }
  prefsLoaded = true;
  if (shownByIcon) await savePrefs();
  const token = await storage.get(TOKEN_KEY).catch(() => null);
  if (typeof token !== "string") {
    handleSignedOut(null);
    return;
  }
  await checkSignIn();
}

/** Asks whose the stored token is; signed in, loads the agents and starts polling. */
export async function checkSignIn(): Promise<void> {
  const { api, storage } = need();
  handleAuthChecking();
  try {
    const { user } = await api.me();
    handleSignedIn(user.email);
  } catch (error) {
    // a refused token is forgotten; an unreachable server keeps it for a retry
    if (error instanceof ExtApiError && error.status === 401) await storage.remove(TOKEN_KEY).catch(() => {});
    handleSignedOut(errorMessage(error));
    return;
  }
  await loadAgents();
  startPolling();
}

/** The token pasted in the panel. Resolves to whether it signed in. */
export async function saveToken(raw: string): Promise<boolean> {
  const token = ApiTokenSecretSchema.safeParse(raw);
  if (!token.success) {
    handleSignedOut(token.error.issues[0]?.message ?? "That isn't an Armata extension token");
    return false;
  }
  await need().storage.set(TOKEN_KEY, token.data);
  await checkSignIn();
  return $commander.getValue().auth === "signedIn";
}

export async function signOut(): Promise<void> {
  stopPolling();
  await need().storage.remove(TOKEN_KEY).catch(() => {});
  handleSignedOut(null);
}

export async function loadAgents(): Promise<void> {
  const place = $commander.getValue().place;
  try {
    const { agents } = await need().api.agents(place);
    // #466: the tab moved to another game (or out of one) while this was asked: that answer is the old place's
    if (!samePlace($commander.getValue().place, place)) return;
    handleAgentsLoaded(agents);
    await savePrefs();
    await refreshFeed();
  } catch (error) {
    // #467: a failure for a place the tab has left isn't this place's (a refused token is: it signs out anywhere)
    const refused = error instanceof ExtApiError && error.status === 401;
    if (!refused && !samePlace($commander.getValue().place, place)) return;
    await failed(error);
  }
}

/**
 * #463: the game the tab shows now (content.tsx reads it off the URL, again as the game navigates). A change shows
 * that game's agents; the same place again does nothing.
 */
export async function setPlace(place: GamePlace | null): Promise<void> {
  if (samePlace($commander.getValue().place, place)) return;
  handlePlace(place);
  if ($commander.getValue().auth === "signedIn") await loadAgents();
}

export async function selectAgent(agentId: string): Promise<void> {
  if ($commander.getValue().agentId === agentId) return;
  handleAgentSelected(agentId);
  await savePrefs();
  await refreshFeed();
}

async function failed(error: unknown): Promise<void> {
  if (error instanceof ExtApiError && error.status === 401) {
    stopPolling();
    await need().storage.remove(TOKEN_KEY).catch(() => {});
    handleSignedOut(errorMessage(error));
    return;
  }
  handleFeedFailed(error);
}

/** One poll: the selected agent's newest decision and its chat since `chatCursor`. */
export async function refreshFeed(): Promise<void> {
  const { agentId, latest, messages, auth } = $commander.getValue();
  if (!agentId || auth !== "signedIn" || inFlight) return;
  inFlight = true;
  try {
    const feed = await need().api.feed(agentId, latest?.id ?? null, chatCursor(messages));
    handleFeedLoaded(feed);
  } catch (error) {
    if (error instanceof ExtApiError && error.status === 404) {
      // the agent was disconnected meanwhile
      handleAgentSelected(null);
      inFlight = false;
      await loadAgents();
      return;
    }
    await failed(error);
  } finally {
    inFlight = false;
  }
}

export function startPolling(): void {
  stopPolling();
  let polls = 0;
  const tick = async () => {
    const { visible, place, agents, feedError } = $commander.getValue();
    if (visible && (typeof document === "undefined" || document.visibilityState === "visible")) {
      // in a game, its agents again now and then (loadAgents refreshes the feed too); #768: the list failed, or none
      // on the game's other pages: at every poll, so the server back (or an AI connected) shows within seconds
      const again = place ? ++polls % AGENTS_EVERY_POLLS === 0 || (agents.length === 0 && feedError !== null) : agents.length === 0;
      if (again) await loadAgents();
      else await refreshFeed();
    }
    pollTimer = setTimeout(() => void tick(), POLL_MS);
  };
  pollTimer = setTimeout(() => void tick(), POLL_MS);
}

export function stopPolling(): void {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
}

/** An instruction to the selected agent. Resolves to whether it was sent (the composer clears then). */
export async function sendInstruction(body: string): Promise<boolean> {
  const { agentId, sending } = $commander.getValue();
  if (!agentId || sending || !body.trim()) return false;
  handleSending();
  try {
    const { message } = await need().api.send(agentId, body);
    handleSent(message);
    return true;
  } catch (error) {
    if (error instanceof ExtApiError && error.status === 401) await failed(error);
    handleSendFailed(error);
    return false;
  }
}

/** The selected agent's general instructions ("" clears them). Resolves to whether they were saved. */
export async function saveGeneralInstructions(text: string): Promise<boolean> {
  const { agentId, savingGeneral } = $commander.getValue();
  if (!agentId || savingGeneral) return false;
  handleGeneralSaving();
  try {
    const { agent } = await need().api.setGeneralInstructions(agentId, text);
    handleGeneralSaved(agent, new Date().toISOString());
    return true;
  } catch (error) {
    if (error instanceof ExtApiError && error.status === 401) await failed(error);
    handleGeneralFailed(error);
    return false;
  }
}

export async function showTab(tab: PanelTab): Promise<void> {
  if ($commander.getValue().tab === tab) return;
  handleTab(tab);
  await savePrefs();
}

/** The icon put the panel into this tab: shown and unfolded, whatever the stored prefs say. */
export async function showPanel(): Promise<void> {
  shownByIcon = true;
  handleCollapsed(false);
  handleVisibility(true);
  void refreshFeed();
  // before the boot read the stored prefs, it saves them itself (merged)
  if (prefsLoaded) await savePrefs();
}

export async function toggleVisible(visible?: boolean): Promise<void> {
  const next = visible ?? !$commander.getValue().visible;
  handleVisibility(next);
  if (next) void refreshFeed();
  await savePrefs();
}

export async function setCollapsed(collapsed: boolean): Promise<void> {
  if ($commander.getValue().collapsed === collapsed) return;
  handleCollapsed(collapsed);
  await savePrefs();
}

/** To the other corner; a panel moved anywhere (#918) goes back to its own corner first, at its own size. */
export async function switchSide(): Promise<void> {
  const { side, frame } = $commander.getValue();
  handleSide(frame ? side : side === "right" ? "left" : "right");
  await savePrefs();
}

/** #918: the panel was moved or resized to `frame` (null: back in its corner); kept across page loads. */
export async function placePanel(frame: PanelFrame | null): Promise<void> {
  handleFrame(frame);
  await savePrefs();
}

/** Tests only. */
export function resetCommanderActions(): void {
  shownByIcon = false;
  prefsLoaded = false;
  stopPolling();
  inFlight = false;
  deps = null;
}
