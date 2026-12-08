import type { GpuEngine } from "./gpu/engine";
import type { FromBattleWorker, FromLead, LiteEngine, PortLike, ToLead } from "./protocol";
import type { BattleResult, RewardWeights } from "./sim";
import {
  applyGeneration,
  createPopulation,
  evaluationJobs,
  planGeneration,
  rivalsFrom,
  saveSlots,
  summarizeEvaluation,
  type BattleJob,
  type EvaluationRivals,
  type LiteConfig,
  type Population,
  type SavedSlot,
} from "./trainer";

/**
 * #469, the lite training's lead, in its own worker (`lead.worker.ts`): it holds the networks, plans a generation,
 * hands its battles out to the battle workers (one at a time, to whichever is free), updates the networks, has the
 * evaluation played, and tells the page the numbers. Nothing of it runs on the page's thread. Pure: no `self`, so a
 * test drives it in-process.
 */

/** How often a running training sends the networks (the page keeps them for the view and the browser's copy). */
export const NETWORKS_EVERY_MS = 2000;
/** How long the battles stay on the workers after the GPU couldn't start or failed, before it's tried again. */
export const GPU_RETRY_MS = 30_000;

interface Helper {
  port: PortLike;
  /** the battle it's playing: the message's id and the job's index in the batch */
  pending: { id: number; index: number } | null;
}

interface Batch {
  config: LiteConfig;
  rewards: RewardWeights;
  jobs: BattleJob[];
  results: BattleResult[];
  /** jobs not handed out yet (or handed back: their worker was replaced) */
  queue: number[];
  done: number;
  resolve: (results: BattleResult[]) => void;
  reject: (error: Error) => void;
}

/** What the lead says, before it's stamped with its epoch. */
type Said = FromLead extends infer Message ? (Message extends unknown ? Omit<Message, "epoch"> : never) : never;

/**
 * `startGpu`: the GPU engine, when the lead's worker has WebGPU (#470: the battles played there instead of on the
 * battle workers; any failure of it falls back on them, and says so).
 */
export function createLead(postStamped: (message: FromLead) => void, now: () => number = () => Date.now(), startGpu?: () => Promise<GpuEngine>) {
  let epoch = 0;
  const post = (message: Said) => postStamped({ ...message, epoch } as FromLead);
  let population: Population | null = null;
  let helpers: Helper[] = [];
  let batch: Batch | null = null;
  let messages = 0;
  let running = false;
  let remaining: number | null = null;
  let looping = false;
  let networksAt = 0;
  let engine: LiteEngine = "cpu";
  let gpu: Promise<GpuEngine | null> | null = null;
  /** when the GPU last couldn't start or failed: the workers play until GPU_RETRY_MS later, then it's tried again */
  let gpuFailedAt = Number.NEGATIVE_INFINITY;
  /** who red is in the evaluation (the page's choice), and kept networks fitted to the settings they were fitted for */
  let against: SavedSlot[] | "mirror" | null = null;
  let fitted: { shape: string; rivals: Float32Array[] } | null = null;
  const evaluationRivals = (config: LiteConfig): EvaluationRivals => {
    if (against === null || against === "mirror") return against;
    const shape = JSON.stringify([config.hidden, config.blue]);
    if (fitted?.shape !== shape) fitted = { shape, rivals: rivalsFrom(config, against).rivals };
    return fitted.rivals;
  };

  /**
   * The GPU engine, started the first time it's wanted. Null when it can't be: for good without WebGPU (the
   * workers then), else for now (a hidden tab may be refused an adapter, a device may be lost): tried again later,
   * the person's choice kept.
   */
  function gpuEngine(): Promise<GpuEngine | null> {
    gpu ??= (async () => {
      try {
        if (!startGpu) throw new Error("this browser has no WebGPU");
        const started = await startGpu();
        post({ type: "engine", engine: "gpu", label: started.label, problem: null });
        return started;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        if (!startGpu) {
          engine = "cpu";
          post({ type: "engine", engine: "cpu", label: null, problem: `No GPU: ${reason}` });
        } else {
          gpuFailedAt = now();
          post({ type: "engine", engine: "cpu", label: null, problem: `The GPU couldn't start (${reason}): on the CPU, trying it again in ${GPU_RETRY_MS / 1000} s` });
        }
        return null;
      }
    })();
    const attempt = gpu;
    // (a start that failed is forgotten, so a later one tries again)
    void attempt.then((started) => {
      if (!started && gpu === attempt) gpu = null;
    });
    return attempt;
  }

  const networks = () => (population ? saveSlots(population.slots) : []);

  function feed(helper: Helper) {
    if (!batch || helper.pending) return;
    const index = batch.queue.shift();
    if (index === undefined) return;
    messages += 1;
    helper.pending = { id: messages, index };
    helper.port.postMessage({ type: "play", id: messages, config: batch.config, rewards: batch.rewards, jobs: [batch.jobs[index]!] });
  }

  function listen(helper: Helper) {
    helper.port.onmessage = (event: MessageEvent) => {
      const answer = event.data as FromBattleWorker;
      const pending = helper.pending;
      if (!pending || answer.id !== pending.id || !batch) return;
      helper.pending = null;
      if (answer.type === "error") {
        const failed = batch;
        batch = null;
        failed.reject(new Error(answer.message));
        return;
      }
      batch.results[pending.index] = answer.results[0]!;
      batch.done += 1;
      if (batch.done === batch.jobs.length) {
        const finished = batch;
        batch = null;
        finished.resolve(finished.results);
      } else feed(helper);
    };
  }

  function setHelpers(ports: PortLike[]) {
    for (const helper of helpers) {
      // a battle under way on a worker that's going: someone else plays it
      if (helper.pending && batch) batch.queue.unshift(helper.pending.index);
      helper.port.onmessage = null;
      helper.port.close();
    }
    helpers = ports.map((port) => ({ port, pending: null }));
    for (const helper of helpers) listen(helper);
    for (const helper of helpers) feed(helper);
  }

  /** The battles played on the GPU, or on the workers; their results in the jobs' order. */
  async function playAll(config: LiteConfig, rewards: RewardWeights, jobs: BattleJob[]): Promise<BattleResult[]> {
    if (engine === "gpu" && (gpu || now() - gpuFailedAt >= GPU_RETRY_MS)) {
      const started = await gpuEngine();
      if (started && engine === "gpu") {
        try {
          return await started.play(config, rewards, jobs);
        } catch (error) {
          // the GPU failed (lost, out of memory…): the workers carry on, the GPU is tried again later
          gpu = null;
          gpuFailedAt = now();
          started.destroy();
          post({ type: "engine", engine: "cpu", label: null, problem: `The GPU failed (${error instanceof Error ? error.message : String(error)}): on the CPU, trying it again in ${GPU_RETRY_MS / 1000} s` });
        }
      }
    }
    return playOnWorkers(config, rewards, jobs);
  }

  /** The battles played on the battle workers. */
  function playOnWorkers(config: LiteConfig, rewards: RewardWeights, jobs: BattleJob[]): Promise<BattleResult[]> {
    if (jobs.length === 0) return Promise.resolve([]);
    if (helpers.length === 0) return Promise.reject(new Error("No battle worker to play on"));
    return new Promise((resolve, reject) => {
      batch = { config, rewards, jobs, results: new Array<BattleResult>(jobs.length), queue: jobs.map((_, index) => index), done: 0, resolve, reject };
      for (const helper of helpers) feed(helper);
    });
  }

  function stopped(finished: boolean) {
    post({ type: "paused", finished, generation: population?.generation ?? 0, slots: networks() });
  }

  async function loop() {
    if (looping) return;
    looping = true;
    try {
      while (running && population) {
        const current = population;
        const started = now();
        const plan = planGeneration(current);
        const results = await playAll(plan.config, plan.rewards, plan.jobs);
        if (population !== current) continue; // new networks meanwhile: start over with them
        const meanReward = applyGeneration(current, plan, results);
        const evaluation = await playAll(plan.config, plan.rewards, evaluationJobs(current, undefined, evaluationRivals(current.config)));
        if (population !== current) continue;
        post({
          type: "generation",
          stats: { generation: current.generation, meanReward, ...summarizeEvaluation(current, evaluation), ms: Math.round(now() - started) },
        });
        if (remaining !== null) {
          remaining -= 1;
          if (remaining <= 0) {
            running = false;
            remaining = null;
            stopped(true);
            return;
          }
        }
        if (now() - networksAt >= NETWORKS_EVERY_MS) {
          networksAt = now();
          post({ type: "networks", slots: networks(), generation: current.generation });
        }
      }
      // paused (the generation under way finished first): the networks as they ended
      if (!running) stopped(false);
    } catch (error) {
      running = false;
      remaining = null;
      batch = null;
      post({ type: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      looping = false;
    }
  }

  return {
    receive(message: ToLead) {
      switch (message.type) {
        case "init": {
          epoch = message.epoch;
          const kept = message.keep ? networks() : (message.slots ?? undefined);
          population = createPopulation(message.config, message.rewards, { seed: message.seed, saved: kept, generation: message.generation });
          // a generation under way for the networks before is dropped: its batch with them
          if (batch) {
            const dropped = batch;
            batch = null;
            for (const helper of helpers) helper.pending = null;
            dropped.resolve(dropped.results);
          }
          post({ type: "networks", slots: networks(), generation: population.generation });
          break;
        }
        case "helpers":
          setHelpers(message.ports);
          break;
        case "run":
          remaining = message.generations;
          running = true;
          void loop();
          break;
        case "pause":
          if (!running) break;
          running = false;
          remaining = null;
          // between generations already: say so now; else once the one under way is in
          if (!looping) stopped(false);
          break;
        case "tune":
          if (population) {
            population.config = message.config;
            population.rewards = message.rewards;
          }
          break;
        case "networks":
          post({ type: "networks", slots: networks(), generation: population?.generation ?? 0, request: message.request });
          break;
        case "against":
          against = message.against;
          fitted = null;
          break;
        case "engine":
          engine = message.engine;
          if (engine === "gpu") {
            // started before: say so again (the first start says it itself; a GPU that failed is tried again)
            const before = gpu;
            void gpuEngine().then((started) => {
              if (before && started && engine === "gpu") post({ type: "engine", engine: "gpu", label: started.label, problem: null });
            });
          } else post({ type: "engine", engine: "cpu", label: null, problem: null });
          break;
      }
    },
  };
}
