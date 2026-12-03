import { $auth } from "@/store/subjects";
import {
  handleAuthErrorCleared,
  handleAuthFailed,
  handleLoginStarted,
  handleSessionLoading,
  handleSignedIn,
  handleSignedOut,
} from "@/store/handlers/auth";
import { authApiClient } from "@/services/client/auth-api-client";
import { ApiError } from "@/services/client/base-api-client";
import { safeRedirectPath } from "@/schemas/validators/redirect";
import type { LoginRequest } from "@/schemas/api/auth";

/** Router navigation (router.replace), injected by the component so actions stay framework-free. */
export type Navigate = (href: string) => void;

/**
 * Loads the current user into $auth. A 401 (session expired since the page loaded) signs out locally
 * and, given `navigate`, sends the user to /login, coming back to `returnTo` afterwards.
 */
export async function loadCurrentUser(options: { navigate?: Navigate; returnTo?: string } = {}): Promise<void> {
  if ($auth.getValue().status === "loading") return;
  handleSessionLoading();
  try {
    const { user } = await authApiClient.me();
    handleSignedIn(user);
  } catch (error) {
    handleSignedOut();
    if (error instanceof ApiError && error.status === 401) {
      const next = safeRedirectPath(options.returnTo);
      options.navigate?.(`/login?next=${encodeURIComponent(next)}`);
      return;
    }
    handleAuthFailed(error);
  }
}

/** Signs in, then goes to `next` (when it's a safe same-app path) or /dashboard. Resolves to whether it worked. */
export async function login(input: LoginRequest, options: { navigate: Navigate; next?: string | null }): Promise<boolean> {
  if ($auth.getValue().submitting) return false;
  handleLoginStarted();
  try {
    const { user } = await authApiClient.login(input);
    handleSignedIn(user);
    options.navigate(safeRedirectPath(options.next));
    return true;
  } catch (error) {
    handleAuthFailed(error);
    return false;
  }
}

/** Signs out on the server, clears the store either way, and goes to /login. */
export async function logout(options: { navigate: Navigate }): Promise<void> {
  try {
    await authApiClient.logout();
  } catch {
    // the cookie may already be gone; the local sign-out below is what the user asked for
  }
  handleSignedOut();
  options.navigate("/login");
}

export function clearAuthError(): void {
  if ($auth.getValue().error) handleAuthErrorCleared();
}
