import { describe, expect, it } from "vitest";
import { hostRoom } from "@/lib/armata/host";
import { fakeServer, jsonReply, type FakeRequest } from "@/lib/armata/fake-server.test-helper";
import { encodeRecord } from "@/lib/armata/stream";

const LOBBY = "https://lobby.test";
const RED = "0123456789abcdef0123456789abcdef";
const BLUE = "fedcba9876543210fedcba9876543210";
const ticket = { address: "https://battle.test", battle: "b1", player: "host-1", side: "blue" };

type Seat = { id: string; side: string; occupant: { kind: string } };

/**
 * A room on a fake lobby: its stream stays open and is told each change, and the host's actions change it as the
 * lobby would (an added seat is the built-in AI's; the AIs ready themselves unless `aisNeverReady`).
 */
function fakeRoom(options: { seats?: Seat[]; aisNeverReady?: boolean } = {}) {
  const seats: Seat[] = options.seats ?? [
    { id: "s0", side: "blue", occupant: { kind: "human" } },
    { id: "s1", side: "red", occupant: { kind: "open" } },
  ];
  let phase: Record<string, unknown> = { kind: "lobby" };
  let canStart = false;
  let id = 0;
  let stream: ReadableStreamDefaultController<Uint8Array> | null = null;
  const send = (kind: "state" | "end", json: unknown) => {
    try {
      stream?.enqueue(encodeRecord(kind, ++id, new TextEncoder().encode(JSON.stringify(json))));
    } catch {
      // the stream is closed or the host let go of it
    }
  };
  const state = () => ({ code: "ABC", you: "s0", canStart, phase, seats });
  const push = () => send("state", state());

  const server = fakeServer({
    "GET /build": () => jsonReply({ build: "test" }),
    "POST /session": () => jsonReply({ ok: true }),
    "POST /rooms": () => jsonReply({ code: "ABC" }),
    "GET /rooms/ABC?as=fighter": (request: FakeRequest) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            stream = controller;
            push();
            request.signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
          },
        }),
      ),
    "POST /rooms/ABC/act": (request: FakeRequest) => {
      const action = request.body as { kind: string; seat?: string; side?: string };
      if (action.kind === "add_seat") seats.push({ id: `s${seats.length}`, side: action.side!, occupant: { kind: "ai" } });
      if (action.kind === "add_bot") {
        const seat = seats.find((s) => s.id === action.seat);
        if (!seat) return jsonReply({ refused: "no_seat" }, 400);
        seat.occupant = { kind: "bot" };
      }
      if (action.kind === "ready" && !options.aisNeverReady) canStart = true;
      if (action.kind === "start") phase = { kind: "battle", ticket };
      queueMicrotask(push);
      return jsonReply({ ok: true });
    },
    "POST /battles/b1/up": () => jsonReply({ seq: 1, results: [] }),
  });
  const acts = () => server.requests.filter((r) => r.method === "POST" && r.url.endsWith("/act")).map((r) => r.body as Record<string, unknown>);
  return {
    ...server,
    acts,
    seats,
    /** the room after its battle, as the lobby shows it */
    battleOver: () => ((phase = { kind: "lobby" }), push()),
    end: () => (send("end", { reason: "room_deleted" }), stream?.close()),
  };
}

describe("hostRoom", () => {
  it("seats an AI on Red and the built-in AI on Blue, starts the battle and readies the host's own seat", async () => {
    const room = fakeRoom();
    const rooms: string[] = [];
    const hosted = await hostRoom({ lobby: LOBBY, bot: RED, callsign: "Claude", host: "h".repeat(32), fetcher: room.fetcher, onRoom: (code) => void rooms.push(code) });
    expect(hosted).toMatchObject({ code: "ABC", ticket });
    expect(rooms).toEqual(["ABC"]);
    expect(room.acts()).toEqual([
      { kind: "add_bot", seat: "s1", bot: RED, callsign: "Claude" },
      { kind: "add_seat", side: "blue" },
      { kind: "ready", ready: true },
      { kind: "start" },
    ]);
    const up = room.requests.find((r) => r.url === "https://battle.test/battles/b1/up");
    expect(up?.body).toMatchObject({ items: [{ id: 0, order: { kind: "ready" }, queued: false }] });
    await hosted.leave();
    expect(room.acts().at(-1)).toEqual({ kind: "leave" });
  });

  it("seats a second AI on Blue (a duel): on a seat the host adds for it, or one already open", async () => {
    const room = fakeRoom();
    const hosted = await hostRoom({ lobby: LOBBY, bot: RED, callsign: "Red", blue: { bot: BLUE, callsign: "Blue" }, fetcher: room.fetcher });
    expect(room.acts().slice(0, 3)).toEqual([
      { kind: "add_bot", seat: "s1", bot: RED, callsign: "Red" },
      { kind: "add_seat", side: "blue" },
      { kind: "add_bot", seat: "s2", bot: BLUE, callsign: "Blue" },
    ]);
    expect(room.seats.map((seat) => seat.occupant.kind)).toEqual(["human", "bot", "bot"]);
    await hosted.leave();

    const open = fakeRoom({
      seats: [
        { id: "s0", side: "red", occupant: { kind: "open" } },
        { id: "s1", side: "blue", occupant: { kind: "open" } },
      ],
    });
    const again = await hostRoom({ lobby: LOBBY, bot: RED, callsign: "Red", blue: { bot: BLUE, callsign: "Blue" }, fetcher: open.fetcher });
    expect(open.acts().slice(0, 2)).toEqual([
      { kind: "add_bot", seat: "s0", bot: RED, callsign: "Red" },
      { kind: "add_bot", seat: "s1", bot: BLUE, callsign: "Blue" },
    ]);
    await again.leave();
  });

  it("gives up and leaves when the battle hasn't started in time", async () => {
    const room = fakeRoom({ aisNeverReady: true });
    await expect(
      hostRoom({ lobby: LOBBY, bot: RED, callsign: "Red", blue: { bot: BLUE, callsign: "Blue" }, startWithinMs: 50, fetcher: room.fetcher }),
    ).rejects.toThrow(/hadn't started/);
    expect(room.acts().at(-1)).toEqual({ kind: "leave" });
    expect(room.acts().some((act) => act.kind === "start")).toBe(false);
  });

  it("tells when the battle is over: the room leaves its battle, the room closes, the time runs out, or the caller stops", async () => {
    const over = fakeRoom();
    const first = await hostRoom({ lobby: LOBBY, bot: RED, callsign: "Red", fetcher: over.fetcher });
    const ending = first.ended({ maxMs: 5000 });
    over.battleOver();
    await expect(ending).resolves.toBe("over");
    await first.leave();

    const closed = fakeRoom();
    const second = await hostRoom({ lobby: LOBBY, bot: RED, callsign: "Red", fetcher: closed.fetcher });
    const closing = second.ended({ maxMs: 5000 });
    closed.end();
    await expect(closing).resolves.toBe("closed");
    await second.leave();

    const long = fakeRoom();
    const third = await hostRoom({ lobby: LOBBY, bot: RED, callsign: "Red", fetcher: long.fetcher });
    await expect(third.ended({ maxMs: 20 })).resolves.toBe("timeout");
    const stop = new AbortController();
    const stopping = third.ended({ maxMs: 5000, signal: stop.signal });
    stop.abort();
    await expect(stopping).resolves.toBe("stopped");
    await third.leave();
  });
});
