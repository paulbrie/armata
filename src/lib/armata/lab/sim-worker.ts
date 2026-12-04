/// <reference lib="webworker" />
import * as frames from "armata-vendor/frame_reader.js";
import * as views from "armata-vendor/observation.ts";
import { mapKey } from "@/lib/armata/sim/maps";
import { playEpisode } from "@/lib/armata/sim/episode";
import { WasmBackend, type GameEngine, type WasmMapSource } from "@/lib/armata/sim/wasm";
import { decoderFactory, type ViewDecoder } from "@/lib/armata/view-decoder";
import { TnnCommander } from "@/lib/armata/tnn/commander";
import { INPUT_VERSION } from "@/lib/armata/tnn/features";
import { loadEngine } from "@/lib/armata/lab/engine";
import type { FromWorker, ToWorker } from "@/lib/armata/lab/protocol";

/**
 * A lab game worker (bundled into public/lab/sim-worker.js by `npm run lab:build`): Armata's engine, loaded
 * from the live site, and Armata's decoder, bundled from vendor/. It plays one game at a time, as the page asks:
 * a fresh battle on the map, the network as our commander, the built-in AI as the other side.
 */

declare const self: DedicatedWorkerGlobalScope;

const post = (message: FromWorker) => self.postMessage(message);
const maps = new Map<string, WasmMapSource>();
let ready: Promise<{ engine: GameEngine; decoders: () => ViewDecoder }> | null = null;

async function loadDecoder(): Promise<() => ViewDecoder> {
  const response = await fetch(new URL("frame_reader_bg.wasm", self.location.href));
  if (!response.ok) throw new Error(`The lab's decoder is missing (HTTP ${response.status}): run npm run lab:build`);
  const { memory } = frames.initSync({ module: await WebAssembly.compile(await response.arrayBuffer()) });
  return decoderFactory(frames, views, memory);
}

async function play(id: number, message: Extract<ToWorker, { type: "game" }>): Promise<void> {
  if (!ready) throw new Error("the worker was not started");
  const { engine, decoders } = await ready;
  if (message.map) maps.set(message.mapKey, message.map);
  const backend = new WasmBackend(engine, decoders, async (settings, side) => {
    const map = maps.get(`${mapKey(settings)}-${side}`);
    if (!map) throw new Error(`the page did not send the map ${mapKey(settings)}`);
    return map;
  });
  const { job } = message;
  const map = await backend.prepare({ map: { seed: job.seed } });
  const game = await backend.open(map);
  try {
    const result = await playEpisode({
      game,
      map,
      commander: new TnnCommander({ name: "variation", hidden: job.hidden, weights: job.weights, inputVersion: INPUT_VERSION }),
      decideEveryS: job.decideEveryS,
      maxS: job.maxS,
    });
    post({ type: "result", id, result });
  } finally {
    game.free();
  }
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
  play(message.id, message).catch((error: unknown) =>
    post({ type: "error", id: message.id, message: error instanceof Error ? error.message : String(error) }),
  );
};
