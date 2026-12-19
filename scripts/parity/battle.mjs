// One offline, fresh process per battle. The TLS listener passes only a verified fixture and data root.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { decoderFactory } from "@/lib/armata/view-decoder";
import { loadEngine } from "@/lib/armata/lab/engine";
import { WasmBackend } from "@/lib/armata/sim/wasm";
import { playArmataMatch } from "@/lib/lite/armata/match";
import { coverOf } from "@/lib/lite/armata/cover";
import { fundedSource } from "@/lib/lite/armata/funding";
import { scriptOf } from "@/lib/lite/armata/script";
import { LiteSaveSchema } from "@/schemas/entities/lite";

async function battle({ data, request, seed }) {
  const started = performance.now();
  const fixture = (folder, id) => {
    assert.match(id, /^[0-9a-f]{64}$/);
    const bytes = readFileSync(join(data, folder, id + ".json"));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), id);
    return JSON.parse(bytes);
  };
  const save = LiteSaveSchema.parse(fixture("saves", request.west.saveId));
  const cfg = save.config;
  assert(save.version === 7 && save.slots.length === 9 && !cfg.ruleSets?.length && !cfg.experts?.length);
  const source = fundedSource({ funding: "equal" }, fixture("maps", request.mapSha256));
  assert.equal(Boolean(source.rival), request.east.script === "phalanx");
  const url = (name) => pathToFileURL(join(data, "engine", name)).href;
  const frames = await import(url("client/frame_reader.js"));
  const views = await import("./observation.mjs");
  const wasm = readFileSync(join(data, "engine/game.wasm"));
  const engine = await loadEngine(
    { glue: url("module-CZRciEyf.js"), wasm: url("game.wasm") },
    async () => new Response(wasm),
  );
  const { memory } = frames.initSync({
    module: new WebAssembly.Module(readFileSync(join(data, "engine/client/frame_reader_bg.wasm"))),
  });
  const backend = new WasmBackend(engine, decoderFactory(frames, views, memory), async () => source);
  const settings = { map: { seed } };
  const info = await backend.prepare(settings, { side: "blue" });
  const blue = {
    context: info.context,
    player: info.player,
    hidden: cfg.hidden,
    links: cfg.links,
    filterRequests: cfg.filterRequests,
    splitZones: cfg.zones === "split",
    brains: save.slots.map((slot) => Float32Array.from(slot.params)),
  };
  let red = null;
  if (source.rival) {
    const rival = await backend.prepare(settings, { side: info.context.enemySide });
    red = {
      context: rival.context,
      player: rival.player,
      brains: [],
      splitZones: false,
      script: scriptOf("phalanx", rival.context),
    };
  }
  const game = await backend.open(info);
  const hash = createHash("sha256");
  const checkpoints = [];
  let tick = 0,
    finalDigest;
  try {
    const tracked = {
      view: (side) => game.view(side),
      async step(orders, ticks) {
        if (orders.length) hash.update(JSON.stringify([tick, orders]) + "\n");
        const result = await game.step(orders, ticks);
        tick = result.tick;
        finalDigest = result.digest;
        if (tick % 600 === 0) checkpoints.push({ tick, digest: finalDigest });
        return result;
      },
    };
    const r = await playArmataMatch({
      game: tracked,
      blue,
      red,
      hidden: cfg.hidden,
      rewards: save.rewards,
      duration: cfg.duration,
      stopAfterS: Infinity,
      cover: coverOf(source.scenario),
    });
    assert(r.decided && tick > 0 && tick === r.ticks && finalDigest);
    assert.equal(checkpoints.length, Math.floor(tick / 600));
    const pair = (x) => ({ west: x.blue, east: x.red });
    return {
      id: request.id,
      mapSha256: request.mapSha256,
      engineSha256: createHash("sha256").update(wasm).digest("hex"),
      decided: true,
      outcome: r.outcome,
      score: pair(r.score),
      zones: pair(r.zones),
      alive: pair(r.alive),
      start: pair(r.start),
      ticks: tick,
      finalDigest,
      checkpoints,
      ordersSha256: hash.digest("hex"),
      wallMs: Math.round(performance.now() - started),
      peakRssBytes: process.resourceUsage().maxRSS * 1024,
    };
  } finally {
    game.free();
  }
}
process.once("message", async (input) => {
  try {
    process.send(await battle(input));
  } catch (error) {
    if (process.argv.includes("--diagnose")) console.error(error);
    process.exitCode = 1;
  } finally {
    process.disconnect();
  }
});
