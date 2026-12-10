import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import { LabMapResponseSchema } from "@/schemas/api/tnn";

/**
 * A map loaded from the server for the training's lead (`/api/lab/maps/:seed`), waiting out the server's rate limit
 * (60 a minute per address: a tab just reloaded asks for every training and evaluation map at once, and two computers
 * at home share an address) rather than stopping the training: on 429 it waits the `retry-after` the server gives (or
 * `RETRY_WAIT_S`), up to `RETRIES` times; so does a server away a moment (a deploy: 502–504, no answer at all, or one cut off). Other
 * failures fail at once. Pure (fetch and sleep given): the worker's and a test's.
 */

/** a server away for a moment (a deploy's): asked again */
const AWAY = new Set([502, 503, 504]);

export const RETRIES = 10;
export const RETRY_WAIT_S = 30;

export async function loadMapRetrying(
  url: string,
  fetchFn: (url: string) => Promise<Response>,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<WasmMapSource> {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetchFn(url).catch((error: unknown) => {
      if (attempt >= RETRIES) throw error;
      return null;
    });
    if (response?.ok) {
      // a body cut off or not the map (the server swapped mid-answer): asked again too
      const map = await response
        .json()
        .then((body: unknown) => LabMapResponseSchema.parse(body).map)
        .catch((error: unknown) => {
          if (attempt >= RETRIES) throw error;
          return null;
        });
      if (map) return map;
      await sleep((RETRY_WAIT_S + 1 + attempt) * 1000);
      continue;
    }
    if (!response || ((response.status === 429 || AWAY.has(response.status)) && attempt < RETRIES)) {
      const after = Number(response?.headers.get("retry-after"));
      // a second more than asked, so the window has turned; spread a little, so the tabs don't all come back at once
      await sleep(((Number.isFinite(after) && after > 0 ? after : RETRY_WAIT_S) + 1 + attempt) * 1000);
      continue;
    }
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(body?.error?.message ?? `HTTP ${response.status}`);
  }
}
