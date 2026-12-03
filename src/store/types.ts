import type { PublicUser } from "@/schemas/entities/user";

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
