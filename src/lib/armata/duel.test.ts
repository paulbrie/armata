import { describe, expect, it, vi } from "vitest";
import pino from "pino";
import { endDetail, redactCredentials, runDuel, type DuelRecorder, type DuelToHost } from "@/lib/armata/duel";
import type { HostedRoom, RoomEnd, hostRoom } from "@/lib/armata/host";

const duel: DuelToHost = {
  id: "11111111-1111-4111-8111-111111111111",
  blue: { agentId: "b", name: "Blue Claude with a long name", credential: "b".repeat(32) },
  red: { agentId: "r", name: "Red", credential: "a".repeat(32) },
};
const log = pino({ level: "silent" });
const ticket = { address: "https://battle.test", battle: "b1", player: "host-1" };

function recorder(overrides: Partial<DuelRecorder> = {}) {
  return {
    hosting: vi.fn(async () => {}),
    playing: vi.fn(async () => {}),
    finished: vi.fn(async () => {}),
    battleOver: vi.fn(async () => false),
    ...overrides,
  } satisfies DuelRecorder;
}

/** A hosted room whose battle ends as `ended` says (by default: when the caller's signal aborts). */
function fakeHost(ended?: (signal?: AbortSignal) => Promise<RoomEnd>) {
  const leave = vi.fn(async () => {});
  const host = vi.fn(async (options: Parameters<typeof hostRoom>[0]): Promise<HostedRoom> => {
    await options.onRoom?.("ABC");
    return {
      code: "ABC",
      ticket,
      ended: ({ signal } = {}) =>
        ended?.(signal) ?? new Promise<RoomEnd>((resolve) => signal?.addEventListener("abort", () => resolve("stopped"), { once: true })),
      leave,
      summary: () => null,
    };
  });
  return { host, leave };
}

describe("runDuel", () => {
  it("hosts the duel: Red's and Blue's agents seated by their credentials, recorded as it goes, left once over", async () => {
    const rec = recorder();
    const { host, leave } = fakeHost(async () => "over");
    await expect(runDuel({ duel, lobby: "https://lobby.test", recorder: rec, log, signal: new AbortController().signal, unavailable: () => null, host })).resolves.toBe("done");
    expect(host.mock.calls[0]![0]).toMatchObject({
      lobby: "https://lobby.test",
      bot: duel.red.credential,
      callsign: "Red",
      blue: { bot: duel.blue.credential, callsign: "Blue Claude with" },
    });
    expect(rec.hosting).toHaveBeenCalledWith("ABC");
    expect(rec.playing).toHaveBeenCalledWith({ room: "ABC", battle: "b1" });
    expect(rec.finished).toHaveBeenCalledWith({ status: "done", detail: "Battle over", trace: expect.any(Array) });
    // #945: what the host did, step by step, kept with the duel
    const { trace } = (rec.finished as unknown as { mock: { calls: [{ trace: { at: string; line: string }[] }][] } }).mock.calls[0]![0];
    expect(trace[0]!.line).toMatch(/^hosting .* \(Blue\) vs .* \(Red\)/);
    expect(trace.at(-1)!.line).toBe("done: Battle over");
    expect(trace.every((step) => !Number.isNaN(Date.parse(step.at)))).toBe(true);
    expect(leave).toHaveBeenCalledOnce();
  });

  it("asks the room for the duel's map size, and for none without one (#965)", async () => {
    const { host } = fakeHost(async () => "over");
    const rec = recorder();
    await runDuel({ duel: { ...duel, arena: { speed: 8 }, mapSize: "large" }, lobby: "x", recorder: rec, log, signal: new AbortController().signal, unavailable: () => null, host });
    expect(host.mock.calls[0]![0]).toMatchObject({ arena: { speed: 8 }, settings: { map: { size: "large" } } });
    const { trace } = (rec.finished as unknown as { mock: { calls: [{ trace: { line: string }[] }][] } }).mock.calls[0]![0];
    expect(trace[0]!.line).toMatch(/an arena at 8x, a large map$/);
    await runDuel({ duel, lobby: "x", recorder: recorder(), log, signal: new AbortController().signal, unavailable: () => null, host });
    expect(host.mock.calls[1]![0].settings).toBeUndefined();
  });

  it("ends when the agents' own records say the battle is over", async () => {
    const rec = recorder({ battleOver: vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true) });
    const { host, leave } = fakeHost();
    await expect(runDuel({ duel, lobby: "x", recorder: rec, log, signal: new AbortController().signal, unavailable: () => null, host, overPollMs: 5 })).resolves.toBe("done");
    expect(rec.battleOver).toHaveBeenCalledWith("b1");
    expect(rec.finished).toHaveBeenCalledWith({ status: "done", detail: "Battle over", trace: expect.any(Array) });
    expect(leave).toHaveBeenCalledOnce();
  });

  it("fails without hosting when an agent can't play, and says why when the battle doesn't start", async () => {
    const rec = recorder();
    const { host } = fakeHost();
    const unavailable = (id: string) => (id === "r" ? "not running in the agent worker" : null);
    await expect(runDuel({ duel, lobby: "x", recorder: rec, log, signal: new AbortController().signal, unavailable, host })).resolves.toBe("failed");
    expect(host).not.toHaveBeenCalled();
    expect(rec.finished).toHaveBeenCalledWith({ status: "failed", detail: "Red can't play: not running in the agent worker", trace: expect.any(Array) });

    const late = recorder();
    const refused = vi.fn(async () => {
      throw new Error("the battle hadn't started 180 s after the room was made");
    });
    await runDuel({ duel, lobby: "x", recorder: late, log, signal: new AbortController().signal, unavailable: () => null, host: refused });
    expect(late.finished).toHaveBeenCalledWith({ status: "failed", detail: "The battle didn't start: the battle hadn't started 180 s after the room was made", trace: expect.any(Array) });
    expect(late.playing).not.toHaveBeenCalled();
  });

  it("fails a duel the worker stops during, still leaving the room", async () => {
    const rec = recorder();
    const { host, leave } = fakeHost();
    const worker = new AbortController();
    const running = runDuel({ duel, lobby: "x", recorder: rec, log, signal: worker.signal, unavailable: () => null, host });
    await vi.waitFor(() => expect(rec.playing).toHaveBeenCalled());
    worker.abort();
    await expect(running).resolves.toBe("failed");
    expect(rec.finished).toHaveBeenCalledWith({ status: "failed", detail: "The agent worker stopped during the battle", trace: expect.any(Array) });
    expect(leave).toHaveBeenCalledOnce();
  });

  it("says why the wait ended", () => {
    expect(endDetail("closed", 75 * 60_000)).toBe("The room closed");
    expect(endDetail("timeout", 75 * 60_000)).toBe("Stopped after 75 minutes (the most a duel lasts)");
  });

  it("masks credentials in what it keeps, and keeps how it ended however long the steps (#945)", () => {
    expect(redactCredentials(`{"bot":"${"0123456789abcdef".repeat(2)}"} was refused`)).toBe('{"bot":"…3eb1bd"} was refused');
    expect(redactCredentials("room ABC123, battle b1")).toBe("room ABC123, battle b1");
  });
});
