import { describe, expect, it } from "vitest";
import { encodeRecord, publicationHeadBytes, publicationTick, publicationWords, RecordParser, recordJson } from "@/lib/armata/stream";
import { StreamOpenSchema } from "@/schemas/armata/lobby";

const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

/** A publication's payload: u32 tick, f32 step time, the words; `digest`: the head before #771 (a hex digest between). */
function publication(tick: number, words: number[], digest?: string): Uint8Array {
  const head = digest === undefined ? 8 : 24;
  const payload = new Uint8Array(head + 4 * words.length);
  const view = new DataView(payload.buffer);
  view.setUint32(0, tick, true);
  if (digest !== undefined) payload.set(new TextEncoder().encode(digest), 4);
  view.setFloat32(head - 4, 33.3, true);
  words.forEach((word, index) => view.setUint32(head + 4 * index, word, true));
  return payload;
}

describe("RecordParser", () => {
  it("reads records however the bytes are chunked, padding included", () => {
    const bytes = new Uint8Array([
      ...encodeRecord("open", 1, json({ resume: "keyframe", tickHz: 10, layout: "L" })),
      ...encodeRecord("publication", 2, publication(42, [7, 8]), 1),
      ...encodeRecord("status", 3, json({ status: "running" })),
    ]);
    for (const cut of [1, 5, 12, 13, 40, bytes.length]) {
      const parser = new RecordParser();
      const records = [];
      for (let offset = 0; offset < bytes.length; offset += cut) records.push(...parser.push(bytes.slice(offset, offset + cut)));
      expect(records.map((record) => [record.id, record.kind])).toEqual([
        [1, "open"],
        [2, "publication"],
        [3, "status"],
      ]);
      expect(parser.buffered).toBe(0);
      expect(recordJson(records[0]!, StreamOpenSchema)).toMatchObject({ resume: "keyframe", tickHz: 10, layout: "L" });
      expect(records[1]!.flags).toBe(1);
      expect(publicationTick(records[1]!)).toBe(42);
      expect([...publicationWords(records[1]!)]).toEqual([7, 8]);
    }
  });

  it("reads a publication's words after either head: tick and step time (#771), or with the digest between them", () => {
    const [current, legacy] = new RecordParser().push(
      new Uint8Array([...encodeRecord("publication", 1, publication(95, [0x41100000, 9])), ...encodeRecord("publication", 2, publication(96, [7, 8], "fcc8b7a871b115bb"))]),
    );
    expect(publicationHeadBytes(current!.payload)).toBe(8);
    expect([...publicationWords(current!)]).toEqual([0x41100000, 9]);
    expect(publicationTick(current!)).toBe(95);
    expect(publicationHeadBytes(legacy!.payload)).toBe(24);
    expect([...publicationWords(legacy!)]).toEqual([7, 8]);
    expect(publicationTick(legacy!)).toBe(96);
    // words that happen to start with a few hex-like bytes are still words
    expect([...publicationWords(new RecordParser().push(encodeRecord("publication", 3, publication(1, [0x61616161, 0x30303030, 5, 6, 7])))[0]!)]).toEqual([
      0x61616161, 0x30303030, 5, 6, 7,
    ]);
  });

  it("names a kind it doesn't know `unknown` (newer servers may add kinds)", () => {
    const record = encodeRecord("chat", 9, json({}));
    record[8] = 77;
    expect(new RecordParser().push(record)[0]!.kind).toBe("unknown");
  });

  it("keeps an incomplete record until the rest arrives", () => {
    const bytes = encodeRecord("state", 4, json({ room: "ABC123" }));
    const parser = new RecordParser();
    expect(parser.push(bytes.slice(0, 20))).toEqual([]);
    expect(parser.buffered).toBe(20);
    expect(parser.push(bytes.slice(20))).toHaveLength(1);
  });
});
