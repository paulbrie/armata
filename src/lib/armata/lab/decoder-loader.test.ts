import { describe, expect, it, vi } from "vitest";
import { loadDecoderModules } from "./decoder-loader";

/** the smallest WebAssembly module there is: what the fake servers hand out */
const EMPTY_WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
const frames = (which: string, broken = false) => ({
  which,
  initSync: vi.fn(() => {
    if (broken) throw new Error("not this build's");
    return { memory: new WebAssembly.Memory({ initial: 1 }) };
  }),
});
const HERE = "https://app.test/base/lab/lite-worker.js";
const server = (digest: string | null) =>
  vi.fn(async (url: string | URL) => {
    const href = String(url);
    if (href === "https://app.test/base/api/public/decoder") return Response.json({ digest });
    if (href.endsWith("frame_reader_bg.wasm")) return new Response(EMPTY_WASM);
    return new Response("", { status: 404 });
  }) as unknown as typeof fetch;

describe("a battle worker's decoder (#945: armata.game's current one, as the server keeps it)", () => {
  it("loads and starts the server's current version, beside the app's API", async () => {
    const live = frames("live");
    const load = vi.fn(async (url: string) => (url.endsWith("frame_reader.js") ? live : { which: "live views" }));
    const loaded = await loadDecoderModules({ frames: frames("bundled") as never, views: {} as never }, HERE, server("0123456789abcdef"), load);
    expect(loaded.source).toBe("live");
    expect(load).toHaveBeenCalledWith("https://app.test/base/api/public/decoder/0123456789abcdef/frame_reader.js");
    expect(load).toHaveBeenCalledWith("https://app.test/base/api/public/decoder/0123456789abcdef/observation.ts");
    expect(live.initSync).toHaveBeenCalledTimes(1);
    expect(loaded.memory).toBeInstanceOf(WebAssembly.Memory);
  });

  it("keeps the bundled one when the server has none, its files can't be had, or its version doesn't start", async () => {
    const bundled = frames("bundled");
    expect(await loadDecoderModules({ frames: bundled as never, views: {} as never }, HERE, server(null), vi.fn())).toMatchObject({ source: "bundled", frames: { which: "bundled" } });
    const failing = vi.fn(async () => {
      throw new Error("not a module");
    });
    expect(await loadDecoderModules({ frames: bundled as never, views: {} as never }, HERE, server("0123456789abcdef"), failing)).toMatchObject({ source: "bundled" });
    const broken = frames("live", true);
    const loadBroken = vi.fn(async (url: string) => (url.endsWith("frame_reader.js") ? broken : {}));
    expect(await loadDecoderModules({ frames: bundled as never, views: {} as never }, HERE, server("0123456789abcdef"), loadBroken)).toMatchObject({ source: "bundled" });
    expect(broken.initSync).toHaveBeenCalled();
  });
});
