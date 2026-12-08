import { describe, expect, it } from "vitest";
import { createLead, GPU_RETRY_MS } from "./lead";
import type { GpuEngine } from "./gpu/engine";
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

function lead(startGpu?: () => Promise<GpuEngine>, now: () => number = () => 0) {
  const posted: FromLead[] = [];
  const it = createLead((message) => posted.push(structuredClone(message)), now, startGpu);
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
    // the roster's units, the reinforcements' networks (one per kind), the commander
    expect(after.map((slot) => slot.kind)).toEqual(["infantry", "tank", "tank", "reserve", "reserve", "reserve", "reserve", "reserve", "commander"]);
    expect(after[0]).toEqual(before[0]);
    expect(after[1]).toEqual(before[1]);
    expect(after.slice(3)).toEqual(before.slice(2));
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

  it("plays the battles on the GPU when asked (the same results here: the fake plays them on the CPU)", async () => {
    let batches = 0;
    const fake: GpuEngine = {
      label: "a fake GPU",
      play: async (playConfig, rewards, jobs) => {
        batches += 1;
        return jobs.map((job) => playJob(playConfig, rewards, job));
      },
      destroy: () => {},
    };
    const { lead: it, until, of } = lead(async () => fake);
    it.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 4 });
    it.receive({ type: "engine", engine: "gpu" });
    await until(() => of("engine").length === 1);
    expect(of("engine")[0]).toMatchObject({ engine: "gpu", label: "a fake GPU", problem: null });
    // no battle worker at all: the GPU plays everything
    it.receive({ type: "run", generations: 2 });
    await until(() => of("paused").length === 1);
    expect(batches).toBe(4); // each generation's battles and its evaluation
    const here = createPopulation(config, DEFAULT_REWARDS, { seed: 4 });
    expect(of("generation").map((message) => message.stats)).toEqual([runGeneration(here, () => 0), runGeneration(here, () => 0)]);
  });

  it("falls back on the battle workers when the GPU fails, and says why", async () => {
    const broken: GpuEngine = {
      label: "a broken GPU",
      play: async () => {
        throw new Error("device lost");
      },
      destroy: () => {},
    };
    const { lead: it, until, of } = lead(async () => broken);
    it.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 4 });
    it.receive({ type: "helpers", ports: [helperPort()] });
    it.receive({ type: "engine", engine: "gpu" });
    it.receive({ type: "run", generations: 1 });
    await until(() => of("paused").length === 1);
    expect(of("generation")).toHaveLength(1);
    expect(of("engine").at(-1)).toMatchObject({ engine: "cpu", problem: expect.stringMatching(/device lost/) });
  });

  it("says there's no GPU when its worker has no WebGPU, and plays on the workers", async () => {
    const { lead: it, until, of } = lead();
    it.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 4 });
    it.receive({ type: "helpers", ports: [helperPort()] });
    it.receive({ type: "engine", engine: "gpu" });
    await until(() => of("engine").length === 1);
    expect(of("engine")[0]).toMatchObject({ engine: "cpu", problem: expect.stringMatching(/no WebGPU/) });
    it.receive({ type: "run", generations: 1 });
    await until(() => of("paused").length === 1);
    expect(of("generation")).toHaveLength(1);
  });

  it("keeps the GPU chosen when it can't start for now (a hidden tab), plays on the workers, and tries it again later", async () => {
    let clock = 0;
    let starts = 0;
    let batches = 0;
    const fake: GpuEngine = {
      label: "a fake GPU",
      play: async (playConfig, rewards, jobs) => {
        batches += 1;
        return jobs.map((job) => playJob(playConfig, rewards, job));
      },
      destroy: () => {},
    };
    const { lead: it, until, of } = lead(
      async () => {
        starts += 1;
        if (starts === 1) throw new Error("no adapter");
        return fake;
      },
      () => clock,
    );
    it.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 4 });
    it.receive({ type: "helpers", ports: [helperPort()] });
    it.receive({ type: "engine", engine: "gpu" });
    await until(() => of("engine").length === 1);
    expect(of("engine")[0]).toMatchObject({ engine: "cpu", problem: expect.stringMatching(/no adapter.*again/) });
    // within the wait: on the workers, the GPU not tried
    it.receive({ type: "run", generations: 1 });
    await until(() => of("paused").length === 1);
    expect(starts).toBe(1);
    expect(batches).toBe(0);
    // later: tried again, and on it
    clock = GPU_RETRY_MS + 1;
    it.receive({ type: "run", generations: 1 });
    await until(() => of("paused").length === 2);
    expect(starts).toBe(2);
    expect(batches).toBe(2);
    expect(of("engine").at(-1)).toMatchObject({ engine: "gpu", problem: null });
  });

  it("plays the evaluation against the networks the page chose (blue's own, or a save's fitted to the settings)", async () => {
    const evaluations: (Float32Array[] | null | undefined)[][] = [];
    const fake: GpuEngine = {
      label: "a fake GPU",
      play: async (playConfig, rewards, jobs) => {
        // the evaluation's battles: on maps 101…
        if (jobs.every((job) => job.mapSeed >= 101 && job.mapSeed <= 103)) evaluations.push(jobs.map((job) => job.rivals));
        return jobs.map((job) => playJob(playConfig, rewards, job));
      },
      destroy: () => {},
    };
    const { lead: it, until, of } = lead(async () => fake);
    it.receive({ type: "init", epoch: 1, config, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 4 });
    it.receive({ type: "engine", engine: "gpu" });
    await until(() => of("engine").length === 1);
    it.receive({ type: "run", generations: 1 });
    await until(() => of("paused").length === 1);
    it.receive({ type: "against", against: "mirror" });
    it.receive({ type: "run", generations: 1 });
    await until(() => of("paused").length === 2);
    const saved = saveSlots(createPopulation(config, DEFAULT_REWARDS, { seed: 8 }).slots);
    it.receive({ type: "against", against: saved });
    it.receive({ type: "run", generations: 1 });
    await until(() => of("paused").length === 3);
    expect(evaluations).toHaveLength(3);
    expect(evaluations[0]!.every((rivals) => rivals === null)).toBe(true);
    expect(evaluations[1]!.every((rivals) => rivals?.length === saved.length)).toBe(true);
    expect([...evaluations[2]![0]![0]!]).toEqual(saved[0]!.params.map((value) => Math.fround(value)));
  });

  it("plays self-play's battles (red by networks) on the GPU too", async () => {
    const played: (boolean | undefined)[] = [];
    const fake: GpuEngine = {
      label: "a fake GPU",
      play: async (playConfig, rewards, jobs) => {
        played.push(...jobs.map((job) => (job.rivals ? true : job.rivals === null ? false : undefined)));
        return jobs.map((job) => playJob(playConfig, rewards, job));
      },
      destroy: () => {},
    };
    const { lead: it, until, of } = lead(async () => fake);
    it.receive({ type: "init", epoch: 1, config: { ...config, opponent: "self", selfEvery: 5 }, rewards: DEFAULT_REWARDS, slots: null, keep: false, generation: 0, seed: 4 });
    it.receive({ type: "engine", engine: "gpu" });
    await until(() => of("engine").length === 1);
    it.receive({ type: "run", generations: 1 });
    await until(() => of("paused").length === 1);
    // the generation's battles with red's networks, the evaluation's with red's rules: all on the GPU
    expect(played.filter((each) => each === true).length).toBe(config.population);
    expect(played.filter((each) => each === false).length).toBeGreaterThan(0);
  });
});
