import { expect, it, vi } from "vitest";
import { opsFlags } from "@/lib/env";
import { redactOps } from "./redact";
import { drainOpsSink, createOpsSink, type LogRow } from "./sink";

it("masks free text, nested secrets, keys and credentials before egress", () => {
  const values = ["ak", "apk", "aop", "alb", "armata_ext"].map((kind) => [kind, "a".repeat(48)].join("_"));
  const email = ["private", "example.org"].join("@");
  const secret = "hidden";
  const result = JSON.stringify(redactOps({
    trace: [...values, "d".repeat(32), "y".repeat(43), "Bearer " + secret, email, "cookie: a=" + secret,
      "sessionId=" + secret, "session id: " + secret, "postgres://user:" + secret + "@store/db", "https://u:" + secret + "@lobby/",
      "ARMATA_SESSION=" + secret, "X-Api-Key: " + secret],
    summary: [{ [email]: { passwordHash: secret, accessToken: secret, "set-cookie": [secret], JWT_SECRET: secret } }],
    name: "G2",
  }));
  expect(result).not.toMatch(/hidden|private|a{32}|d{32}|y{43}/);
  expect(result).toContain("G2");
});

it("reports booleans only, including the stripped launcher key and explicit default lobby", () => {
  const flags = opsFlags({ ARMATA_KEY: "hidden", ARMATA_OWNER_EMAIL: "private", ARMATA_LOBBY_URL: "https://u:hidden@local", AGENT_WORKER: "off" });
  expect(Object.values(flags)).toEqual([true, true, true, true, true]);
  expect(opsFlags({ OPS_KEY_PRESENT: "1", ARMATA_LOBBY_URL: "https://api.armata.game" }))
    .toMatchObject({ ARMATA_KEY: true, ARMATA_LOBBY_URL: true, lobbyOverridden: false });
  expect(opsFlags({}).ARMATA_LOBBY_URL).toBe(false);
});

it("bounds pending and in-flight batches, masks before clipping bytes and suppresses recursive logging", async () => {
  const batches: LogRow[][] = [];
  const raw = JSON.stringify({ level: "warn", msg: "Bearer hidden " + "界".repeat(3000) });
  const sink = createOpsSink(async (rows) => {
    batches.push(rows);
    await Promise.resolve();
    sink.write(raw);
  }, 1);
  sink.write(raw);
  sink.write(raw);
  const writing = sink.flush();
  sink.worker();
  sink.write(raw);
  await sink.flush();
  await writing;
  await sink.flush();
  await sink.flush();
  expect(batches.map(([row]) => row.process)).toEqual(["server", "worker"]);
  expect(sink.dropped).toBe(1);
  expect(Buffer.byteLength(batches[0][0].line)).toBeLessThanOrEqual(4096);
  expect(batches[0][0].line).not.toContain("hidden");
});

it("counts failed writes, malformed and oversized inputs and resumes", async () => {
  const store = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue(undefined);
  const sink = createOpsSink(store);
  sink.write("bad");
  sink.write("x".repeat(65537));
  for (let i = 0; i < 2; i++) {
    sink.write(JSON.stringify({ level: "info", msg: "ready" }));
    await sink.flush();
  }
  expect(sink.dropped).toBe(3);
  expect(store).toHaveBeenCalledTimes(2);
});

it("drains the worker's final batch behind a periodic flush and bounds stalled writes", async () => {
  vi.useFakeTimers();
  try {
    const store = vi.fn().mockResolvedValue(undefined);
    const sink = createOpsSink(store);
    sink.worker();
    sink.write('{"level":"info"}');
    void sink.flush();
    sink.write('{"level":"fatal","msg":"stopped"}');
    await drainOpsSink(sink);
    expect(store).toHaveBeenLastCalledWith([expect.objectContaining({ process: "worker", level: "fatal" })]);
    store.mockReturnValue(new Promise(() => {}));
    sink.write('{"level":"warn"}');
    const draining = drainOpsSink(sink);
    await vi.advanceTimersByTimeAsync(2000);
    await draining;
  } finally {
    vi.useRealTimers();
  }
});
