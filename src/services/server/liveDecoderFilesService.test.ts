import { afterEach, describe, expect, it, vi } from "vitest";
import { NotFoundError } from "@/lib/errors";

vi.mock("server-only", () => ({}));
// (no deploy's copy here, whatever this checkout holds)
vi.mock("@/services/server/labMapsService", () => ({ projectPath: () => "/nonexistent/vendor/armata-client" }));
const { currentDecoder, decoderFile, decoderLook, resetDecoderFiles, servedFile, DECODER_CHECK_MS } = await import("./liveDecoderFilesService");

/** armata.game's decoder files: `version` changes their bytes; the ETags follow */
function site(version: { value: string }) {
  const bytes = (name: string) =>
    name.endsWith(".wasm")
      ? Buffer.from([0, 97, 115, 109, version.value.length])
      : name.endsWith(".ts")
        ? Buffer.from(`export const kind: string = "${version.value}";\nexport interface Hidden { a: number }\n`)
        : Buffer.from(`export const glue = "${version.value}";`);
  const gets: string[] = [];
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const name = String(url).split("/").at(-1)!;
    const body = bytes(name);
    if (init?.method === "HEAD") return new Response(null, { headers: { etag: `"${version.value}-${name}"` } });
    gets.push(name);
    return new Response(new Uint8Array(body), { headers: { etag: `"${version.value}-${name}"` } });
  }) as unknown as typeof fetch;
  return { fetcher, gets };
}

describe("the browser's decoder kept as armata.game publishes it (#945)", () => {
  afterEach(() => resetDecoderFiles());

  it("serves the TypeScript views as JavaScript, the WebAssembly as it is", () => {
    const js = servedFile("observation.ts", Buffer.from('import { T } from "./observationTables.ts";\nexport const n: number = 1;\nexport type X = string;\n'));
    expect(js.contentType).toMatch(/javascript/);
    expect(js.body.toString()).toContain('from "./observationTables.ts"');
    expect(js.body.toString()).not.toContain(": number");
    expect(servedFile("frame_reader_bg.wasm", Buffer.from([0, 1])).contentType).toBe("application/wasm");
  });

  it("keeps armata.game's current version, asks again after a while, downloads only what changed", async () => {
    const version = { value: "v1" };
    const { fetcher, gets } = site(version);
    // at once (the deploy's copy meanwhile: none here), armata.game's once its look is over
    await currentDecoder(fetcher, Date.now());
    await decoderLook();
    const first = await currentDecoder(fetcher, Date.now());
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(decoderFile(first!, "frame_reader.js").body.toString()).toContain('"v1"');
    expect(decoderFile(first!, "observation.ts").body.toString()).not.toContain(": string");
    expect(gets).toHaveLength(4);
    // the same, later: the ETags say so, nothing downloaded
    gets.length = 0;
    expect(await currentDecoder(fetcher, Date.now() + DECODER_CHECK_MS + 1)).toBe(first);
    // (4 heads, 4 downloads and 4 heads again the first time; 4 heads now)
    await decoderLook();
    expect(fetcher).toHaveBeenCalledTimes(16);
    expect(gets).toEqual([]);
    // armata.game's next build: the new version, the last still served
    version.value = "v2";
    await currentDecoder(fetcher, Date.now() + 2 * DECODER_CHECK_MS + 2);
    await decoderLook();
    const second = await currentDecoder(fetcher, Date.now());
    expect(decoderFile(second!, "frame_reader.js").body.toString()).toContain('"v2"');
    expect(decoderFile(first!, "frame_reader.js").body.toString()).toContain('"v1"');
    expect(() => decoderFile("ffffffffffffffff", "frame_reader.js")).toThrow(NotFoundError);
  });

  it("drops a version whose files changed while they were fetched (their deploy under way)", async () => {
    const version = { value: "v1" };
    const { fetcher } = site(version);
    let heads = 0;
    const moving = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "HEAD" && ++heads === 5) version.value = "v2";
      return (fetcher as unknown as (url: string, init?: RequestInit) => Promise<Response>)(url, init);
    }) as unknown as typeof fetch;
    await currentDecoder(moving, Date.now());
    await decoderLook();
    expect(await currentDecoder(moving, Date.now())).toBeNull();
  });
});
