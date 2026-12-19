import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request as httpRequest } from "node:http";
import { once } from "node:events";
import { handler } from "./worker.mjs";
import { sameGame } from "./jobs.mjs";
import pins from "./pins.json" with { type: "json" };

const request = {
  version: 1,
  id: "small-us",
  mapSha256: "a".repeat(64),
  west: { saveId: "b".repeat(64) },
  east: { script: "phalanx" },
  funding: "equal",
};
const result = { ...request, engineSha256: pins["engine/game.wasm"], decided: true, wallMs: 10, peakRssBytes: 100 };

test("parity checks all fields except wall time and RSS", () => {
  assert(sameGame(result, { ...result, wallMs: 20, peakRssBytes: 200 }));
  for (const key of ["checkpoints", "ticks", "finalDigest", "ordersSha256", "score", "outcome"]) {
    assert(!sameGame(result, { ...result, [key]: "different" }));
  }
});

test("fixed battle contract, load shedding and status during a game", async (t) => {
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  let calls = 0;
  const server = createServer(
    handler(
      {
        data: "unused",
        capacity: 1,
        commit: "test",
        maps: new Map([[request.mapSha256, { request, seed: "1" }]]),
        saves: new Set([request.west.saveId]),
      },
      async () => {
        calls++;
        started.resolve();
        await gate.promise;
        return result;
      },
    ),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    gate.resolve();
    server.close();
  });
  const root = "http://127.0.0.1:" + server.address().port;
  const post = (data, type = "application/json") =>
    fetch(root + "/v1/battle", {
      method: "POST",
      body: typeof data === "string" ? data : JSON.stringify(data),
      headers: { "Content-Type": type },
    });
  for (const [input, status, code] of [
    ["{", 400, "invalid_json"],
    [{ ...request, version: 2 }, 400, "unsupported_version"],
    [{ ...request, extra: true }, 400, "invalid_request"],
    [{ ...request, west: { saveId: "../a" } }, 400, "invalid_request"],
    [{ ...request, mapSha256: "c".repeat(64) }, 404, "unknown_map"],
    [{ ...request, west: { saveId: "d".repeat(64) } }, 404, "unknown_save"],
    [{ ...request, east: { ai: "hard" } }, 422, "incompatible_map"],
    ["x".repeat(1048577), 413, "payload_too_large"],
  ]) {
    const response = await post(input);
    assert.equal(response.status, status);
    assert.equal((await response.json()).error.code, code);
  }
  assert.equal((await post(request, "text/plain")).status, 415);
  assert.equal((await fetch(root + "/v1/battle")).status, 405);
  assert.equal((await fetch(root + "/other")).status, 404);
  const chunked = await new Promise((resolve, reject) => {
    const r = httpRequest(
      root + "/v1/battle",
      { method: "POST", headers: { "Content-Type": "application/json" } },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    r.on("error", reject);
    r.write("x".repeat(524288));
    r.end("x".repeat(524289));
  });
  assert.equal(chunked, 413);
  assert.equal(calls, 0);
  const pending = post(request);
  await started.promise;
  const busy = await post(request);
  assert.equal(busy.status, 429);
  assert.equal(busy.headers.get("Retry-After"), "5");
  const status = async () => await (await fetch(root + "/v1/status")).json();
  assert.equal((await status()).busy, 1);
  assert.equal(calls, 1);
  gate.resolve();
  assert.deepEqual(await (await pending).json(), result);
  assert.equal((await status()).busy, 0);
});
