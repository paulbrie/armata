import { z } from "zod";
import { ActReplySchema, RoomViewSchema, type RoomView, type Ticket } from "@/schemas/armata/lobby";
import { postJson } from "@/lib/armata/lobby";
import { readRecords, recordJson, type Fetcher } from "@/lib/armata/stream";

/**
 * Hosting a room by program (developer docs, "Hosting a room", the reference client's `host` mode): a room
 * with an AI seated on Red by its credential and the built-in AI fighting for Blue, started once the AI is
 * ready. The host readies its own seat and fields no army, so it watches. For trying an agent without a
 * person at the game; people host from the game's own page.
 */

export const newCredential = () => crypto.randomUUID().replaceAll("-", "");

const SeatSchema = z.looseObject({ id: z.string(), side: z.string(), occupant: z.looseObject({ kind: z.string() }) });
const HostViewSchema = RoomViewSchema.extend({ seats: z.array(SeatSchema).default([]) });

export interface HostedRoom {
  code: string;
  ticket: Ticket;
  /** leaves the room (a battle every person has left ends) */
  leave(): Promise<void>;
}

export async function hostRoom(options: {
  lobby: string;
  /** the AI to seat on Red */
  bot: string;
  callsign: string;
  /** the host's own credential (a fresh one by default) */
  host?: string;
  settings?: Record<string, unknown>;
  log?: (line: string) => void;
  fetcher?: Fetcher;
  signal?: AbortSignal;
}): Promise<HostedRoom> {
  const fetcher = options.fetcher ?? fetch;
  const log = options.log ?? (() => {});
  const host = options.host ?? newCredential();
  const lobby = options.lobby;

  const build = await (await fetcher(`${lobby}/build`, { headers: { "X-Player": host } })).json();
  await postJson(`${lobby}/hello`, host, { build, callsign: "HOST" }, fetcher);
  const created = z.object({ code: z.string() }).safeParse(await postJson(`${lobby}/rooms`, host, { visibility: "private" }, fetcher));
  if (!created.success) throw new Error("the lobby did not make a room");
  const { code } = created.data;
  log(`made room ${code}`);
  const room = `${lobby}/rooms/${encodeURIComponent(code)}`;

  const act = async (action: object) => {
    const reply = ActReplySchema.parse(await postJson(`${room}/act`, host, action, fetcher));
    if (!reply.ok) throw new Error(`${JSON.stringify(action)} was refused: ${reply.refused ?? "?"}`);
  };

  // the host's view of the room, kept open for as long as it stays
  const done = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, done.signal]) : done.signal;
  let view: z.output<typeof HostViewSchema> | null = null;
  let changed: () => void = () => {};
  const watching = (async () => {
    for await (const record of readRecords(room, host, { signal, fetcher })) {
      if (record.kind === "end") break;
      if (record.kind !== "state") continue;
      view = recordJson(record, HostViewSchema);
      changed();
    }
  })().catch(() => {});
  const until = async (test: (state: RoomView & { seats: z.output<typeof SeatSchema>[] }) => boolean) => {
    while (!view || !test(view)) {
      if (signal.aborted) throw new Error("aborted");
      await new Promise<void>((resolve) => (changed = resolve));
    }
    return view;
  };

  const first = await until(() => true);
  const redSeat = first.seats.find((seat) => seat.side === "red" && (seat.occupant.kind === "open" || seat.occupant.kind === "ai"));
  if (!redSeat) throw new Error("the room has no open seat on Red");
  if (options.settings) await act({ kind: "settings", patch: options.settings });
  await act({ kind: "add_bot", seat: redSeat.id, bot: options.bot, callsign: options.callsign });
  // a seat the host adds is the built-in AI's: Blue's fighter
  await act({ kind: "add_seat", side: "blue" });
  await act({ kind: "ready", ready: true });
  log("waiting for the AI to take its seat");
  await until((state) => state.canStart === true);
  await act({ kind: "start" });
  const battle = await until((state) => state.phase.kind === "battle" && state.phase.ticket !== undefined);
  const ticket = battle.phase.ticket!;
  log(`battle ${ticket.battle} started`);
  // the host's seat fields nothing: end its preparation so the battle needn't wait for it
  await postJson(
    `${ticket.address.replace(/\/+$/, "")}/battles/${encodeURIComponent(ticket.battle)}/up`,
    host,
    { seq: Date.now(), items: [{ id: 0, order: { kind: "ready" }, queued: false }] },
    fetcher,
  );

  return {
    code,
    ticket,
    leave: async () => {
      await act({ kind: "leave" }).catch(() => {});
      done.abort();
      await watching;
    },
  };
}
