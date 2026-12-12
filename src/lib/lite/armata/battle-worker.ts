/// <reference lib="webworker" />
import * as frames from "armata-vendor/frame_reader.js";
import * as views from "armata-vendor/observation.ts";
import { findEngine, loadEngine } from "@/lib/armata/lab/engine";
import { sceneOf } from "@/lib/armata/sim/frames";
import { WasmBackend, type GameEngine, type WasmGame, type WasmMapSource } from "@/lib/armata/sim/wasm";
import { decoderFactory, type ViewDecoder } from "@/lib/armata/view-decoder";
import { BriefingSchema } from "@/schemas/armata/briefing";
import { buildBattleContext } from "@/lib/armata/situation";
import { liteBonusOf, liteBriefingOf, LiteSimGame } from "../litesim/engine";
import type { RewardWeights } from "../sim";
import type { BattleJob, LiteConfig } from "../trainer";
import { coverOf, type CoverMap } from "./cover";
import { fundedSource } from "./funding";
import { playArmataMatch, type ArmataGame, type MatchOptions } from "./match";
import { scriptOf } from "./script";
import type { FromArmataWorker, ToArmataWorker } from "./protocol";
import { watchFrameOf, type WatchFrame } from "./watch";

/**
 * #733, one of /lite's Armata battle workers (bundled into public/lab/lite-worker.js by `npm run lab:build`, beside
 * the lab's: it shares its decoder's WebAssembly). Armata's engine is loaded from the live site. It plays the
 * training's battles the lead hands it through its port, one at a time, and the battle the page shows: on Armata's
 * engine, or on Lite Sim (`config.sim`, `litesim/`), which needs no engine.
 */

declare const self: DedicatedWorkerGlobalScope;

let ready: Promise<{ engine: GameEngine; decoders: () => ViewDecoder }> | null = null;
const maps = new Map<string, WasmMapSource>();
const watches = new Map<number, AbortController>();
/** each map's houses and tree lines, read once (its scenario is a few MB of JSON) */
const covers = new Map<string, CoverMap>();
const coverFor = (source: WasmMapSource): CoverMap => {
  let cover = covers.get(source.key);
  if (!cover) {
    cover = coverOf(source.scenario);
    if (covers.size >= 16) covers.delete(covers.keys().next().value!);
    covers.set(source.key, cover);
  }
  return cover;
};

async function loadDecoder(): Promise<() => ViewDecoder> {
  const response = await fetch(new URL("frame_reader_bg.wasm", self.location.href));
  if (!response.ok) throw new Error(`The decoder is missing (HTTP ${response.status}): run npm run lab:build`);
  const { memory } = frames.initSync({ module: await WebAssembly.compile(await response.arrayBuffer()) });
  return decoderFactory(frames, views, memory);
}

function start(): void {
  if (ready) return;
  const started = performance.now();
  ready = (async () => {
    const [engine, decoders] = await Promise.all([findEngine().then((files) => loadEngine(files)), loadDecoder()]);
    return { engine, decoders };
  })();
  ready.then(
    () => self.postMessage({ type: "ready", ms: Math.round(performance.now() - started) } satisfies FromArmataWorker),
    (error: unknown) => self.postMessage({ type: "error", id: null, message: error instanceof Error ? error.message : String(error) } satisfies FromArmataWorker),
  );
}

type Game = ArmataGame & { free(): void };

/** each map as Lite Sim plays it (its scenario read once: a few MB of JSON): its catalogue and rules, and its cover */
const liteMaps = new Map<string, { briefing: unknown; cover: CoverMap }>();
const liteMapOf = (source: WasmMapSource) => {
  let map = liteMaps.get(source.key);
  if (!map) {
    const scenario = JSON.parse(source.scenario) as unknown;
    map = { briefing: liteBriefingOf(scenario), cover: coverOf(scenario) };
    if (liteMaps.size >= 16) liteMaps.delete(liteMaps.keys().next().value!);
    liteMaps.set(source.key, map);
  }
  return map;
};

/**
 * A battle on Lite Sim (#733): the same map, briefing and seats, played by Lite's engine (no Armata engine needed).
 * Its dice are the map's: the same networks on the same map play the same battle, as on Armata.
 */
function liteBattle(config: LiteConfig, rewards: RewardWeights, job: BattleJob, source: WasmMapSource): { game: Game; options: Omit<MatchOptions, "game"> } {
  const context = buildBattleContext(BriefingSchema.parse(source.briefing));
  const rivals = job.rivals ?? null;
  let red: MatchOptions["red"] = null;
  if (rivals || job.rivalScript) {
    if (!source.rival) throw new Error(`The map ${source.key} has no seat for ${context.enemySide}: not a duel's map`);
    const redContext = buildBattleContext(BriefingSchema.parse(source.rival.briefing));
    red = job.rivalScript
      ? { context: redContext, player: source.rival.player, brains: [], splitZones: false, script: scriptOf(job.rivalScript, redContext) }
      : { context: redContext, player: source.rival.player, brains: rivals!, splitZones: job.rivalSplit };
  }
  const { briefing, cover } = liteMapOf(source);
  const game = new LiteSimGame({
    briefing,
    cover,
    seed: job.mapSeed,
    aiBonusPercent: config.funding === "equal" ? 0 : liteBonusOf(briefing),
    duel: red !== null,
  });
  return {
    game,
    options: { blue: { context, player: source.player, brains: job.brains, drill: config.drill }, red, hidden: config.hidden, rewards, duration: config.duration, cover, splitZones: config.zones === "split" },
  };
}

/** A battle on the map: blue's seat, and red's when red is networks (a duel's map), its game and its options. */
async function battle(config: LiteConfig, rewards: RewardWeights, job: BattleJob, played: WasmMapSource): Promise<{ game: Game; options: Omit<MatchOptions, "game"> }> {
  if (config.sim === "lite") return liteBattle(config, rewards, job, played);
  const source = fundedSource(config, played);
  if (!ready) start();
  const { engine, decoders } = await ready!;
  const backend = new WasmBackend(engine, decoders, async () => source);
  const settings = { map: { seed: String(job.mapSeed) } };
  const blue = await backend.prepare(settings, { side: "blue" });
  const rivals = job.rivals ?? null;
  let red: MatchOptions["red"] = null;
  if (rivals || job.rivalScript) {
    const seat = await backend.prepare(settings, { side: blue.context.enemySide });
    if (seat.side === blue.side) throw new Error(`The map ${source.key} has no seat for ${blue.context.enemySide}: not a duel's map`);
    // #772: the Sentinel's rules, or networks
    red = job.rivalScript
      ? { context: seat.context, player: seat.player, brains: [], splitZones: false, script: scriptOf(job.rivalScript, seat.context) }
      : { context: seat.context, player: seat.player, brains: rivals!, splitZones: job.rivalSplit };
  }
  const game = (await backend.open(blue)) as WasmGame;
  return {
    game,
    options: {
      blue: { context: blue.context, player: blue.player, brains: job.brains, drill: config.drill },
      red,
      hidden: config.hidden,
      rewards,
      duration: config.duration,
      cover: coverFor(source),
      splitZones: config.zones === "split",
    },
  };
}

async function play(message: Extract<ToArmataWorker, { type: "play" }>, answer: (reply: FromArmataWorker) => void): Promise<void> {
  for (const key of message.drop ?? []) maps.delete(key);
  if (message.map) maps.set(message.mapKey, message.map);
  const source = maps.get(message.mapKey);
  if (!source) throw new Error(`The lead did not send the map ${message.mapKey}`);
  const results = [];
  for (const job of message.jobs) {
    const { game, options } = await battle(message.config, message.rewards, job, source);
    // how far it's got (the Training card shows each core's battle): twice a second, or each minute of battle if
    // that comes sooner (Lite Sim plays one in a blink), never more often than PROGRESS_MIN_MS
    let toldAt = 0;
    let toldS = 0;
    try {
      results.push(
        await playArmataMatch({
          ...options,
          game,
          onLook: (look) => {
            const now = performance.now();
            const due = now - toldAt >= PROGRESS_EVERY_MS || (look.fightingS - toldS >= PROGRESS_BATTLE_S && now - toldAt >= PROGRESS_MIN_MS);
            if (!due) return;
            toldAt = now;
            toldS = look.fightingS;
            answer({ type: "progress", id: message.id, fightingS: Math.round(look.fightingS) });
          },
        }),
      );
    } finally {
      game.free();
    }
  }
  // (Lite Sim's battles have no engine of their own)
  const engine = message.config.sim === "lite" || !ready ? null : (await ready).engine;
  answer({ type: "played", id: message.id, results, ...(engine ? { memoryMB: Math.round(engine.memory.buffer.byteLength / (1024 * 1024)) } : {}) });
}

/** A training battle's progress goes to the lead this often (wall clock), or each `PROGRESS_BATTLE_S` of battle, but never more often than `PROGRESS_MIN_MS`. */
const PROGRESS_EVERY_MS = 500;
const PROGRESS_BATTLE_S = 60;
const PROGRESS_MIN_MS = 50;

/** Frames go to the page in batches at most this often (wall clock). */
const FRAMES_EVERY_MS = 250;

async function watch(message: Extract<ToArmataWorker, { type: "watch" }>): Promise<void> {
  const abort = new AbortController();
  watches.set(message.id, abort);
  const { game, options } = await battle(message.config, message.rewards, message.job, message.map);
  self.postMessage({ type: "scene", id: message.id, scene: sceneOf(message.map.scenario, options.blue.context) } satisfies FromArmataWorker);
  let batch: WatchFrame[] = [];
  let sent = performance.now();
  const flush = () => {
    if (batch.length) self.postMessage({ type: "frames", id: message.id, frames: batch } satisfies FromArmataWorker);
    batch = [];
    sent = performance.now();
  };
  try {
    const result = await playArmataMatch({
      ...options,
      game,
      // the battle shown: the commander's decisions in words too
      explain: true,
      signal: abort.signal,
      onLook: (look) => {
        batch.push(watchFrameOf(look));
        if (performance.now() - sent >= FRAMES_EVERY_MS) flush();
      },
    });
    flush();
    self.postMessage({ type: "watched", id: message.id, result } satisfies FromArmataWorker);
  } finally {
    watches.delete(message.id);
    game.free();
  }
}

const failed = (id: number | null, error: unknown): FromArmataWorker => ({ type: "error", id, message: error instanceof Error ? error.message : String(error) });

self.onmessage = (event: MessageEvent<ToArmataWorker>) => {
  const message = event.data;
  switch (message.type) {
    case "init":
      start();
      break;
    case "port": {
      const port = message.port;
      // the lead's battles, one at a time, answered on the same port
      let queue = Promise.resolve();
      port.onmessage = (portEvent: MessageEvent<ToArmataWorker>) => {
        const job = portEvent.data;
        if (job.type !== "play") return;
        queue = queue.then(() => play(job, (reply) => port.postMessage(reply)).catch((error: unknown) => port.postMessage(failed(job.id, error))));
      };
      break;
    }
    case "play":
      void play(message, (reply) => self.postMessage(reply)).catch((error: unknown) => self.postMessage(failed(message.id, error)));
      break;
    case "watch":
      void watch(message).catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) self.postMessage(failed(message.id, error));
      });
      break;
    case "unwatch":
      watches.get(message.id)?.abort();
      break;
  }
};
