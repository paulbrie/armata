import { describe, expect, it, vi } from "vitest";
import { loadDecoderModules } from "./decoder-loader";

const bundled = { frames: { which: "bundled frames" }, views: { which: "bundled views" } } as never;
const HERE = "https://app.test/base/lab/lite-worker.js";

describe("a battle worker's decoder (#945: armata.game's current one, as the server keeps it)", () => {
  it("loads the server's current version, beside the app's API", async () => {
    const fetcher = vi.fn(async (url: string | URL) => {
      const href = String(url);
      if (href === "https://app.test/base/api/public/decoder") return Response.json({ digest: "0123456789abcdef" });
      if (href.endsWith("/0123456789abcdef/frame_reader_bg.wasm")) return new Response(new Uint8Array([0, 97, 115, 109]));
      return new Response("", { status: 404 });
    }) as unknown as typeof fetch;
    const load = vi.fn(async (url: string) => ({ from: url }));
    const loaded = await loadDecoderModules(bundled, HERE, fetcher, load);
    expect(loaded.source).toBe("live");
    expect(load).toHaveBeenCalledWith("https://app.test/base/api/public/decoder/0123456789abcdef/frame_reader.js");
    expect(load).toHaveBeenCalledWith("https://app.test/base/api/public/decoder/0123456789abcdef/observation.ts");
    expect(loaded.wasm.byteLength).toBe(4);
  });

  it("keeps the bundled one when the server has none, or its files can't be had", async () => {
    const wasm = new Response(new Uint8Array([1, 2]));
    const none = vi.fn(async (url: string | URL) => (String(url).endsWith("/api/public/decoder") ? Response.json({ digest: null }) : wasm.clone())) as unknown as typeof fetch;
    expect(await loadDecoderModules(bundled, HERE, none, vi.fn())).toMatchObject({ source: "bundled", frames: { which: "bundled frames" } });
    const broken = vi.fn(async (url: string | URL) => (String(url).endsWith("/api/public/decoder") ? Response.json({ digest: "0123456789abcdef" }) : wasm.clone())) as unknown as typeof fetch;
    const failing = vi.fn(async () => {
      throw new Error("not a module");
    });
    expect(await loadDecoderModules(bundled, HERE, broken, failing)).toMatchObject({ source: "bundled" });
  });
});
