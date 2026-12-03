import { batch } from "subjecto";
import { $tokens } from "@/store/subjects";
import { agentsErrorMessage } from "@/store/handlers/agents";
import type { PublicApiToken } from "@/schemas/entities/api-token";

// $tokens: the browser-extension tokens on the Agents page. No I/O here.

export function handleTokensLoading(): void {
  batch(() => {
    const state = $tokens.getValue();
    state.status = "loading";
    state.error = null;
  });
}

export function handleTokensLoaded(list: PublicApiToken[]): void {
  batch(() => {
    const state = $tokens.getValue();
    state.list = list;
    state.status = "ready";
    state.error = null;
  });
}

export function handleTokensFailed(error: unknown): void {
  batch(() => {
    const state = $tokens.getValue();
    state.status = state.status === "loading" ? "error" : state.status;
    state.creating = false;
    state.error = agentsErrorMessage(error);
  });
}

export function handleTokenCreating(): void {
  batch(() => {
    const state = $tokens.getValue();
    state.creating = true;
    state.error = null;
    state.created = null;
  });
}

/** A new token: listed first, its secret kept to show once. */
export function handleTokenCreated(token: PublicApiToken, secret: string): void {
  batch(() => {
    const state = $tokens.getValue();
    state.list.unshift(token);
    state.creating = false;
    state.created = { id: token.id, secret };
  });
}

export function handleTokenSecretDismissed(): void {
  $tokens.getValue().created = null;
}

export function handleTokenBusy(id: string, busy: boolean): void {
  const state = $tokens.getValue();
  const index = state.busyIds.indexOf(id);
  if (busy && index < 0) state.busyIds.push(id);
  if (!busy && index >= 0) state.busyIds.splice(index, 1);
}

export function handleTokenRevoked(id: string): void {
  batch(() => {
    const state = $tokens.getValue();
    const index = state.list.findIndex((token) => token.id === id);
    if (index >= 0) state.list.splice(index, 1);
    if (state.created?.id === id) state.created = null;
  });
}
