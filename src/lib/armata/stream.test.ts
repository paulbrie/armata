import { describe, expect, it } from "vitest";
import { encodeRecord, publicationTick, publicationWords, RecordParser, recordJson } from "@/lib/armata/stream";
import { StreamOpenSchema } from "@/schemas/armata/lobby";

const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

function publication(tick: number, words: number[]): Uint8Array {
  const payload = new Uint8Array(24 + 4 * words.length);
  const view = new DataView(payload.buffer);
  view.setUint32(0, tick, true);
  words.forEach((word, index) => view.setUint32(24 + 4 * index, word, true));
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
