import { encodeRecord, type Fetcher, type RecordKind } from "@/lib/armata/stream";

/**
 * A stand-in for the lobby and a battle server in tests: routes `METHOD url` to handlers that answer JSON or a
 * stream of framed records, and logs every request (with its X-Player and body).
 */

export type FakeRecord = { kind: Exclude<RecordKind, "unknown">; json?: unknown; bytes?: Uint8Array };

export interface FakeRequest {
  method: string;
  url: string;
  player: string | null;
  body: unknown;
  signal: AbortSignal | null;
}

type Handler = (request: FakeRequest) => Response | Promise<Response>;

export const jsonReply = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

/** A stream response; it ends after the records unless `hold` keeps it open until the signal aborts. */
export function streamReply(records: FakeRecord[], options: { hold?: boolean; signal?: AbortSignal | null } = {}): Response {
  let id = 0;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const record of records) {
        const payload = record.bytes ?? new TextEncoder().encode(JSON.stringify(record.json ?? {}));
        controller.enqueue(encodeRecord(record.kind, ++id, payload));
      }
      if (!options.hold) controller.close();
      else options.signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
    },
  });
  return new Response(body, { headers: { "content-type": "application/octet-stream" } });
}

export function fakeServer(routes: Record<string, Handler>) {
  const requests: FakeRequest[] = [];
  const fetcher: Fetcher = 
    async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      const request: FakeRequest = {
        method,
        url: input,
        player: headers.get("X-Player"),
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        signal: init?.signal ?? null,
      };
      requests.push(request);
      const path = new URL(input).pathname + new URL(input).search;
      const handler = routes[`${method} ${path}`] ?? routes[`${method} ${new URL(input).pathname}`];
      if (!handler) return jsonReply({ refused: `no route ${method} ${path}` }, 404);
      return handler(request);
    };
  return { fetcher, requests };
}
