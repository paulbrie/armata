import { $console } from "@/store/subjects";
import {
  handleApiCallFinished,
  handleApiCallSelected,
  handleApiCallStarted,
  handleConsoleCleared,
  handleConsoleFilterChanged,
  handleConsoleToggled,
} from "@/store/handlers/console";
import { onApiCall } from "@/services/client/api-call-events";
import { publicEnv } from "@/lib/public-env";
import type { ApiCallEntry } from "@/store/types";

/**
 * Starts recording every API call into $console (calls made before this ran are replayed). Returns the
 * function that stops it: the console component calls this in an effect.
 */
export function startApiConsole(): () => void {
  return onApiCall((event) => {
    if (event.type === "start") handleApiCallStarted(event);
    else handleApiCallFinished(event);
  });
}

export function toggleApiConsole(open = !$console.getValue().open): void {
  if ($console.getValue().open !== open) handleConsoleToggled(open);
}

export function clearApiConsole(): void {
  handleConsoleCleared();
}

/** Expands a call's details; selecting the expanded one collapses it. */
export function selectApiCall(id: string): void {
  handleApiCallSelected($console.getValue().selectedId === id ? null : id);
}

export function filterApiConsole(filter: string): void {
  handleConsoleFilterChanged(filter);
}

/** The path as the app names it (without the base path), for display. */
export function apiCallPath(url: string, basePath: string = publicEnv.basePath): string {
  return basePath && url.startsWith(`${basePath}/`) ? url.slice(basePath.length) : url;
}

/** The entries matching the filter (method, path or status; case-insensitive), newest first. */
export function visibleApiCalls(entries: readonly ApiCallEntry[], filter: string): ApiCallEntry[] {
  const needle = filter.trim().toLowerCase();
  const matching = needle
    ? entries.filter((entry) =>
        `${entry.method} ${apiCallPath(entry.url)} ${entry.status ?? "pending"} ${entry.errorCode ?? ""}`
          .toLowerCase()
          .includes(needle),
      )
    : [...entries];
  return matching.reverse();
}
