import { describe, expect, it } from "vitest";
import { loadMapRetrying, RETRIES, RETRY_WAIT_S } from "./map-load";

const MAP = { key: "108:medium", side: "blue", player: "blue-1", scenario: "{}", replay: "[]", tick: 0, briefing: {} };
const ok = () => new Response(JSON.stringify({ map: MAP }), { status: 200 });
const limited = (retryAfter?: string) =>
  new Response(JSON.stringify({ error: { code: "rate_limited", message: "Too many requests, try again later" } }), { status: 429, headers: retryAfter ? { "retry-after": retryAfter } : {} });

describe("a training map from the server", () => {
  it("waits out the rate limit (the server's retry-after, a second more and a little spread) rather than failing", async () => {
    const answers = [limited("12"), limited(), ok()];
    const waits: number[] = [];
    const map = await loadMapRetrying("/m", async () => answers.shift()!, async (ms) => void waits.push(ms));
    expect(map.key).toBe("108:medium");
    expect(waits).toEqual([13_000, (RETRY_WAIT_S + 2) * 1000]);
  });

  it("gives up after RETRIES waits, and fails other errors at once with the server's message", async () => {
    let calls = 0;
    await expect(loadMapRetrying("/m", async () => (calls++, limited("1")), async () => {})).rejects.toThrow("Too many requests");
    expect(calls).toBe(RETRIES + 1);
    calls = 0;
    const missing = () => new Response(JSON.stringify({ error: { message: "No such map" } }), { status: 404 });
    await expect(loadMapRetrying("/m", async () => (calls++, missing()), async () => {})).rejects.toThrow("No such map");
    expect(calls).toBe(1);
  });
});
