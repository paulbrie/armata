import { afterEach, describe, expect, it, vi } from "vitest";
import pino from "pino";
import { buildLogger } from "@/lib/logger";
import { createAgentLogSink, MAX_DATA_CHARS, parseAgentLogLine, type AgentLogSinkLine } from "@/lib/agent-logs/sink";

const AGENT = "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f";

describe("parseAgentLogLine (#448)", () => {
  it("keeps an agent's line: its level, message, time and own fields", () => {
    const text = JSON.stringify({ level: "warn", time: "2026-12-07T19:00:00.000Z", app: "armata", module: "agent-worker", agent: AGENT, name: "Claude", room: "R1", err: "silent for 20 s", msg: "battle stream dropped; reopening" });
    expect(parseAgentLogLine(text)).toEqual({
      agentId: AGENT,
      level: "warn",
      msg: "battle stream dropped; reopening",
      data: { room: "R1", err: "silent for 20 s" },
      createdAt: new Date("2026-12-07T19:00:00.000Z"),
    });
  });

  it("drops the worker's own lines and what isn't JSON", () => {
    expect(parseAgentLogLine(JSON.stringify({ level: "info", module: "agent-worker", msg: "agent worker up" }))).toBeNull();
    expect(parseAgentLogLine("not json")).toBeNull();
  });

  it("cuts a long message and keeps large data as its start", () => {
    const line = parseAgentLogLine(JSON.stringify({ level: "error", agent: AGENT, msg: "x".repeat(900), stack: "y".repeat(9000) }))!;
    expect(line.msg).toHaveLength(500);
    expect(Object.keys(line.data)).toEqual(["truncated"]);
    expect(String(line.data.truncated)).toHaveLength(MAX_DATA_CHARS);
  });
});

describe("createAgentLogSink", () => {
  afterEach(() => vi.useRealTimers());

  it("takes an agent's lines from the worker's logger (pino, levels as words, redacted) and writes them in batches", async () => {
    const written: AgentLogSinkLine[][] = [];
    const sink = createAgentLogSink({ write: async (lines) => void written.push(lines), flushMs: 60_000 });
    const log = buildLogger({ level: "info" }, pino.multistream([{ level: "trace", stream: sink.stream }])).child({ module: "agent-worker" });
    log.info("agent worker up");
    const agentLog = log.child({ agent: AGENT, name: "Claude" });
    agentLog.info({ room: "R1" }, "seated");
    agentLog.warn({ token: "s3cret", tick: 40 }, "decided");
    agentLog.debug("below the level");
    await sink.flush();
    expect(written).toHaveLength(1);
    expect(written[0]!.map(({ level, msg, data }) => ({ level, msg, data }))).toEqual([
      { level: "info", msg: "seated", data: { room: "R1" } },
      { level: "warn", msg: "decided", data: { token: "[REDACTED]", tick: 40 } },
    ]);
    await sink.flush();
    expect(written).toHaveLength(1); // nothing new: no write
    await sink.close();
  });

  it("writes on its own every flushMs, and what's left on close", async () => {
    vi.useFakeTimers();
    const write = vi.fn(async () => {});
    const sink = createAgentLogSink({ write, flushMs: 1000 });
    sink.stream.write(`${JSON.stringify({ level: "info", agent: AGENT, msg: "a" })}\n`);
    await vi.advanceTimersByTimeAsync(1000);
    expect(write).toHaveBeenCalledTimes(1);
    sink.stream.write(`${JSON.stringify({ level: "info", agent: AGENT, msg: "b" })}\n`);
    await sink.close();
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("joins a line split across writes, and keeps the newest when too many wait", async () => {
    const written: AgentLogSinkLine[] = [];
    const sink = createAgentLogSink({ write: async (lines) => void written.push(...lines), flushMs: 60_000, maxPending: 2 });
    const text = `${JSON.stringify({ level: "info", agent: AGENT, msg: "split" })}\n`;
    sink.stream.write(text.slice(0, 10));
    sink.stream.write(text.slice(10));
    for (const msg of ["b", "c"]) sink.stream.write(`${JSON.stringify({ level: "info", agent: AGENT, msg })}\n`);
    await sink.close();
    expect(written.map((line) => line.msg)).toEqual(["b", "c"]);
  });

  it("a failing writer loses that batch, says so once, and the sink goes on", async () => {
    const onError = vi.fn();
    let fail = true;
    const written: string[] = [];
    const sink = createAgentLogSink({
      write: async (lines) => {
        if (fail) throw new Error("database down");
        written.push(...lines.map((line) => line.msg));
      },
      onError,
      flushMs: 60_000,
    });
    const say = (msg: string) => sink.stream.write(`${JSON.stringify({ level: "info", agent: AGENT, msg })}\n`);
    say("lost 1");
    await sink.flush();
    say("lost 2");
    await sink.flush();
    expect(onError).toHaveBeenCalledTimes(1);
    fail = false;
    say("kept");
    await sink.close();
    expect(written).toEqual(["kept"]);
  });
});
