import { arenaApiClient } from "@/services/client/arena-api-client";
import { handleArenaFailed, handleArenaLoaded } from "@/store/handlers/arena";

/** #945: how often the home page reads the arena's score again (a duel lasts minutes at 8×). */
export const ARENA_POLL_MS = 30_000;

let timer: ReturnType<typeof setTimeout> | null = null;
let inFlight = false;

/** Reads the arena's score (once at a time). A failure keeps the score shown. */
export async function loadArena(): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  try {
    handleArenaLoaded((await arenaApiClient.arena()).series);
  } catch {
    handleArenaFailed();
  } finally {
    inFlight = false;
  }
}

/** Reads it now and every ARENA_POLL_MS while the page shows it, until `stopArena()`. */
export async function watchArena(): Promise<void> {
  stopArena();
  const again = () => {
    timer = setTimeout(async () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") await loadArena();
      if (timer !== null) again();
    }, ARENA_POLL_MS);
  };
  again();
  await loadArena();
}

export function stopArena(): void {
  if (timer) clearTimeout(timer);
  timer = null;
}
