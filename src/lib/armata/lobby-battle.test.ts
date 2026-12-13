import { describe, expect, it } from "vitest";
import { SeatLostError, seatUpdates, takeSeat } from "@/lib/armata/lobby";
import { BattleConnection } from "@/lib/armata/battle";
import { fakeServer, jsonReply, streamReply } from "@/lib/armata/fake-server.test-helper";
import { sampleBriefing } from "@/lib/armata/fixtures";
import type { WireOrder } from "@/schemas/armata/orders";

const LOBBY = "https://lobby.test";
const CREDENTIAL = "0123456789abcdef0123456789abcdef";
const ticket = { address: "https://battle.test", battle: "b1", player: "blue-1", side: "blue" };

describe("lobby", () => {
  it("yields the room that seats the AI each time it changes, with the credential as X-Player", async () => {
    const { fetcher, requests } = fakeServer({
      "GET /seat": () =>
        streamReply([
          { kind: "open", json: { resume: "keyframe" } },
          { kind: "state", json: { room: null } },
          { kind: "state", json: { room: "ABC123" } },
          { kind: "end", json: { reason: "bye" } },
        ]),
    });
    const rooms = [];
    for await (const room of seatUpdates({ lobby: LOBBY, credential: CREDENTIAL, fetcher })) rooms.push(room);
    expect(rooms).toEqual([null, "ABC123"]);
    expect(requests[0]!.player).toBe(CREDENTIAL);
  });

  it("takes the seat: readies once, then answers the battle's ticket", async () => {
    const { fetcher, requests } = fakeServer({
      "GET /rooms/ABC123?as=fighter": () =>
        streamReply([
          { kind: "open", json: { resume: "keyframe" } },
          { kind: "state", json: { code: "ABC123", you: "seat-2", phase: { kind: "lobby" } } },
          { kind: "state", json: { code: "ABC123", you: "seat-2", phase: { kind: "starting" } } },
          { kind: "state", json: { code: "ABC123", you: "seat-2", phase: { kind: "battle", ticket } } },
        ]),
      "POST /rooms/ABC123/act": () => jsonReply({ ok: true }),
    });
    await expect(takeSeat({ lobby: LOBBY, credential: CREDENTIAL, room: "ABC123", fetcher })).resolves.toMatchObject(ticket);
    const acts = requests.filter((request) => request.method === "POST");
    expect(acts).toHaveLength(1);
    expect(acts[0]!.body).toEqual({ kind: "ready", ready: true });
  });

  it("gives up when the host takes the seat back, or the room ends first", async () => {
    const removed = fakeServer({
      "GET /rooms/R?as=fighter": () => streamReply([{ kind: "state", json: { you: "", phase: { kind: "lobby" } } }]),
    });
    await expect(takeSeat({ lobby: LOBBY, credential: CREDENTIAL, room: "R", fetcher: removed.fetcher })).rejects.toThrow(SeatLostError);
    const ended = fakeServer({
      "GET /rooms/R?as=fighter": () => streamReply([{ kind: "end", json: { reason: "room_deleted" } }]),
    });
    await expect(takeSeat({ lobby: LOBBY, credential: CREDENTIAL, room: "R", fetcher: ended.fetcher })).rejects.toThrow(/ended before/);
  });
});

describe("BattleConnection", () => {
  const orders: WireOrder[] = [{ kind: "ready" }, { kind: "stop", units: [1] }, { kind: "stop", units: [2] }];

  it("reads the briefing", async () => {
    const { fetcher } = fakeServer({ "GET /battles/b1/briefing": () => jsonReply(sampleBriefing) });
    const briefing = await new BattleConnection(ticket, CREDENTIAL, fetcher).briefing();
    expect(briefing).toMatchObject({ api: 1, you: 0 });
  });

  it("sends batches no bigger than the allowance, one at a time, seq counting up", async () => {
    const { fetcher, requests } = fakeServer({
      "POST /battles/b1/up": (request) => {
        const body = request.body as { seq: number; items: { id: number }[] };
        return jsonReply({ seq: body.seq, results: body.items.map((item) => ({ id: item.id, ack: { error: null, refused: [] } })) });
      },
    });
    const result = await new BattleConnection(ticket, CREDENTIAL, fetcher).send(orders, { perSecond: 2 });
    expect(result.refused).toEqual([]);
    expect(result.acks.map((ack) => ack?.error)).toEqual([null, null, null]);
    const bodies = requests.map((request) => request.body as { seq: number; items: unknown[] });
    expect(bodies.map((body) => body.items.length)).toEqual([2, 1]);
    expect(bodies[1]!.seq).toBeGreaterThan(bodies[0]!.seq);
    expect(requests.every((request) => request.player === CREDENTIAL)).toBe(true);
  });

  it("retries a batch refused `rate` once; any other refusal settles it", async () => {
    let calls = 0;
    const { fetcher, requests } = fakeServer({
      "POST /battles/b1/up": (request) => {
        calls += 1;
        const body = request.body as { seq: number; items: { id: number }[] };
        if (calls === 1) return jsonReply({ seq: body.seq, refused: "rate" }, 409);
        if (calls === 2) return jsonReply({ seq: body.seq, results: body.items.map((item) => ({ id: item.id, ack: { error: null, refused: [] } })) });
        return jsonReply({ seq: body.seq, refused: "invalid" }, 400);
      },
    });
    const connection = new BattleConnection(ticket, CREDENTIAL, fetcher);
    const first = await connection.send(orders.slice(0, 1), { perSecond: 5 });
    expect(first).toEqual({ acks: [{ error: null, refused: [] }], refused: [] });
    const second = await connection.send(orders.slice(1), { perSecond: 5 });
    expect(second).toEqual({ acks: [null, null], refused: ["invalid"] });
    expect(requests).toHaveLength(3);
  });
});
