import { batch } from "subjecto";
import { $auth } from "@/store/subjects";
import { ApiError } from "@/services/client/base-api-client";
import type { PublicUser } from "@/schemas/entities/user";

// Handlers apply an outcome to the store: no I/O, no decisions beyond the mapping itself.

export function handleSessionLoading(): void {
  batch(() => {
    const auth = $auth.getValue();
    auth.status = "loading";
    auth.error = null;
  });
}

export function handleLoginStarted(): void {
  batch(() => {
    const auth = $auth.getValue();
    auth.submitting = true;
    auth.error = null;
  });
}

export function handleSignedIn(user: PublicUser): void {
  batch(() => {
    const auth = $auth.getValue();
    auth.user = user;
    auth.status = "authenticated";
    auth.submitting = false;
    auth.error = null;
  });
}

export function handleSignedOut(): void {
  batch(() => {
    const auth = $auth.getValue();
    auth.user = null;
    auth.status = "anonymous";
    auth.submitting = false;
  });
}

/** The message a failed auth call shows. */
export function authErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "network_error") return "Can't reach the server. Check your connection and try again.";
    if (error.status === 401) return error.message || "Invalid email or password";
    if (error.status === 429) return "Too many attempts. Wait a few minutes and try again.";
    if (error.status === 403 && error.code === "csrf_failed") return "Your session expired. Reload the page and try again.";
    if (error.status < 500) return error.message;
  }
  return "Something went wrong. Try again.";
}

export function handleAuthFailed(error: unknown): void {
  batch(() => {
    const auth = $auth.getValue();
    auth.submitting = false;
    auth.error = authErrorMessage(error);
  });
}

export function handleAuthErrorCleared(): void {
  $auth.getValue().error = null;
}
