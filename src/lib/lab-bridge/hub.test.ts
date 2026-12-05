import { describe, expect, it } from "vitest";
import { BridgeHub, LISTENING_MS } from "@/lib/lab-bridge/hub";
import { ConflictError, NotFoundError, TimeoutError } from "@/lib/errors";

const B = "11111111-1111-4111-8111-111111111111";

describe("BridgeHub (the bridge's live commands and events)", () => {
  it("refuses a command while the tab isn't listening, then carries it to the tab's look and its answer back", async () => {
    let now = 1_000_000;
    const hub = new BridgeHub(() => now);
    await expect(hub.ask(B, { type: "state" })).rejects.toBeInstanceOf(ConflictError);

    // the tab looks (and waits): a command reaches it at once
    const look = hub.take(B, 20_000);
    expect(hub.listening(B)).toBe(true);
    const answered = hub.ask(B, { type: "state" });
    const [delivered] = await look;
    expect(delivered).toMatchObject({ command: { type: "state" }, notice: null });
    expect(hub.answer(B, { id: delivered!.id, ok: true, data: { cores: 10 } })).toBe(true);
    await expect(answered).resolves.toEqual({ cores: 10 });
    expect(hub.answer(B, { id: delivered!.id, ok: true, data: null })).toBe(false);

    // the tab's error comes back as the agent's
    const failing = hub.ask(B, { type: "leave" });
    const [second] = await hub.take(B, 0);
    hub.answer(B, { id: second!.id, ok: false, error: "Not training here" });
    await expect(failing).rejects.toThrow("Not training here");

    // a tab gone quiet stops listening
    now += LISTENING_MS + 1;
    expect(hub.listening(B)).toBe(false);
  });

  it("gives up on an answer that doesn't come", async () => {
    const hub = new BridgeHub();
    await hub.take(B, 0);
    await expect(hub.ask(B, { type: "state" }, 10)).rejects.toBeInstanceOf(TimeoutError);
  });

  it("puts the server's commands in the tab's log, and wakes a waiting look", async () => {
    const hub = new BridgeHub();
    const look = hub.take(B, 20_000);
    hub.notify(B, { type: "trainings" }, "Looked at the trainings");
    expect(await look).toMatchObject([{ command: { type: "trainings" }, notice: "Looked at the trainings" }]);
    const empty = hub.take(B, 20_000);
    hub.wake(B);
    expect(await empty).toEqual([]);
  });

  it("keeps the tab's events for the agent, waiting for the next one", async () => {
    const hub = new BridgeHub();
    hub.addEvent(B, { kind: "message", text: "Try 8 hidden units" });
    expect(await hub.events(B, 0, 0)).toMatchObject({ events: [{ seq: 1, kind: "message" }], last: 1 });
    const waiting = hub.events(B, 1, 20_000);
    hub.addEvent(B, { kind: "exam", text: "3 of 4 won", data: { wins: 3 } });
    expect(await waiting).toMatchObject({ events: [{ seq: 2, kind: "exam", data: { wins: 3 } }], last: 2 });
    const aborted = new AbortController();
    const cut = hub.events(B, 2, 20_000, aborted.signal);
    aborted.abort();
    expect(await cut).toEqual({ events: [], last: 2 });
  });

  it("ends what waits on a pairing that closes", async () => {
    const hub = new BridgeHub();
    await hub.take(B, 0);
    const asked = hub.ask(B, { type: "state" });
    const events = hub.events(B, 0, 20_000);
    hub.close(B);
    await expect(asked).rejects.toBeInstanceOf(NotFoundError);
    expect(await events).toEqual({ events: [], last: 0 });
    expect(hub.listening(B)).toBe(false);
  });
});

describe("BridgeHub: one tab has a pairing", () => {
  it("lets a new tab take the pairing over; the old tab's looks are refused, so the two don't end each other's looks", async () => {
    const hub = new BridgeHub();
    const first = hub.take(B, 20_000, undefined, "tab-aaaaaaaa");
    const second = hub.take(B, 20_000, undefined, "tab-bbbbbbbb");
    // the first tab's open look ends at once (empty); its next is refused
    expect(await first).toEqual([]);
    await expect(hub.take(B, 0, undefined, "tab-aaaaaaaa")).rejects.toThrow(/Another tab took this pairing over/);
    // older code (no tab id) is refused too once a tab has the pairing
    await expect(hub.take(B, 0)).rejects.toBeInstanceOf(ConflictError);
    hub.wake(B);
    expect(await second).toEqual([]);
    // the owner goes on looking
    expect(await hub.take(B, 0, undefined, "tab-bbbbbbbb")).toEqual([]);
  });
});
