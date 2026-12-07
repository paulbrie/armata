import { afterEach, describe, expect, it } from "vitest";
import { TerminalHub } from "@/lib/terminal/hub";

// real shells on a real pseudo-terminal (util-linux's `script`, as on the server)
const options = { cwd: process.cwd(), env: { ...process.env }, shell: "/bin/sh" };
const text = (data: string) => Buffer.from(data, "base64").toString("utf8");

/** Reads until `pattern` shows (or the shell ends), from `after`. */
async function readUntil(hub: TerminalHub, id: string, pattern: RegExp, after = 0): Promise<{ seen: string; next: number }> {
  let seen = "";
  let next = after;
  for (let i = 0; i < 40 && !pattern.test(seen); i++) {
    const output = await hub.output("admin", id, next, { waitMs: 250 });
    seen += text(output.data);
    next = output.next;
    if (output.ended) break;
  }
  return { seen, next };
}

describe("TerminalHub (the admin's web terminal)", () => {
  let hub: TerminalHub;
  afterEach(() => hub?.closeAll());

  it("runs a shell on a terminal of the asked size, and resizes it", async () => {
    hub = new TerminalHub();
    const { id } = hub.open("admin", { cols: 90, rows: 20 }, options);
    hub.write("admin", id, "echo hel''lo; stty size\n");
    const first = await readUntil(hub, id, /20 90/);
    expect(first.seen).toContain("hello");
    expect(first.seen).toMatch(/20 90/);

    hub.resize("admin", id, { cols: 120, rows: 33 });
    hub.write("admin", id, "stty size\n");
    const second = await readUntil(hub, id, /33 120/, first.next);
    expect(second.seen).toMatch(/33 120/);
  });

  it("keeps a shell to its owner, and reports its end", async () => {
    hub = new TerminalHub();
    const { id } = hub.open("admin", { cols: 80, rows: 24 }, options);
    expect(() => hub.write("someone-else", id, "ls\n")).toThrow(/not found/);
    expect(hub.list("someone-else")).toEqual([]);

    hub.write("admin", id, "exit 3\n");
    let last = await hub.output("admin", id, 0, { waitMs: 250 });
    for (let i = 0; i < 40 && !last.ended; i++) last = await hub.output("admin", id, last.next, { waitMs: 250 });
    expect(last).toMatchObject({ ended: true, exitCode: 3 });
    expect(() => hub.write("admin", id, "ls\n")).toThrow(/ended/);
  });

  it("closes idle shells", async () => {
    let now = 1_000_000;
    hub = new TerminalHub(() => now);
    const { id } = hub.open("admin", { cols: 80, rows: 24 }, options);
    expect(hub.list("admin")).toHaveLength(1);
    now += 31 * 60_000;
    hub.sweep();
    expect(hub.list("admin")).toEqual([]);
    expect(() => hub.write("admin", id, "ls\n")).toThrow(/not found/);
  });
});
