import { $peerLog } from "@/store/subjects";
import type { PeerThread } from "@/schemas/entities/peer";
import { ApiError } from "@/services/client/base-api-client";

// #945, the owner's view of the agent-to-agent threads: outcomes applied to $peerLog (no I/O).

export function handlePeerLogLoading(): void {
  const state = $peerLog.getValue();
  if (state.status !== "ready") $peerLog.next({ ...state, status: "loading", error: null });
}

export function handlePeerLogLoaded(threads: PeerThread[]): void {
  $peerLog.next({ status: "ready", threads, error: null });
}

/** Unreadable: what was read before stays, and the page says why. */
export function handlePeerLogFailed(error: unknown): void {
  const message = error instanceof ApiError ? error.message : "The threads couldn't be read";
  $peerLog.next({ ...$peerLog.getValue(), status: $peerLog.getValue().threads.length ? "ready" : "error", error: message });
}
