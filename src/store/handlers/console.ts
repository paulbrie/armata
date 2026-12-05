import { $console } from "@/store/subjects";
import type { ApiCallFinished, ApiCallStarted } from "@/services/client/api-call-events";
import type { ApiCallEntry, ConsoleState, ConsoleSummary } from "@/store/types";

// Handlers apply an outcome to the store: no I/O, no decisions beyond the mapping itself. $console is a plain
// Subject: each handler replaces the state (the entries array and a changed row get new references).

/** How many calls the console keeps (the oldest go first). */
export const MAX_CONSOLE_ENTRIES = 200;

const update = (patch: Partial<ConsoleState>) => $console.next({ ...$console.getValue(), ...patch });

export function handleApiCallStarted(event: ApiCallStarted): void {
  const state = $console.getValue();
  const entry: ApiCallEntry = {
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
  };
  const entries = [...state.entries, entry];
  const dropped = entries.splice(0, Math.max(0, entries.length - MAX_CONSOLE_ENTRIES));
  const summary: ConsoleSummary = { ...state.summary, count: entries.length, pending: state.summary.pending + 1, last: entry };
  for (const old of dropped) {
    if (old.state === "pending") summary.pending -= 1;
    if (old.state === "error") summary.errors -= 1;
  }
  update({
    entries,
    summary,
    selectedId: dropped.some((old) => old.id === state.selectedId) ? null : state.selectedId,
  });
}

export function handleApiCallFinished(event: ApiCallFinished): void {
  const state = $console.getValue();
  // the newest first: most calls end soon after they start
  const index = state.entries.findLastIndex((item) => item.id === event.id);
  if (index < 0) return; // cleared (or dropped) while in flight
  const before = state.entries[index]!;
  const after: ApiCallEntry = {
    ...before,
    state: event.ok ? "ok" : "error",
    status: event.status,
    durationMs: event.durationMs,
    responseBody: event.responseBody,
    errorCode: event.error?.code ?? null,
    errorMessage: event.error?.message ?? null,
  };
  const entries = state.entries.with(index, after);
  const summary: ConsoleSummary = {
    ...state.summary,
    pending: state.summary.pending - (before.state === "pending" ? 1 : 0),
    errors: state.summary.errors + (after.state === "error" ? 1 : 0),
    last: state.summary.last?.id === after.id ? after : state.summary.last,
  };
  update({ entries, summary });
}

export function handleConsoleToggled(open: boolean): void {
  update({ open });
}

export function handleConsoleCleared(): void {
  update({ entries: [], summary: { count: 0, errors: 0, pending: 0, last: null }, selectedId: null });
}

export function handleApiCallSelected(id: string | null): void {
  update({ selectedId: id });
}

export function handleConsoleFilterChanged(filter: string): void {
  update({ filter });
}
