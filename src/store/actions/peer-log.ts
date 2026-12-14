import { peerLogApiClient } from "@/services/client/peer-log-api-client";
import { handlePeerLogFailed, handlePeerLogLoaded, handlePeerLogLoading } from "@/store/handlers/peer-log";

/** #945: how often the owner's page reads the threads again. */
export const PEER_LOG_POLL_MS = 20_000;

let timer: ReturnType<typeof setTimeout> | null = null;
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
  const again = () => {
    timer = setTimeout(async () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") await loadPeerLog();
      if (timer !== null) again();
    }, PEER_LOG_POLL_MS);
  };
  again();
  await loadPeerLog();
}

export function stopPeerLog(): void {
  if (timer) clearTimeout(timer);
  timer = null;
}
