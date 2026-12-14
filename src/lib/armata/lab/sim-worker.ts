/// <reference lib="webworker" />
import * as frames from "armata-vendor/frame_reader.js";
import * as views from "armata-vendor/observation.ts";
import { duelMapKey, mapKey } from "@/lib/armata/sim/maps";
import { playDuel, playEpisode, type EpisodeDecision } from "@/lib/armata/sim/episode";
import { WasmBackend, type GameEngine, type WasmGame, type WasmMapSource } from "@/lib/armata/sim/wasm";
import { frameOf, killKey, killsOf, reportOf, sceneOf, type BattleFrame, type BattleKill } from "@/lib/armata/sim/frames";
import { PlainViewSchema } from "@/schemas/armata/view";
import { decoderFactory, type ViewDecoder } from "@/lib/armata/view-decoder";
import { loadDecoderModules } from "@/lib/armata/lab/decoder-loader";
import { TnnCommander } from "@/lib/armata/tnn/commander";
import { withHold } from "@/lib/armata/tnn/hold";
import { PlaybookCommander } from "@/lib/armata/playbook/playbook";
import { TacticianCommander } from "@/lib/armata/commanders/tactician";
import type { Commander } from "@/lib/armata/commanders/types";
import { INPUT_VERSION } from "@/lib/armata/tnn/features";
import { loadEngine } from "@/lib/armata/lab/engine";
import type { FromWorker, GameJob, RivalJob, ToWorker, WorkerMemory } from "@/lib/armata/lab/protocol";

/** A hand-written strategy: the playbook's, or the scripted agents' rules (#468: `{"commander":"tactician",…}`). */
const handWritten = (settings: Record<string, unknown>): Commander =>
  settings.commander === "tactician" ? new TacticianCommander(settings) : new PlaybookCommander(settings);

/** The job's network as our commander, with its what-if rule on top if it has one. */
function commanderOf(job: GameJob, name: string): Commander {
  if (job.playbook) return handWritten(job.playbook);
  const network = new TnnCommander({ name, hidden: job.hidden, weights: job.weights, inputVersion: job.version ?? INPUT_VERSION }, job.play);
  return job.hold ? withHold(network, job.hold) : network;
}

/** A duel's other commander (#416). */
function rivalOf(rival: RivalJob): Commander {
  if (rival.playbook) return handWritten(rival.playbook);
  return new TnnCommander({ name: "rival", hidden: rival.hidden, weights: rival.weights, inputVersion: rival.version ?? INPUT_VERSION });
}

/**
 * A lab game worker (bundled into public/lab/sim-worker.js by `npm run lab:build`): Armata's engine, loaded
 * from the live site, and Armata's decoder, bundled from vendor/. It plays one game at a time, as the page asks:
 * a fresh battle on the map, the network as our commander, the built-in AI as the other side.
 */

declare const self: DedicatedWorkerGlobalScope;

const post = (message: FromWorker) => self.postMessage(message);
const maps = new Map<string, WasmMapSource>();
let ready: Promise<{ engine: GameEngine; decoders: () => ViewDecoder }> | null = null;
let decoderMemory: WebAssembly.Memory | null = null;

const MB = 1024 * 1024;
/** The worker's WebAssembly memories now (they never shrink: what the tab holds for this worker). */
const memoryOf = (engine: GameEngine): WorkerMemory => ({
  engineMB: Math.round(engine.memory.buffer.byteLength / MB),
  decoderMB: Math.round((decoderMemory?.buffer.byteLength ?? 0) / MB),
});

async function loadDecoder(): Promise<() => ViewDecoder> {
  // #945: armata.game's current decoder as the server keeps it, else the bundled one
  const loaded = await loadDecoderModules({ frames, views }, self.location.href);
  const { memory } = loaded.frames.initSync({ module: await WebAssembly.compile(loaded.wasm) });
  decoderMemory = memory;
  return decoderFactory(loaded.frames, loaded.views, memory);
}

/** A training game's clock and score go to the page every this many seconds of battle, at most every PROGRESS_MS. */
const PROGRESS_EVERY_S = 5;
const PROGRESS_MS = 400;

async function play(id: number, message: Extract<ToWorker, { type: "game" }>): Promise<void> {
  if (!ready) throw new Error("the worker was not started");
  const { engine, decoders } = await ready;
  for (const key of message.drop ?? []) maps.delete(key);
  if (message.map) maps.set(message.mapKey, message.map);
  const { job } = message;
  const backend = new WasmBackend(engine, decoders, async (settings, side) => {
    // a duel's map is one for both sides, sent as blue's (the page's key: the map's and its side)
    const key = job.rival ? `${duelMapKey(settings)}-blue` : `${mapKey(settings)}-${side}`;
    const map = maps.get(key);
    if (!map) throw new Error(`the page did not send the map ${key}`);
    return map;
  });
  if (job.rival) return duel(id, backend, engine, job, job.rival);
  const map = await backend.prepare({ map: { seed: job.seed }, difficulty: job.difficulty });
  const game = await backend.open(map);
  let sent = 0;
  try {
    const result = await playEpisode({
      game,
      map,
      commander: commanderOf(job, "variation"),
      decideEveryS: job.decideEveryS,
      maxS: job.maxS,
      // the page shows each core's game as it goes (the game plays the same in runs of a few seconds)
      frameEveryS: PROGRESS_EVERY_S,
      onFrame: (step) => {
        const now = performance.now();
        if (now - sent < PROGRESS_MS) return;
        sent = now;
        // the view's scores are [blue, red]
        const [blue, red] = PlainViewSchema.parse(step.observation ?? { tick: step.tick }).skirmish?.scores ?? [0, 0];
        const [us, them] = map.side === "red" ? [red, blue] : [blue, red];
        post({ type: "progress", id, timeS: Math.round(step.tick / map.context.tickHz), us: Math.round(us), them: Math.round(them) });
      },
    });
    // what was bought and who killed whom, from both sides' match report (#416: a test's games, for patterns)
    const report = reportOf(map.context, [(game as WasmGame).view(map.side), (game as WasmGame).view(map.context.enemySide)]);
    post({ type: "result", id, result: { ...result, report }, memory: memoryOf(engine) });
  } finally {
    game.free();
  }
}

/** A duel's game (#416): the job's commander on its side, the rival on the other, no built-in AI. */
async function duel(id: number, backend: WasmBackend, engine: GameEngine, job: GameJob, rival: RivalJob): Promise<void> {
  const side = job.side ?? "blue";
  const us = await backend.prepare({ map: { seed: job.seed } }, { side });
  if (us.side !== side) throw new Error(`the map ${us.key} has no ${side} seat of ours: not a duel's map`);
  const them = await backend.prepare({ map: { seed: job.seed } }, { side: us.context.enemySide });
  if (them.side === us.side) throw new Error(`the map ${us.key} is not a duel's map (no seat for ${us.context.enemySide})`);
  const game = (await backend.open(us)) as WasmGame;
  try {
    const result = await playDuel({
      game,
      us: { map: us, commander: commanderOf(job, "duel") },
      them: { map: them, commander: rivalOf(rival) },
      view: (seen) => game.view(seen),
      decideEveryS: job.decideEveryS,
      maxS: job.maxS,
    });
    const report = reportOf(us.context, [game.view(us.side), game.view(them.side)]);
    post({ type: "result", id, result: { ...result, report }, memory: memoryOf(engine) });
  } finally {
    game.free();
  }
}

/** Frames are sent in batches at most this often (wall clock): a whole battle is ~2,000 of them. */
const FRAMES_EVERY_MS = 500;

/** One game to watch: the scene, then both sides' units every `frameEveryS` seconds of battle, then the result. */
async function watch(id: number, message: Extract<ToWorker, { type: "watch" }>): Promise<void> {
  if (!ready) throw new Error("the worker was not started");
  const { engine, decoders } = await ready;
  maps.set(message.mapKey, message.map);
  const backend = new WasmBackend(engine, decoders, async () => message.map);
  const { job } = message;
  const map = await backend.prepare({ map: { seed: job.seed }, difficulty: job.difficulty });
  post({ type: "scene", id, scene: sceneOf(message.map.scenario, map.context) });
  const game = (await backend.open(map)) as WasmGame;
  let batch: BattleFrame[] = [];
  let sent = performance.now();
  // who destroyed whom: the match report in either side's view, each kill sent once (#416)
  const killsSent = new Set<string>();
  // each unit's most rounds seen: its ammunition reads as a share of that (#425)
  const mostRounds = new Map<string, number>();
  const freshKills = (views: unknown[]) => {
    const fresh: BattleKill[] = [];
    for (const view of views) {
      for (const kill of killsOf(map.context, view)) {
        const key = killKey(kill);
        if (killsSent.has(key)) continue;
        killsSent.add(key);
        fresh.push(kill);
      }
    }
    return fresh.sort((a, b) => a.tick - b.tick);
  };
  const log: string[] = [];
  const flush = () => {
    if (batch.length) post({ type: "frames", id, frames: batch });
    batch = [];
    sent = performance.now();
  };
  try {
    const result = await playEpisode({
      game,
      map,
      commander: commanderOf(job, "watched"),
      decideEveryS: job.decideEveryS,
      maxS: job.maxS,
      frameEveryS: message.frameEveryS,
      onDecision: (decision) => {
        if (log.length < MAX_LOG) log.push(logLine(decision));
      },
      onFrame: (step) => {
        const enemyView = game.view(map.context.enemySide);
        const views = [
          { side: map.side, view: PlainViewSchema.parse(step.observation ?? { tick: step.tick }), raw: step.observation },
          { side: map.context.enemySide, view: PlainViewSchema.parse(enemyView ?? { tick: step.tick }), raw: enemyView },
        ];
        const frame = frameOf(map.context, views, mostRounds);
        const kills = freshKills([step.observation, enemyView]);
        batch.push(kills.length ? { ...frame, kills } : frame);
        if (performance.now() - sent >= FRAMES_EVERY_MS) flush();
      },
    });
    flush();
    // a finished match's report may only be whole now
    const lastKills = freshKills([game.view(map.side), game.view(map.context.enemySide)]);
    if (lastKills.length) post({ type: "kills", id, kills: lastKills });
    post({ type: "result", id, result: { ...result, log } });
  } finally {
    game.free();
  }
}

const MAX_LOG = 400;

/** A decision in a line: when, what the commander said, and what the game refused. */
function logLine(decision: EpisodeDecision): string {
  const refused = decision.outcomes
    .filter((outcome) => outcome.status !== "admitted" || outcome.refusedUnits.length)
    .map((outcome) => `REFUSED ${outcome.label}: ${outcome.error ?? `units ${outcome.refusedUnits.join(",")}`}`);
  return [`${decision.situation.timeS}s`, decision.rationale ?? "", ...refused].filter(Boolean).join(" | ").slice(0, 600);
}

self.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  if (message.type === "init") {
    const started = performance.now();
    ready = Promise.all([loadEngine(message.engine), loadDecoder()]).then(([engine, decoders]) => ({ engine, decoders }));
    ready.then(
      () => post({ type: "ready", ms: Math.round(performance.now() - started) }),
      (error: unknown) => post({ type: "error", id: null, message: error instanceof Error ? error.message : String(error) }),
    );
    return;
  }
  (message.type === "watch" ? watch(message.id, message) : play(message.id, message)).catch((error: unknown) =>
    post({ type: "error", id: message.id, message: error instanceof Error ? error.message : String(error) }),
  );
};
