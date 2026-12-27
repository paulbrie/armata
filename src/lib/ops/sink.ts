import { AsyncLocalStorage } from "node:async_hooks";
import { redactOps } from "./redact";

export type LogRow = { time: Date; level: string; process: "worker" | "server"; line: string };

export function createOpsSink(store: (rows: LogRow[]) => Promise<void>, capacity = 500) {
  const writing = new AsyncLocalStorage<boolean>();
  let queue: LogRow[] = [];
  let active: Promise<void> | undefined;
  let dropped = 0;
  let source: LogRow["process"] = "server";
  return {
    worker() { source = "worker"; },
    get dropped() { return dropped; },
    write(raw: string) {
      if (writing.getStore()) return;
      if (queue.length >= capacity || raw.length > 65536) {
        dropped++;
        return;
      }
      try {
        const entry = JSON.parse(raw);
        const bytes = Buffer.from(JSON.stringify(redactOps(entry)));
        const line = bytes.length > 4096 ? bytes.subarray(0, 4090).toString() + "…" : bytes.toString();
        queue.push({ time: new Date(), process: source, level: entry.level, line });
      } catch {
        dropped++;
      }
    },
    flush() {
      if (active || !queue.length) return active ?? Promise.resolve();
      const batch = queue;
      queue = [];
      active = writing.run(true, async () => store(batch))
        .catch(() => { dropped += batch.length; })
        .finally(() => { active = undefined; });
      return active;
    },
  };
}

export async function drainOpsSink(sink: Pick<ReturnType<typeof createOpsSink>, "flush">) {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      // A periodic flush may already be writing the previous batch.
      sink.flush().then(() => sink.flush()),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, 2000); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
