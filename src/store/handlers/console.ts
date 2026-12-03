import { batch } from "subjecto";
import { $console } from "@/store/subjects";
import type { ApiCallFinished, ApiCallStarted } from "@/services/client/api-call-events";

// Handlers apply an outcome to the store: no I/O, no decisions beyond the mapping itself.

/** How many calls the console keeps (the oldest go first). */
export const MAX_CONSOLE_ENTRIES = 200;

export function handleApiCallStarted(event: ApiCallStarted): void {
  batch(() => {
    const state = $console.getValue();
    state.entries.push({
      id: event.id,
      method: event.method,
      url: event.url,
      startedAt: event.startedAt,
      state: "pending",
      status: null,
      durationMs: null,
      errorCode: null,
      errorMessage: null,
      requestBody: event.requestBody,
      responseBody: null,
    });
    const overflow = state.entries.length - MAX_CONSOLE_ENTRIES;
    if (overflow > 0) {
      const dropped = state.entries.splice(0, overflow);
      if (dropped.some((entry) => entry.id === state.selectedId)) state.selectedId = null;
    }
  });
}

export function handleApiCallFinished(event: ApiCallFinished): void {
  const state = $console.getValue();
  const index = state.entries.findIndex((item) => item.id === event.id);
  if (index < 0) return; // cleared (or dropped) while in flight
  // replaced, not mutated in place: the entries array and the row both get new references
  state.entries.splice(index, 1, {
    ...state.entries[index],
    state: event.ok ? "ok" : "error",
    status: event.status,
    durationMs: event.durationMs,
    responseBody: event.responseBody,
    errorCode: event.error?.code ?? null,
    errorMessage: event.error?.message ?? null,
  });
}

export function handleConsoleToggled(open: boolean): void {
  $console.getValue().open = open;
}

export function handleConsoleCleared(): void {
  batch(() => {
    const state = $console.getValue();
    state.entries = [];
    state.selectedId = null;
  });
}

export function handleApiCallSelected(id: string | null): void {
  $console.getValue().selectedId = id;
}

export function handleConsoleFilterChanged(filter: string): void {
  $console.getValue().filter = filter;
}
