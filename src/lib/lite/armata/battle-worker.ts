/// <reference lib="webworker" />
import * as frames from "armata-vendor/frame_reader.js";
import * as views from "armata-vendor/observation.ts";
import { findEngine, loadEngine } from "@/lib/armata/lab/engine";
import { sceneOf } from "@/lib/armata/sim/frames";
import { WasmBackend, type GameEngine, type WasmGame, type WasmMapSource } from "@/lib/armata/sim/wasm";
import { decoderFactory, type ViewDecoder } from "@/lib/armata/view-decoder";
import type { RewardWeights } from "../sim";
import type { BattleJob, LiteConfig } from "../trainer";
import { coverOf, type CoverMap } from "./cover";
import { fundedSource } from "./funding";
import { playArmataMatch, type MatchOptions } from "./match";
import type { FromArmataWorker, ToArmataWorker } from "./protocol";
import { watchFrameOf, type WatchFrame } from "./watch";

/**
 * #733, one of /lite's Armata battle workers (bundled into public/lab/lite-worker.js by `npm run lab:build`, beside
 * the lab's: it shares its decoder's WebAssembly). Armata's engine is loaded from the live site. It plays the
 * training's battles the lead hands it through its port, one at a time, and the battle the page shows.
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

/** A battle on the map: blue's seat, and red's when red is networks (a duel's map), its game and its options. */
async function battle(config: LiteConfig, rewards: RewardWeights, job: BattleJob, played: WasmMapSource): Promise<{ game: WasmGame; options: Omit<MatchOptions, "game"> }> {
  const source = fundedSource(config, played);
  if (!ready) start();
  const { engine, decoders } = await ready!;
  const backend = new WasmBackend(engine, decoders, async () => source);
  const settings = { map: { seed: String(job.mapSeed) } };
  const blue = await backend.prepare(settings, { side: "blue" });
  const rivals = job.rivals ?? null;
  let red: MatchOptions["red"] = null;
  if (rivals) {
    const seat = await backend.prepare(settings, { side: blue.context.enemySide });
    if (seat.side === blue.side) throw new Error(`The map ${source.key} has no seat for ${blue.context.enemySide}: not a duel's map`);
    red = { context: seat.context, player: seat.player, brains: rivals };
  }
  const game = (await backend.open(blue)) as WasmGame;
  return {
    game,
    options: { blue: { context: blue.context, player: blue.player, brains: job.brains }, red, hidden: config.hidden, rewards, duration: config.duration, cover: coverFor(source) },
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
    try {
      results.push(await playArmataMatch({ ...options, game }));
    } finally {
      game.free();
    }
  }
  const { engine } = await ready!;
  answer({ type: "played", id: message.id, results, memoryMB: Math.round(engine.memory.buffer.byteLength / (1024 * 1024)) });
}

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
