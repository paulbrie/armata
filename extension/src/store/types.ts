import type { AgentMessage, DecisionEntry, PublicAgent, PublicBattle } from "@/schemas/entities/agent";

export type Side = "left" | "right";

/** The panel's views: the chat, every order the AI sent this battle, its general instructions. */
export type PanelTab = "chat" | "orders" | "general";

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
  agents: PublicAgent[];
  agentId: string | null;
  agent: PublicAgent | null;
  battle: PublicBattle | null;
  /** the selected agent's latest decision */
  latest: DecisionEntry | null;
  /** its battle's decisions, oldest first (the last MAX_DECISIONS): the Orders tab */
  decisions: DecisionEntry[];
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
  agentId: string | null;
  tab: PanelTab;
}
