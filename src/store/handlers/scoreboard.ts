import { $home } from "@/store/subjects";
import type { ScoreboardResponse } from "@/schemas/api/scoreboard";

// #868, the home page's scoreboard: outcomes applied to $home (no I/O).

export function handleScoreboardLoading(): void {
  $home.getValue().scoreboard = { ...$home.getValue().scoreboard, status: "loading" };
}

export function handleScoreboardLoaded(board: ScoreboardResponse): void {
  $home.getValue().scoreboard = { status: "ready", board };
}

/** Unreadable: the board says so (a board read before stays). */
export function handleScoreboardFailed(): void {
  $home.getValue().scoreboard = { ...$home.getValue().scoreboard, status: "failed" };
}
