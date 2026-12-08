import { afterEach, describe, expect, it, vi } from "vitest";
import type { FromTrainer, ToTrainer } from "./protocol";
import { DEFAULT_REWARDS } from "./sim";
import { DEFAULT_CONFIG } from "./trainer";

/** The worker's loop, in this process: its `self` is a stand-in that keeps what it posts. */
async function startWorker() {
  const posted: FromTrainer[] = [];
  const scope: { onmessage: ((event: { data: ToTrainer }) => void) | null; postMessage: (message: FromTrainer) => void } = {
    onmessage: null,
    postMessage: (message) => void posted.push(message),
  };
  vi.stubGlobal("self", scope);
  vi.resetModules();
  await import("./trainer.worker");
  const send = (message: ToTrainer) => scope.onmessage!({ data: message });
  const until = (done: () => boolean) => vi.waitFor(() => expect(done()).toBe(true), { timeout: 20_000, interval: 20 });
  return { posted, send, until };
}

const config = { ...DEFAULT_CONFIG, population: 2, duration: 10, blue: { infantry: 1, tank: 1, helicopter: 0, transport: 0, artillery: 0 } };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("lite trainer worker", () => {
  it("plays the generations asked for, then pauses by itself", async () => {
    const { posted, send, until } = await startWorker();
    send({ type: "init", config, rewards: DEFAULT_REWARDS, slots: null, generation: 10, seed: 1 });
    send({ type: "run", generations: 3 });
    await until(() => posted.some((message) => message.type === "paused"));
    const generations = posted.flatMap((message) => (message.type === "generation" ? [message.stats.generation] : []));
    expect(generations).toEqual([11, 12, 13]);
    expect(posted.at(-1)).toEqual({ type: "paused", finished: true });
  });

  it("stops at Pause", async () => {
    const { posted, send, until } = await startWorker();
    send({ type: "init", config, rewards: DEFAULT_REWARDS, slots: null, generation: 0, seed: 1 });
    send({ type: "run", generations: null });
    await until(() => posted.filter((message) => message.type === "generation").length >= 2);
    send({ type: "pause" });
    const count = posted.filter((message) => message.type === "generation").length;
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(posted.filter((message) => message.type === "generation").length).toBe(count);
    expect(posted.at(-1)).toEqual({ type: "paused", finished: false });
  });
});
