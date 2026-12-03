import type { PublicUser } from "@/schemas/entities/user";
import type { DecisionEntry, PublicAgent, PublicBattle } from "@/schemas/entities/agent";

/** "unknown" until the first /api/auth/me answer; "loading" while one is in flight. */
export type AuthStatus = "unknown" | "loading" | "authenticated" | "anonymous";

export interface AuthState {
  status: AuthStatus;
  user: PublicUser | null;
  /** the login form is being submitted */
  submitting: boolean;
  /** a message to show (failed login, failed logout), cleared by the next attempt */
  error: string | null;
}

export type LoadStatus = "idle" | "loading" | "ready" | "error";

/** The user's Armata AIs (the /agents page, and the picker beside the game). */
export interface AgentsState {
  list: PublicAgent[];
  status: LoadStatus;
  error: string | null;
  /** the connect form is being submitted */
  saving: boolean;
  formError: string | null;
  /** agents with a change in flight (enable, disable, remove) */
  busyIds: string[];
}

/** The pages of the game the iframe can show. */
export type GamePage = "home" | "developer";

/** /play: the game in its iframe, and the selected agent's decision feed in the drawer. */
export interface PlayState {
  agentId: string | null;
  agent: PublicAgent | null;
  battle: PublicBattle | null;
  /** the battle's decisions, oldest first */
  decisions: DecisionEntry[];
  feedStatus: LoadStatus;
  feedError: string | null;
  drawerOpen: boolean;
  gamePage: GamePage;
}
