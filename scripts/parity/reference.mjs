// Mac only. Prepare on fresh output or resume interrupted jobs against the same bundle and fixtures.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const root = resolve(".tnn/parity");
const { runBattle } = await import(pathToFileURL(root + "/jobs.mjs"));
const data = root + "/data";
const { cases } = JSON.parse(readFileSync(data + "/cases.json", "utf8"));
assert.equal(process.version, "v24.14.0");
assert.equal(process.platform, "darwin");
assert.equal(cases.length, 24);
assert.equal(new Set(cases.map((c) => c.request.mapSha256)).size, 24);
const fingerprint = createHash("sha256");
for (const file of ["data/cases.json", "battle.mjs", "observation.mjs", "jobs.mjs"])
  fingerprint.update(readFileSync(root + "/" + file));
const dir = root + "/mac-" + fingerprint.digest("hex");
mkdirSync(dir, { recursive: true });
const queue = [...cases].reverse();
const done = new Map();
async function next() {
  while (queue.length) {
    const c = queue.shift();
    const id = c.request.id;
    const file = dir + "/" + id + ".json";
    const r = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : await runBattle(data, c, true);
    assert(r.decided && r.id === id && r.mapSha256 === c.request.mapSha256);
    assert.equal(r.engineSha256, "eb8a98ebfd3f16ec15e44427ec5b16abfa7dc28b068406a7f4be41d3e8d89ac5");
    writeFileSync(file + ".part", JSON.stringify(r));
    renameSync(file + ".part", file);
    done.set(id, r);
    console.log(new Date().toISOString(), done.size, id, r.outcome, r.ticks, r.finalDigest, r.wallMs, r.peakRssBytes);
  }
}
await Promise.all(Array.from({ length: Math.min(8, Number(process.argv[2] ?? 4)) }, next));
assert.equal(done.size, 24);
const results = cases.map((c) => done.get(c.request.id));
const selfTest = results.reduce((a, b) => (a.ticks < b.ticks ? a : b)).id;
writeFileSync(
  data + "/reference.json",
  JSON.stringify({ source: process.platform + "-" + process.arch, node: process.version, selfTest, results }, null, 2),
);
