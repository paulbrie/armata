import type { AgentMessage, DecisionEntry, LiveState, PublicAgent, PublicBattle } from "@/schemas/entities/agent";
import type { GamePlace } from "./place";
import type { WorthPoint } from "./battle";
import type { PanelFrame } from "./frame";

export type Side = "left" | "right";

/**
 * The panel's views: the chat, its decisions (why, #463), every order the AI sent this battle, the battle in figures (the
 * map, the chain of command, the score and the armies over time, spending and losses), its army as it stands (money,
 * units, the enemy, every 2 s), its general instructions.
 */
export type PanelTab = "chat" | "decisions" | "orders" | "battle" | "army" | "general";

/** The Commander panel over the game. */
export interface CommanderState {
  /** "unknown" until the stored token is checked; "signedOut": no token, or a refused one */
  auth: "unknown" | "checking" | "signedIn" | "signedOut";
  email: string | null;
  /** why the token was refused, or why saving it failed */
  authError: string | null;
  /** the panel is shown at all (the toolbar icon toggles it) */
  visible: boolean;
  /** folded down to its pill */
  collapsed: boolean;
  side: Side;
  /** #918: where it was moved and how big it was made; null: in its corner (`side`), at its own size */
  frame: PanelFrame | null;
  /** #463: the game the tab shows (a room, a battle), read off its URL; null on the game's other pages */
  place: GamePlace | null;
  /** the agents in that game (all of the viewer's when there's none) */
  agents: PublicAgent[];
  agentId: string | null;
  agent: PublicAgent | null;
  battle: PublicBattle | null;
  /** the selected agent's latest decision */
  latest: DecisionEntry | null;
  /** its battle's decisions, oldest first (the last MAX_DECISIONS): the Orders tab */
  decisions: DecisionEntry[];
  /** its battle as it stands (the Army tab), and when the agent wrote it (ISO) */
  live: LiveState | null;
  liveAt: string | null;
  /** the armies' worth at each new state of this battle (the Battle tab's chart; reset with the battle) */
  worth: WorthPoint[];
  tab: PanelTab;
  /** the General tab's save */
  savingGeneral: boolean;
  generalError: string | null;
  /** when they were last saved from this panel (ISO), for a "Saved" note */
  generalSavedAt: string | null;
  /** its chat, oldest first */
  messages: AgentMessage[];
  /** the agent's answers that came while the panel was folded */
  unread: number;
  sending: boolean;
  sendError: string | null;
  /** the last poll failed (it keeps trying) */
  feedError: string | null;
}

/** What the panel keeps across page loads (chrome.storage.local). */
export interface StoredPrefs {
  visible: boolean;
  collapsed: boolean;
  side: Side;
  /** #918 (absent in prefs from before) */
  frame?: PanelFrame | null;
  agentId: string | null;
  tab: PanelTab;
}
