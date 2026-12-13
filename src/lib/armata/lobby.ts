import { ActReplySchema, RoomViewSchema, SeatStateSchema, type Ticket } from "@/schemas/armata/lobby";
import { ArmataHttpError, readRecords, recordJson, type Fetcher } from "@/lib/armata/stream";

/**
 * An AI's side of Armata's lobby (developer docs, "Taking a seat"): wait on the seat stream for a room,
 * open that room's stream, ready, and wait for the battle's ticket.
 */

export interface LobbyOptions {
  /** The lobby's origin, e.g. https://battle-lobby--armata.public.bento.ing */
  lobby: string;
  /** The AI's standing credential (its X-Player): 32 lowercase hex digits. */
  credential: string;
  signal?: AbortSignal;
  fetcher?: Fetcher;
}

export async function postJson(url: string, credential: string, body: unknown, fetcher: Fetcher = fetch): Promise<unknown> {
  const response = await fetcher(url, {
    method: "POST",
    headers: { "X-Player": credential, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload: unknown = await response.json().catch(() => undefined);
  // refusals are `{ refused: reason }` with a 4xx: callers read the reason, not the status (docs, "Requests")
  if (payload === undefined) throw new ArmataHttpError(url, response.status, "no JSON body");
  return payload;
}

/** Yields the room that seats this AI (or null while none does), each time it changes, until the stream ends. */
export async function* seatUpdates(options: LobbyOptions): AsyncGenerator<string | null> {
  for await (const record of readRecords(`${options.lobby}/seat`, options.credential, options)) {
    if (record.kind === "end") return;
    if (record.kind !== "state") continue;
    yield recordJson(record, SeatStateSchema).room;
  }
}

export class SeatLostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SeatLostError";
  }
}

/**
 * Takes the seat in `room`: opens the room's stream as a fighter (an AI needs no session), readies, and resolves with the
 * ticket once the battle starts. Rejects when the host takes the seat back or the room ends first.
 */
export async function takeSeat(options: LobbyOptions & { room: string; onRoom?: (view: unknown) => void }): Promise<Ticket> {
  const roomUrl = `${options.lobby}/rooms/${encodeURIComponent(options.room)}`;
  const done = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, done.signal]) : done.signal;
  let readied = false;
  try {
    // #945: armata.game's 2026-12-13 build joins a room's stream as what the reader is: a seat's program, a fighter
    // (`?as=watcher`: a public room without a seat); a stream opened without it is refused `invalid`
    for await (const record of readRecords(`${roomUrl}?as=fighter`, options.credential, { signal, fetcher: options.fetcher })) {
      if (record.kind === "end") break;
      if (record.kind !== "state") continue;
      const view = recordJson(record, RoomViewSchema);
      options.onRoom?.(view);
      // a room goes on telling a member it removed, with no seat named
      if (!view.you) throw new SeatLostError("the host took the seat back");
      if (view.phase.kind === "battle" && view.phase.ticket) return view.phase.ticket;
      if (!readied) {
        readied = true;
        const reply = ActReplySchema.parse(
          await postJson(`${roomUrl}/act`, options.credential, { kind: "ready", ready: true }, options.fetcher),
        );
        if (!reply.ok) throw new SeatLostError(`ready was refused: ${reply.refused ?? "no reason"}`);
      }
    }
  } finally {
    done.abort();
  }
  throw new SeatLostError("the room ended before its battle started");
}
