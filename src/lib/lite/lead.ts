import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import { ARMATA_LAYOUT } from "./armata/trainer";
import { mapKeyOf, mapOfJob, MAPS_PER_WORKER, type FromArmataWorker, type MapRef } from "./armata/protocol";
import type { FromLead, GenerationProgress, PortLike, ToLead } from "./protocol";
import type { BattleResult, RewardWeights } from "./sim";
import {
  againstOf,
  applyGeneration,
  createPopulation,
  eliteFromSaved,
  evaluationJobs,
  judgeElite,
  planGeneration,
  rivalsFrom,
  savedBestOf,
  saveSlots,
  summarizeEvaluation,
  type BattleJob,
  type Elite,
  type EvaluationRivals,
  type EvaluationStats,
  type LiteConfig,
  type Population,
  type PoolRivals,
  type PoolSave,
  type SavedBest,
  type SavedSlot,
} from "./trainer";

/**
 * #469, the lite training's lead, in its own worker (`lead.worker.ts`): it holds the networks, plans a generation,
 * hands its battles out to the battle workers (one at a time, to whichever is free), updates the networks, has the
 * evaluation played, and tells the page the numbers. Nothing of it runs on the page's thread. Pure: no `self`, so a
 * test drives it in-process.
 *
 * #733: the battles are Armata's, played by its engine in the battle workers (`armata/battle-worker.ts`), on maps the
 * server makes. The lead loads each map once (`loadMap`) and sends it to a worker with the first battle it plays
 * there (a worker keeps `MAPS_PER_WORKER`).
 */

/** How often a running training sends the networks (the page keeps them for the view and the browser's copy). */
export const NETWORKS_EVERY_MS = 2000;
/** #733: how often, at most, it says where the generation under way is (each core's battle) */
export const PROGRESS_EVERY_MS = 400;

interface Helper {
  port: PortLike;
  /** the battle it's playing: the message's id and the job's index in the batch */
  pending: { id: number; index: number } | null;
  /** the maps it has, the latest used last */
  maps: string[];
  /** #733: the battle it plays (its map, seconds of fighting so far), and the battles it played this generation */
  playing: { mapSeed: number; fightingS: number } | null;
  played: number;
}

interface Batch {
  /** #733: the generation's training battles, or its evaluation */
  phase: "training" | "evaluation";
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

/** `loadMap`: a map's tick-0 state from the server (`/api/lab/maps/:seed`). */
export function createLead(postStamped: (message: FromLead) => void, now: () => number = () => Date.now(), loadMap?: (map: MapRef) => Promise<WasmMapSource>, onJudged?: (candidate: SavedBest) => void) {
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
  /** #733: the generation under way's progress, told at most every PROGRESS_EVERY_MS (a timer set while one waits) */
  let progressAt = 0;
  let progressTimer: ReturnType<typeof setTimeout> | null = null;
  let generationNow = 0;
  const progressOf = (): GenerationProgress | null =>
    batch
      ? {
          generation: generationNow,
          phase: batch.phase,
          done: batch.done,
          total: batch.jobs.length,
          cores: helpers.map((helper) => ({
            mapSeed: helper.playing?.mapSeed ?? null,
            fightingS: helper.playing?.fightingS ?? 0,
            duration: batch!.config.duration,
            played: helper.played,
          })),
        }
      : null;
  function tellProgress() {
    if (progressTimer) return;
    const wait = Math.max(0, PROGRESS_EVERY_MS - (now() - progressAt));
    const send = () => {
      progressTimer = null;
      progressAt = now();
      const progress = progressOf();
      if (progress) post({ type: "progress", progress });
    };
    if (wait === 0) send();
    else progressTimer = setTimeout(send, wait);
  }
  /** the maps loaded (or loading), by key: each loaded once for every worker */
  const maps = new Map<string, Promise<WasmMapSource>>();
  /** who red is in the evaluation (the page's choice), and kept networks fitted to the settings they were fitted for */
  let against: SavedSlot[] | "mirror" | "sentinel" | "pool" | null = null;
  let fitted: { shape: string; rivals: Float32Array[] } | null = null;
  const evaluationRivals = (config: LiteConfig): EvaluationRivals => {
    if (against === null || against === "mirror" || against === "sentinel" || against === "pool") return against;
    const shape = JSON.stringify([config.hidden]);
    if (fitted?.shape !== shape) fitted = { shape, rivals: rivalsFrom(config, against, ARMATA_LAYOUT).rivals };
    return fitted.rivals;
  };

  /** a pool's kept networks (its `save:<id>` entries), and fitted to the settings they were fitted for */
  let poolSaves = new Map<string, PoolSave>();
  let poolFitted: { shape: string; rivals: PoolRivals } | null = null;
  const poolRivals = (config: LiteConfig): PoolRivals => {
    const shape = JSON.stringify([config.hidden, [...poolSaves.keys()]]);
    if (poolFitted?.shape !== shape) {
      poolFitted = { shape, rivals: new Map([...poolSaves].map(([entry, save]) => [entry, { brains: rivalsFrom(config, save.slots, ARMATA_LAYOUT).rivals, settings: save.settings }])) };
    }
    return poolFitted.rivals;
  };

  const networks = () => (population ? saveSlots(population.slots) : []);

  /** the last evaluation (`evalEvery`: the generations between show it), and the best one so far, with its networks */
  let lastEvaluation: { generation: number; stats: EvaluationStats } | null = null;
  let elite: Elite | null = null;
  /** changes of the evaluation (settings, against, the pool's saves): one during an evaluation leaves it unshown */
  let evaluationChanges = 0;
  /** the best evaluation's numbers: after going back to its networks, the generations between show them */
  let eliteStats: { generation: number; stats: EvaluationStats } | null = null;
  /**
   * what of the settings an evaluation is played with: a change judges the next generation afresh (#947: the armies
   * too, they say which map each seed is and are part of `evaluationKey`)
   */
  const judgedWith = (config: LiteConfig) =>
    JSON.stringify([config.evalMaps, config.sameMap, config.mapSeed, config.opponent, config.pool, config.difficulty, config.duration, config.funding, config.mapSize, config.zones, config.links, config.filterRequests, config.drill, config.armies, config.experts, config.ruleSets]);
  /** what an evaluation was: a different one (maps, opponents, East's settings) starts the best over */
  const evaluationKey = (config: LiteConfig, jobs: readonly BattleJob[]) =>
    JSON.stringify([
      jobs.map((job) => [job.mapSeed, job.opponent ?? "", job.rivalScript ?? "", job.difficulty ?? "", job.rivals ? "networks" : "", ...(job.rivalLinks && job.rivalLinks !== "off" ? [job.rivalLinks, job.rivalFilterRequests] : [])]),
      config.duration,
      config.difficulty,
      config.funding,
      config.mapSize,
      config.zones,
      ...(config.links && config.links !== "off" ? [config.links, config.filterRequests] : []),
      // #930: a drill's army is another evaluation (saves before it: none, as `{}`)
      ...(Object.keys(config.drill ?? {}).length ? [config.drill] : []),
      // #945: experts play some kinds by hand-written rules: another evaluation (saves before them: none)
      ...(config.experts?.length ? [config.experts] : []),
      // #945: rule sets likewise (another set: another evaluation)
      ...(config.ruleSets?.length ? [config.ruleSets] : []),
      // #945: other armies than US alone are another evaluation (saves before them: US)
      ...(config.armies && (config.armies.length !== 1 || config.armies[0] !== "us") ? [config.armies] : []),
    ]);

  function mapFor(ref: MapRef): Promise<WasmMapSource> {
    const key = mapKeyOf(ref);
    let map = maps.get(key);
    if (!map) {
      if (!loadMap) return Promise.reject(new Error("No maps to play on"));
      map = loadMap(ref);
      // a map that couldn't be had is asked for again next time
      map.catch(() => maps.delete(key));
      maps.set(key, map);
    }
    return map;
  }

  function feed(helper: Helper) {
    if (!batch || helper.pending) return;
    const index = batch.queue.shift();
    if (index === undefined) return;
    const current = batch;
    messages += 1;
    const id = messages;
    helper.pending = { id, index };
    const job = current.jobs[index]!;
    helper.playing = { mapSeed: job.mapSeed, fightingS: 0 };
    tellProgress();
    const key = mapKeyOf(mapOfJob(current.config, job));
    const message = { type: "play" as const, id, config: current.config, rewards: current.rewards, jobs: [job], mapKey: key };
    if (helper.maps.includes(key)) {
      helper.maps = [...helper.maps.filter((each) => each !== key), key];
      helper.port.postMessage(message);
      return;
    }
    mapFor(mapOfJob(current.config, job)).then(
      (map) => {
        // the batch or the worker changed meanwhile: this battle is someone else's now
        if (batch !== current || helper.pending?.id !== id || !helpers.includes(helper)) return;
        const drop = helper.maps.length >= MAPS_PER_WORKER ? helper.maps.slice(0, helper.maps.length - MAPS_PER_WORKER + 1) : [];
        helper.maps = [...helper.maps.filter((each) => !drop.includes(each)), key];
        helper.port.postMessage({ ...message, map, ...(drop.length ? { drop } : {}) });
      },
      (error: unknown) => {
        if (batch !== current) return;
        batch = null;
        current.reject(new Error(`The map ${key} couldn't be had: ${error instanceof Error ? error.message : String(error)}`));
      },
    );
  }

  function listen(helper: Helper) {
    helper.port.onmessage = (event: MessageEvent) => {
      const answer = event.data as FromArmataWorker;
      if (answer.type === "progress") {
        if (helper.pending?.id === answer.id && helper.playing) {
          helper.playing.fightingS = answer.fightingS;
          tellProgress();
        }
        return;
      }
      if (answer.type !== "played" && answer.type !== "error") return;
      const pending = helper.pending;
      if (!pending || answer.id !== pending.id || !batch) return;
      helper.pending = null;
      helper.playing = null;
      helper.played += 1;
      tellProgress();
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
    helpers = ports.map((port) => ({ port, pending: null, maps: [], playing: null, played: 0 }));
    for (const helper of helpers) listen(helper);
    for (const helper of helpers) feed(helper);
  }

  /** The battles played on the battle workers; their results in the jobs' order. */
  function playAll(phase: Batch["phase"], config: LiteConfig, rewards: RewardWeights, jobs: BattleJob[]): Promise<BattleResult[]> {
    if (jobs.length === 0) return Promise.resolve([]);
    if (helpers.length === 0) return Promise.reject(new Error("No battle worker to play on"));
    return new Promise((resolve, reject) => {
      batch = { phase, config, rewards, jobs, results: new Array<BattleResult>(jobs.length), queue: jobs.map((_, index) => index), done: 0, resolve, reject };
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
        const pool = poolRivals(current.config);
        const plan = planGeneration(current, pool);
        generationNow = current.generation + 1;
        for (const helper of helpers) helper.played = 0;
        const results = await playAll("training", plan.config, plan.rewards, plan.jobs);
        if (population !== current) continue; // new networks meanwhile: start over with them
        const meanReward = applyGeneration(current, plan, results);
        const trained = plan.jobs.some((job) => job.opponent) ? { trained: againstOf(results, plan.jobs) } : {};
        // judged every `evalEvery` generations, and a run's last (and the first, with nothing to show yet)
        const due = !lastEvaluation || current.generation % Math.max(1, plan.config.evalEvery) === 0 || remaining === 1;
        let evaluated: EvaluationStats & { judged?: number; reverted?: number };
        if (due) {
          const judged = evaluationJobs(current, undefined, evaluationRivals(plan.config), pool);
          const changes = evaluationChanges;
          const evaluation = await playAll("evaluation", plan.config, plan.rewards, judged);
          if (population !== current) continue;
          evaluated = summarizeEvaluation(current, evaluation, judged);
          // the evaluation changed while it played: shown this once, the next generation judged afresh
          lastEvaluation = changes === evaluationChanges ? { generation: current.generation, stats: evaluated } : null;
          const key = evaluationKey(plan.config, judged);
          // Headless callers can keep the judged weights before keepBest restores another generation.
          onJudged?.({ key, generation: current.generation, wins: evaluated.wins, maps: evaluated.maps, slots: networks() });
          const verdict = judgeElite(current, elite, key, evaluated.wins, evaluated.maps);
          if (verdict.elite !== elite) {
            eliteStats = { generation: current.generation, stats: evaluated };
            post({ type: "best", best: savedBestOf(verdict.elite, current) });
          }
          if (verdict.reverted) {
            evaluated = { ...evaluated, reverted: verdict.elite.generation };
            // the networks now are the best's: so are the numbers the generations between show
            if (eliteStats) lastEvaluation = eliteStats;
          }
          elite = verdict.elite;
        } else evaluated = { ...lastEvaluation!.stats, judged: lastEvaluation!.generation };
        const best = elite ? { best: { generation: elite.generation, wins: elite.wins, maps: elite.maps } } : {};
        post({
          type: "generation",
          stats: { generation: current.generation, meanReward, ...evaluated, ...trained, ...best, ms: Math.round(now() - started) },
        });
        // back to the best networks: the page has them at once
        if (evaluated.reverted !== undefined) {
          networksAt = now();
          post({ type: "networks", slots: networks(), generation: current.generation });
        }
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
          population = createPopulation(message.config, message.rewards, { seed: message.seed, saved: kept, generation: message.generation, layout: ARMATA_LAYOUT });
          // new networks: judged afresh; the best so far the save's (it was kept), else theirs to set
          lastEvaluation = null;
          elite = eliteFromSaved(population, message.best);
          eliteStats = null;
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
            // another evaluation: the next generation is judged afresh
            if (judgedWith(message.config) !== judgedWith(population.config)) {
              lastEvaluation = null;
              evaluationChanges += 1;
            }
            population.config = message.config;
            population.rewards = message.rewards;
          }
          break;
        case "networks":
          post({ type: "networks", slots: networks(), generation: population?.generation ?? 0, request: message.request });
          break;
        case "pool":
          poolSaves = new Map(message.saves.map((save) => [save.entry, save]));
          poolFitted = null;
          // a pool of saves alone is evaluated against them: judged afresh
          lastEvaluation = null;
          evaluationChanges += 1;
          break;
        case "against":
          against = message.against;
          fitted = null;
          elite = null;
          eliteStats = null;
          lastEvaluation = null;
          evaluationChanges += 1;
          break;
      }
    },
  };
}
