import { afterEach, describe, expect, it, vi } from "vitest";
import { NotFoundError } from "@/lib/errors";

vi.mock("server-only", () => ({}));
const { currentDecoder, decoderFile, resetDecoderFiles, servedFile, DECODER_CHECK_MS } = await import("./liveDecoderFilesService");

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
    const first = await currentDecoder(fetcher, Date.now());
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(decoderFile(first!, "frame_reader.js").body.toString()).toContain('"v1"');
    expect(decoderFile(first!, "observation.ts").body.toString()).not.toContain(": string");
    expect(gets).toHaveLength(4);
    // the same, later: the ETags say so, nothing downloaded
    gets.length = 0;
    expect(await currentDecoder(fetcher, Date.now() + DECODER_CHECK_MS + 1)).toBe(first);
    // (4 heads and 4 downloads the first time; 4 heads now)
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(12));
    expect(gets).toEqual([]);
    // (that look finished: one under way is joined, not started again)
    await new Promise((resolve) => setTimeout(resolve, 10));
    // armata.game's next build: the new version, the last still served
    version.value = "v2";
    await currentDecoder(fetcher, Date.now() + 2 * DECODER_CHECK_MS + 2);
    await vi.waitFor(async () => expect(await currentDecoder(fetcher, Date.now())).not.toBe(first));
    const second = await currentDecoder(fetcher, Date.now());
    expect(decoderFile(second!, "frame_reader.js").body.toString()).toContain('"v2"');
    expect(decoderFile(first!, "frame_reader.js").body.toString()).toContain('"v1"');
    expect(() => decoderFile("ffffffffffffffff", "frame_reader.js")).toThrow(NotFoundError);
  });
});
