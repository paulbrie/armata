import { $home } from "@/store/subjects";
import type { PublicArenaResponse } from "@/schemas/api/agents";

// #945, the home page's arena: outcomes applied to $home (no I/O).

export function handleArenaLoaded(series: PublicArenaResponse["series"]): void {
  $home.getValue().arena = { status: "ready", series };
}

/** Unreadable: a score read before stays. */
export function handleArenaFailed(): void {
  $home.getValue().arena = { ...$home.getValue().arena, status: "failed" };
}
