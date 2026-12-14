import type { FrameReaderModule, ObservationModule } from "@/lib/armata/view-decoder";

/**
 * #945, a battle worker's decoder: armata.game's current one as the server keeps it (`/api/public/decoder`: the
 * engine the worker loads is armata.game's live one, and a decoder of another build refuses its publications), else
 * the one bundled at the deploy (also when the server's loads but doesn't start). `here` is the worker's own URL (it sits in the app's `lab/`, beside the API).
 */
/** how long a worker waits for the server's word on the current decoder before it takes its bundled one */
export const LIVE_DECODER_WAIT_MS = 10_000;

export async function loadDecoderModules(
  bundled: { frames: FrameReaderModule; views: ObservationModule },
  here: string,
  fetcher: typeof fetch = fetch,
  load: (url: string) => Promise<unknown> = (url) => import(/* webpackIgnore: true */ url),
): Promise<{ frames: FrameReaderModule; views: ObservationModule; memory: WebAssembly.Memory; source: "live" | "bundled" }> {
  try {
    const api = new URL("../api/public/decoder", here).href;
    const { digest } = (await (await fetcher(api, { signal: AbortSignal.timeout(LIVE_DECODER_WAIT_MS) })).json()) as { digest?: string | null };
    if (digest) {
      const base = `${api}/${digest}/`;
      const [frames, views, wasm] = await Promise.all([
        load(`${base}frame_reader.js`),
        load(`${base}observation.ts`),
        fetcher(`${base}frame_reader_bg.wasm`).then((response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return response.arrayBuffer();
        }),
      ]);
      // (started here: one that loads but doesn't work is the bundled one's turn too)
      const live = frames as FrameReaderModule;
      const { memory } = live.initSync({ module: await WebAssembly.compile(wasm) });
      return { frames: live, views: views as ObservationModule, memory, source: "live" };
    }
  } catch {
    // the server's copy couldn't be had: the bundled one
  }
  const response = await fetcher(new URL("frame_reader_bg.wasm", here));
  if (!response.ok) throw new Error(`The decoder is missing (HTTP ${response.status}): run npm run lab:build`);
  const { memory } = bundled.frames.initSync({ module: await WebAssembly.compile(await response.arrayBuffer()) });
  return { ...bundled, memory, source: "bundled" };
}
