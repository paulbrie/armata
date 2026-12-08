import { describe, expect, it } from "vitest";
import { createLead } from "./lead";
import type { FromLead, PortLike, ToBattleWorker } from "./protocol";
import { DEFAULT_REWARDS } from "./sim";
import { createPopulation, DEFAULT_CONFIG, playJob, runGeneration, saveSlots, type LiteConfig } from "./trainer";

const config: LiteConfig = { ...DEFAULT_CONFIG, population: 4, duration: 10, blue: { infantry: 1, tank: 1, helicopter: 0, transport: 0, artillery: 0 } };

/** A battle worker's port, played here a moment later (`stall`: it never answers). */
function helperPort(options: { stall?: boolean; fail?: string } = {}) {
  const port: PortLike & { played: number; closed: boolean } = {
    played: 0,
    closed: false,
    onmessage: null,
    postMessage(message) {
      const play = structuredClone(message) as ToBattleWorker;
      if (play.type !== "play" || options.stall) return;
      setTimeout(() => {
        if (port.closed) return;
        port.played += 1;
        const data = options.fail
          ? { type: "error", id: play.id, message: options.fail }
          : { type: "played", id: play.id, results: play.jobs.map((job) => playJob(play.config, play.rewards, job)) };
        port.onmessage?.({ data } as MessageEvent);
      }, 0);
    },
    close() {
      port.closed = true;
    },
  };
  return port;
}

function lead() {
  const posted: FromLead[] = [];
  const it = createLead((message) => posted.push(structuredClone(message)), () => 0);
  const until = async (done: () => boolean) => {
    for (let tries = 0; tries < 4000 && !done(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 1));
    expect(done()).toBe(true);
  };
  const of = <T extends FromLead["type"]>(type: T) => posted.filter((message): message is Extract<FromLead, { type: T }> => message.type === type);
  return { lead: it, posted, until, of };
}

describe("lite lead", () => {
  it("trains as the one-thread trainer does, its battles shared between its workers", async () => {
    const { lead: it, until, of } = lead();
    const ports = [helperPort(), helperPort(), helperPort()];
    it.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 4 });
    it.receive({ type: "helpers", ports });
    it.receive({ type: "run", generations: 2 });
    await until(() => of("paused").length === 1);
    expect(of("paused")[0]!.finished).toBe(true);
    expect(of("generation").map((message) => message.stats.generation)).toEqual([1, 2]);
    expect(ports.every((port) => port.played > 0)).toBe(true);

    const here = createPopulation(config, DEFAULT_REWARDS, { seed: 4 });
    const expected = [runGeneration(here, () => 0), runGeneration(here, () => 0)];
    expect(of("generation").map((message) => message.stats)).toEqual(expected);
    expect(of("paused")[0]!.slots).toEqual(saveSlots(here.slots));
  });

  it("stops at pause once the generation under way is in, and says so", async () => {
    const { lead: it, until, of } = lead();
    it.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 1 });
    it.receive({ type: "helpers", ports: [helperPort(), helperPort()] });
    it.receive({ type: "run", generations: null });
    await until(() => of("generation").length >= 1);
    it.receive({ type: "pause" });
    await until(() => of("paused").length === 1);
    const count = of("generation").length;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(of("generation")).toHaveLength(count);
    expect(of("paused")[0]).toMatchObject({ finished: false, generation: count });
  });

  it("hands a battle under way to the new workers when they're replaced", async () => {
    const { lead: it, until, of } = lead();
    it.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 1 });
    const stuck = helperPort({ stall: true });
    it.receive({ type: "helpers", ports: [stuck] });
    it.receive({ type: "run", generations: 1 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(of("generation")).toHaveLength(0);
    it.receive({ type: "helpers", ports: [helperPort(), helperPort()] });
    await until(() => of("paused").length === 1);
    expect(stuck.closed).toBe(true);
    expect(of("generation")).toHaveLength(1);
  });

  it("reshapes its own networks to a new roster, keeping those that still have a place", () => {
    const { lead: it, of } = lead();
    it.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 3, seed: 1 });
    const before = of("networks").at(-1)!.slots;
    it.receive({ type: "init", epoch: 1, config: { ...config, blue: { ...config.blue, tank: 2 } }, rewards: DEFAULT_REWARDS, slots: null, keep: true, generation: 3, seed: 2 });
    const after = of("networks").at(-1)!.slots;
    expect(after.map((slot) => slot.kind)).toEqual(["infantry", "tank", "tank", "commander"]);
    expect(after[0]).toEqual(before[0]);
    expect(after[1]).toEqual(before[1]);
    expect(after[3]).toEqual(before[2]);
  });

  it("stops with the reason when a battle fails, and has no workers to play on before it's given some", async () => {
    const { lead: it, until, of } = lead();
    it.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 1 });
    it.receive({ type: "run", generations: null });
    await until(() => of("error").length === 1);
    expect(of("error")[0]!.message).toMatch(/No battle worker/);
    it.receive({ type: "helpers", ports: [helperPort({ fail: "out of memory" })] });
    it.receive({ type: "run", generations: null });
    await until(() => of("error").length === 2);
    expect(of("error")[1]!.message).toBe("out of memory");
  });
});
