import { describe, expect, it } from "vitest";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import { createLead } from "../lead";
import type { FromLead } from "../protocol";
import { DEFAULT_REWARDS } from "../sim";
import { DEFAULT_CONFIG, type LiteConfig } from "../trainer";
import { mapKeyOf, type MapRef, type ToArmataWorker } from "./protocol";
import { threadPort } from "./thread-port";

const config: LiteConfig = { ...DEFAULT_CONFIG, population: 4, duration: 10, hidden: 8, maps: 3 };
const fakeMap = (map: MapRef): WasmMapSource => ({ key: mapKeyOf(map), side: "blue", player: "blue-1", scenario: "{}", replay: "[]", tick: 0, briefing: {} });

/** A thread that takes battles and never answers (it's about to die): what it was handed. */
function silentThread() {
  const sent: ToArmataWorker[] = [];
  const thread = threadPort((message) => sent.push(message), () => {});
  return { thread, sent };
}

function run(ports: ReturnType<typeof silentThread>["thread"]["port"][]) {
  const posted: FromLead[] = [];
  const lead = createLead((message) => posted.push(message), () => 0, async (map) => fakeMap(map));
  lead.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 4 });
  lead.receive({ type: "helpers", ports });
  lead.receive({ type: "run", generations: null });
  const until = async (done: () => boolean) => {
    for (let tries = 0; tries < 2000 && !done(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 1));
    expect(done()).toBe(true);
  };
  return { posted, until };
}

describe("threadPort (#946: a game thread that dies)", () => {
  it("fails the battle it was playing: the lead stops with that error instead of waiting for ever", async () => {
    const { thread, sent } = silentThread();
    const { posted, until } = run([thread.port]);
    await until(() => sent.some((message) => message.type === "play"));
    thread.died("out of memory");
    await until(() => posted.some((message) => message.type === "error"));
    expect(posted.find((message) => message.type === "error")).toMatchObject({ type: "error", message: "a game thread died: out of memory" });
  });

  it("fails a battle handed to it once it's dead (it died idle, or before it started)", async () => {
    const { thread, sent } = silentThread();
    thread.died("it exited (code 1)");
    const { posted, until } = run([thread.port]);
    await until(() => posted.some((message) => message.type === "error"));
    expect(posted.find((message) => message.type === "error")).toMatchObject({ message: "a game thread died: it exited (code 1)" });
    expect(sent).toEqual([]);
  });

  it("passes what a living thread says on, and fails nothing it already answered", async () => {
    const { thread } = silentThread();
    const seen: unknown[] = [];
    thread.port.onmessage = (event) => seen.push(event.data);
    thread.port.postMessage({ type: "play", id: 7, config, rewards: DEFAULT_REWARDS, jobs: [], mapKey: "1:easy" } satisfies ToArmataWorker);
    thread.receive({ type: "played", id: 7, results: [] });
    thread.died("gone");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seen).toEqual([{ type: "played", id: 7, results: [] }]);
  });
});
