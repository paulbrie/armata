import { $auth } from "@/store/subjects";
import {
  handleAuthFailed,
  handleLeaving,
  handleSessionLoading,
  handleSignedIn,
  handleSignedOut,
} from "@/store/handlers/auth";
import { authApiClient } from "@/services/client/auth-api-client";
import { ApiError } from "@/services/client/base-api-client";
import { safeRedirectPath } from "@/schemas/validators/redirect";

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
    const { user, superAdmin, impersonator } = await authApiClient.me();
    handleSignedIn(user, { superAdmin, impersonator });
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

/**
 * #441: a super admin stops viewing the app as someone else. Every store holds that account's things, so `navigate`
 * should load the page afresh (the component passes a full navigation), back to the Users page.
 */
export async function stopViewingAs(options: { navigate: Navigate }): Promise<void> {
  if ($auth.getValue().leaving) return;
  handleLeaving(true);
  try {
    await authApiClient.stopImpersonating();
  } catch (error) {
    handleLeaving(false, error);
    return;
  }
  options.navigate("/admin/users");
}
