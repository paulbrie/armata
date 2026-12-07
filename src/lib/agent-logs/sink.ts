import { Writable } from "node:stream";
import { AGENT_LOG_LEVELS, type AgentLogLevel } from "@/schemas/entities/agent";

/**
 * #448: the agent worker's log, teed to each agent's page. A pino destination (one JSON line per write) that keeps
 * the lines of a running agent (those with its `agent` binding: scripts/agent-worker.ts logs each agent through
 * `log.child({ agent: id, name })`) and hands them to `write` (the database, agentLogsService) a batch at a time.
 * Lines without an agent (the worker's own) aren't kept. Redaction already happened (pino redacts before the stream).
 * No DB here: the worker injects the writer. A writer that fails loses that batch, never the worker.
 */

export interface AgentLogSinkLine {
  agentId: string;
  level: AgentLogLevel;
  msg: string;
  data: Record<string, unknown>;
  createdAt: Date;
}

export interface AgentLogSinkOptions {
  write: (lines: AgentLogSinkLine[]) => Promise<void>;
  /** how often to write what's waiting */
  flushMs?: number;
  /** at most this many lines wait (the database down): the oldest go first */
  maxPending?: number;
  /** told once per failing stretch (not through the logger: its lines would come back here) */
  onError?: (error: unknown) => void;
}

export interface AgentLogSink {
  stream: Writable;
  /** writes what's waiting now */
  flush(): Promise<void>;
  /** stops the timer and writes what's left */
  close(): Promise<void>;
}

/** The logger's own fields: everything else on a line is the line's data. */
const OWN_FIELDS = new Set(["level", "time", "msg", "app", "module", "agent", "name", "pid", "hostname", "v"]);
export const MAX_MSG_CHARS = 500;
/** A line's data larger than this (as JSON) is kept as its first characters. */
export const MAX_DATA_CHARS = 4000;
const LEVELS = new Set<string>(AGENT_LOG_LEVELS);

/** One pino JSON line as a line to keep, or null (not an agent's, or not a log line). */
export function parseAgentLogLine(text: string): AgentLogSinkLine | null {
  let entry: Record<string, unknown>;
  try {
    entry = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!entry || typeof entry !== "object" || typeof entry.agent !== "string" || !entry.agent) return null;
  const level = typeof entry.level === "string" && LEVELS.has(entry.level) ? (entry.level as AgentLogLevel) : "info";
  const time = typeof entry.time === "string" || typeof entry.time === "number" ? new Date(entry.time) : new Date();
  let data: Record<string, unknown> = Object.fromEntries(Object.entries(entry).filter(([key]) => !OWN_FIELDS.has(key)));
  const json = JSON.stringify(data);
  if (json.length > MAX_DATA_CHARS) data = { truncated: json.slice(0, MAX_DATA_CHARS) };
  return {
    agentId: entry.agent,
    level,
    msg: String(entry.msg ?? "").slice(0, MAX_MSG_CHARS),
    data,
    createdAt: Number.isNaN(time.getTime()) ? new Date() : time,
  };
}

export function createAgentLogSink(options: AgentLogSinkOptions): AgentLogSink {
  const maxPending = options.maxPending ?? 5000;
  let pending: AgentLogSinkLine[] = [];
  let writing: Promise<void> = Promise.resolve();
  let failing = false;
  let partial = "";

  const flush = (): Promise<void> => {
    writing = writing.then(async () => {
      if (!pending.length) return;
      const batch = pending;
      pending = [];
      try {
        await options.write(batch);
        failing = false;
      } catch (error) {
        if (!failing) options.onError?.(error);
        failing = true;
      }
    });
    return writing;
  };

  const timer = setInterval(() => void flush(), options.flushMs ?? 1000);
  timer.unref?.();

  const stream = new Writable({
    decodeStrings: false,
    write(chunk: string | Buffer, _encoding, callback) {
      // pino writes whole lines; split anyway, and keep an unfinished one for the next write
      const text = partial + chunk.toString();
      const parts = text.split("\n");
      partial = parts.pop() ?? "";
      for (const part of parts) {
        if (!part.trim()) continue;
        const line = parseAgentLogLine(part);
        if (line) pending.push(line);
      }
      if (pending.length > maxPending) pending.splice(0, pending.length - maxPending);
      callback();
    },
  });

  return {
    stream,
    flush,
    close: async () => {
      clearInterval(timer);
      await flush();
    },
  };
}
