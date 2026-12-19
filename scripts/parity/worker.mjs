// Private Armata parity service. All battle inputs are fixed fixtures verified at boot.
import { createServer } from "node:https";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isIPv4 } from "node:net";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { z } from "zod";
import { runBattle, sameGame } from "./jobs.mjs";
import pins from "./pins.json" with { type: "json" };

const root = fileURLToPath(new URL(".", import.meta.url));
const engineSha256 = pins["engine/game.wasm"];
const limit = 1024 * 1024;
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const schema = z.strictObject({
  version: z.literal(1),
  id: z.string().regex(/^[A-Za-z0-9_-]{1,96}$/),
  mapSha256: digest,
  west: z.strictObject({ saveId: digest }),
  funding: z.literal("equal"),
  east: z.union([z.strictObject({ script: z.literal("phalanx") }), z.strictObject({ ai: z.literal("hard") })]),
});
const errors = {
  invalid_json: [400, "Malformed JSON"],
  invalid_request: [400, "Invalid battle request"],
  unsupported_version: [400, "Unsupported contract version"],
  not_found: [404, "Unknown route"],
  unknown_map: [404, "Unknown map"],
  unknown_save: [404, "Unknown save"],
  method_not_allowed: [405, "Method not allowed"],
  payload_too_large: [413, "Request is too large"],
  unsupported_media_type: [415, "Expected application/json"],
  incompatible_map: [422, "Opponent does not match map"],
  busy: [429, "Worker at capacity"],
  simulation_failed: [500, "Battle failed"],
  battle_timeout: [504, "Battle timed out"],
};
const sha = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
const read = (f) => JSON.parse(readFileSync(f, "utf8"));

export function verify(data) {
  assert.equal(process.version, "v24.14.0");
  for (const [file, expected] of Object.entries(pins)) assert.equal(sha(join(data, file)), expected, file);
  const { cases } = read(join(data, "cases.json"));
  const maps = new Map(),
    saves = new Set();
  for (const c of cases) {
    const { mapSha256, west } = schema.parse(c.request);
    assert.equal(sha(join(data, "maps", mapSha256 + ".json")), mapSha256);
    maps.set(mapSha256, c);
    saves.add(west.saveId);
  }
  assert.equal(maps.size, 24);
  assert.equal(saves.size, 1);
  for (const id of saves) assert.equal(sha(join(data, "saves", id + ".json")), id);
  return { maps, saves };
}

function send(res, status, body) {
  if (res.destroyed) return;
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

export function handler({ data, maps, saves, capacity, commit }, play = runBattle) {
  let busy = 0;
  const info = {
    version: 1,
    commit,
    node: process.version,
    engineSha256,
    glueSha256: pins["engine/module-CZRciEyf.js"],
    decoderSha256: pins["engine/client/frame_reader_bg.wasm"],
    maps: [...maps.keys()],
    saves: [...saves],
    capacity,
  };
  return async (req, res) => {
    const fail = (code) => {
      if (!req.complete) {
        res.setHeader("Connection", "close");
        req.resume();
      }
      if (code === "busy") res.setHeader("Retry-After", "5");
      const [status, message] = errors[code];
      send(res, status, { error: { code, message } });
    };
    if (req.url === "/v1/status")
      return req.method === "GET" ? send(res, 200, { ...info, busy }) : fail("method_not_allowed");
    if (req.url !== "/v1/battle") return fail("not_found");
    if (req.method !== "POST") return fail("method_not_allowed");
    if (
      req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json" ||
      req.headers["content-encoding"]
    )
      return fail("unsupported_media_type");
    if (Number(req.headers["content-length"]) > limit) return fail("payload_too_large");
    const chunks = [];
    let size = 0,
      value;
    try {
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > limit) return fail("payload_too_large");
        chunks.push(chunk);
      }
      value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
    } catch {
      return fail("invalid_json");
    }
    if (value?.version !== undefined && value.version !== 1) return fail("unsupported_version");
    const parsed = schema.safeParse(value);
    if (!parsed.success) return fail("invalid_request");
    const request = parsed.data;
    const fixture = maps.get(request.mapSha256);
    if (!fixture) return fail("unknown_map");
    if (!saves.has(request.west.saveId)) return fail("unknown_save");
    if (request.east.script !== fixture.request.east.script) return fail("incompatible_map");
    if (busy >= capacity) return fail("busy");
    busy++;
    try {
      const result = await play(data, { seed: fixture.seed, request });
      if (!result.decided || result.engineSha256 !== engineSha256 || result.mapSha256 !== request.mapSha256)
        throw Error("simulation_failed");
      send(res, 200, result);
    } catch (e) {
      fail(e.message === "battle_timeout" ? "battle_timeout" : "simulation_failed");
    } finally {
      busy--;
    }
  };
}

async function main() {
  const env = process.env;
  const data = resolve(env.ARMATA_WORKER_DATA ?? join(root, "data"));
  const verified = verify(data);
  const { commit, referenceSha256 } = read(join(root, "release.json"));
  assert.match(commit, /^[a-f0-9]{40}$/);
  assert.equal(sha(join(data, "reference.json")), referenceSha256);
  if (process.argv[2] === "--self-test" || process.argv[2] === "--verify-all") {
    const { selfTest, results } = read(join(data, "reference.json"));
    const selected = [...verified.maps.values()].filter(
      (c) => process.argv[2] === "--verify-all" || c.request.id === selfTest,
    );
    assert.equal(selected.length, process.argv[2] === "--verify-all" ? 24 : 1);
    for (const c of selected) {
      const actual = await runBattle(data, c);
      const expected = results.find((r) => r.id === c.request.id);
      if (!expected || !sameGame(actual, expected)) throw Error("Parity mismatch " + c.request.id);
      console.log("PASS", actual.id, actual.finalDigest, actual.wallMs, actual.peakRssBytes);
    }
    return;
  }
  assert.equal(process.argv.length, 2);
  const host = env.ARMATA_WORKER_HOST;
  assert(isIPv4(host) && /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(host));
  const port = z.coerce
    .number()
    .int()
    .min(1024)
    .max(65535)
    .parse(env.ARMATA_WORKER_PORT ?? 8444);
  const capacity = z.coerce
    .number()
    .int()
    .min(1)
    .max(2)
    .parse(env.ARMATA_WORKER_CAPACITY ?? 1);
  const server = createServer(
    {
      key: readFileSync(env.ARMATA_WORKER_KEY),
      cert: readFileSync(env.ARMATA_WORKER_CERT),
      ca: readFileSync(env.ARMATA_WORKER_CLIENT_CA),
      requestCert: true,
      rejectUnauthorized: true,
      minVersion: "TLSv1.3",
      maxVersion: "TLSv1.3",
      requestTimeout: 30000,
      headersTimeout: 10000,
    },
    handler({ data, ...verified, capacity, commit }),
  );
  server.listen(port, host, () => console.log("Ready", commit, capacity));
  const stop = () => server.close();
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message?.startsWith("Parity mismatch ") ? e.message : "Worker startup or verification failed");
    process.exitCode = 1;
  });
}
