import { peerLogApiClient } from "@/services/client/peer-log-api-client";
import { handlePeerLogFailed, handlePeerLogLoaded, handlePeerLogLoading } from "@/store/handlers/peer-log";

/** #945: how often the owner's page reads the threads again. */
export const PEER_LOG_POLL_MS = 20_000;

let timer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;
let inFlight = false;

export async function loadPeerLog(): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  handlePeerLogLoading();
  try {
    handlePeerLogLoaded((await peerLogApiClient.threads()).threads);
  } catch (error) {
    handlePeerLogFailed(error);
  } finally {
    inFlight = false;
  }
}

/** Reads them now and every PEER_LOG_POLL_MS while the page is shown, until `stopPeerLog()`. */
export async function watchPeerLog(): Promise<void> {
  stopPeerLog();
  // (this watch's own chain: a poll still in flight from an earlier watch stops at its end)
  const mine = ++generation;
  const again = () => {
    timer = setTimeout(async () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") await loadPeerLog();
      if (timer !== null && mine === generation) again();
    }, PEER_LOG_POLL_MS);
  };
  again();
  await loadPeerLog();
}

export function stopPeerLog(): void {
  generation += 1;
  if (timer) clearTimeout(timer);
  timer = null;
}
