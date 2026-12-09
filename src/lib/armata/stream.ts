import type { z } from "zod";

/**
 * Armata's stream framing (developer docs, "Requests" and "The battle stream → Records"): each record is a
 * 12-byte little-endian header (u32 payload length, u32 id, u8 kind, u8 flags, two zero bytes), then the
 * payload padded to four bytes. Lobby streams (seat, room) and battle streams share it.
 */

export const RECORD_KINDS = ["open", "publication", "status", "state", "end", "chat"] as const;
export type RecordKind = (typeof RECORD_KINDS)[number] | "unknown";

export interface StreamRecord {
  id: number;
  kind: RecordKind;
  flags: number;
  payload: Uint8Array;
}

const HEADER_BYTES = 12;
/**
 * A publication's payload opens with u32 tick and f32 stepMs (#771: since Armata's protocol of 2026-12-09); before,
 * 16 ASCII hex bytes of digest sat between them. The decoder's words follow the head: read at the wrong offset, every
 * record fails ("… publication does not follow its side/epoch/revision baseline", "publication epoch must be positive").
 */
export const PUBLICATION_HEAD_BYTES = 8;
/** the head before #771: tick, digest, stepMs */
export const LEGACY_PUBLICATION_HEAD_BYTES = 24;

const isHexDigit = (byte: number) => (byte >= 0x30 && byte <= 0x39) || (byte >= 0x61 && byte <= 0x66) || (byte >= 0x41 && byte <= 0x46);

/**
 * A publication's head, in bytes: the older one when bytes 4–20 are a hex digest (a new head has the f32 step time
 * there, then the decoder's binary words: never 16 hex characters in a row), so a reader follows either.
 */
export function publicationHeadBytes(payload: Uint8Array): number {
  if (payload.length < LEGACY_PUBLICATION_HEAD_BYTES) return PUBLICATION_HEAD_BYTES;
  for (let index = 4; index < 20; index += 1) if (!isHexDigit(payload[index]!)) return PUBLICATION_HEAD_BYTES;
  return LEGACY_PUBLICATION_HEAD_BYTES;
}

/** Splits a byte stream into records, however the chunks happen to be cut. */
export class RecordParser {
  private pending: Uint8Array<ArrayBuffer> = new Uint8Array(0);

  push(chunk: Uint8Array): StreamRecord[] {
    const joined = new Uint8Array(this.pending.length + chunk.length);
    joined.set(this.pending);
    joined.set(chunk, this.pending.length);
    const records: StreamRecord[] = [];
    let offset = 0;
    while (joined.length - offset >= HEADER_BYTES) {
      const view = new DataView(joined.buffer, offset, HEADER_BYTES);
      const length = view.getUint32(0, true);
      const total = HEADER_BYTES + ((length + 3) & ~3);
      if (joined.length - offset < total) break;
      records.push({
        id: view.getUint32(4, true),
        kind: RECORD_KINDS[view.getUint8(8)] ?? "unknown",
        flags: view.getUint8(9),
        payload: joined.slice(offset + HEADER_BYTES, offset + HEADER_BYTES + length),
      });
      offset += total;
    }
    this.pending = joined.slice(offset);
    return records;
  }

  /** Bytes of a record not complete yet. */
  get buffered(): number {
    return this.pending.length;
  }
}

/** Builds one framed record (tests, and anything that replays a recorded stream). */
export function encodeRecord(kind: Exclude<RecordKind, "unknown">, id: number, payload: Uint8Array, flags = 0): Uint8Array {
  const padded = (payload.length + 3) & ~3;
  const bytes = new Uint8Array(HEADER_BYTES + padded);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, payload.length, true);
  view.setUint32(4, id, true);
  view.setUint8(8, RECORD_KINDS.indexOf(kind));
  view.setUint8(9, flags);
  bytes.set(payload, HEADER_BYTES);
  return bytes;
}

export function recordJson<S extends z.ZodType>(record: StreamRecord, schema: S): z.output<S> {
  return schema.parse(JSON.parse(new TextDecoder().decode(record.payload)));
}

export function publicationTick(record: StreamRecord): number {
  return new DataView(record.payload.buffer, record.payload.byteOffset, 4).getUint32(0, true);
}

/** The decoder's input: the publication's words after its head (either head: `publicationHeadBytes`), as little-endian u32s. */
export function publicationWords(record: StreamRecord): Uint32Array {
  return new Uint32Array(record.payload.slice(publicationHeadBytes(record.payload)).buffer);
}

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Opens a stream with the credential as `X-Player` and yields its records until it ends, the signal aborts
 * or the connection drops (which ends the iteration quietly: callers decide whether to reopen).
 */
export async function* readRecords(
  url: string,
  credential: string,
  options: { signal?: AbortSignal; fetcher?: Fetcher } = {},
): AsyncGenerator<StreamRecord> {
  const fetcher = options.fetcher ?? fetch;
  const response = await fetcher(url, { headers: { "X-Player": credential }, signal: options.signal });
  if (!response.ok || !response.body) {
    const text = await response.text().catch(() => "");
    throw new ArmataHttpError(url, response.status, text.slice(0, 200));
  }
  const reader = response.body.getReader();
  const parser = new RecordParser();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return;
      for (const record of parser.push(chunk.value)) yield record;
    }
  } finally {
    // stopping early closes the connection (a finished battle's stream stays open a while for chat)
    await reader.cancel().catch(() => {});
  }
}

export class ArmataHttpError extends Error {
  constructor(
    readonly url: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(`${url}: HTTP ${status}${body ? ` ${body}` : ""}`);
    this.name = "ArmataHttpError";
  }
}
