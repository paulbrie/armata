// Run from the repository root with locked dependencies. No network calls.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import pins from "./pins.json" with { type: "json" };

const inputs = resolve(process.argv[2] ?? ".tnn/parity");
const out = resolve(process.argv[3] ?? ".tnn/release");
const runtime = resolve(
  process.argv[4] ?? join(inputs, existsSync(join(inputs, "node")) ? "node" : "node-v24.14.0-linux-x64/bin/node"),
);
const data = join(inputs, "data");
const hash = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const files = [];
const dest = (name) => join(out, name);
const copy = (src, name, digest) => {
  if (digest) assert.equal(hash(src), digest, name);
  mkdirSync(dirname(dest(name)), { recursive: true });
  copyFileSync(src, dest(name));
  files.push(name);
};
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
assert.equal(process.version, "v24.14.0");
assert(!existsSync(out), "Choose a new output directory");
assert(!git("status", "--porcelain", "--untracked-files=normal"), "Use a clean release checkout");
const commit = git("rev-parse", "HEAD");
for (const [file, digest] of Object.entries(pins)) copy(join(data, file), "data/" + file, digest);
const { cases } = json(join(data, "cases.json"));
const saves = new Set();
for (const { request } of cases) {
  const name = "maps/" + request.mapSha256 + ".json";
  copy(join(data, name), "data/" + name, request.mapSha256);
  saves.add(request.west.saveId);
}
for (const id of saves) copy(join(data, "saves", id + ".json"), "data/saves/" + id + ".json", id);
const reference = join(data, "reference.json");
const { results, selfTest } = json(reference);
assert.equal(results.length, 24);
assert(results.some((r) => r.id === selfTest));
for (const { request } of cases) {
  const r = results.find((row) => row.id === request.id);
  assert(r?.decided && r.mapSha256 === request.mapSha256 && r.engineSha256 === pins["engine/game.wasm"]);
  assert(r.ticks > 0 && r.finalDigest && r.ordersSha256 && r.checkpoints.length === Math.floor(r.ticks / 600));
}
copy(reference, "data/reference.json");
copy(runtime, "node", "e237a2839d0cbdc9a9a2adda1a184afc0f5b20306ffbe923af5686550472d8a8");
chmodSync(dest("node"), 0o755);
copy(
  join(dirname(runtime), existsSync(join(dirname(runtime), "NODE-LICENSE")) ? "NODE-LICENSE" : "../LICENSE"),
  "NODE-LICENSE",
);
copy("node_modules/zod/LICENSE", "ZOD-LICENSE");
copy("scripts/parity/README.md", "README.md");
const bundle = async (entry, outfile, external = []) => {
  await build({
    entryPoints: [entry],
    outfile: dest(outfile),
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node24",
    conditions: ["react-server"],
    preserveSymlinks: true,
    external,
  });
  files.push(outfile);
};
await bundle("scripts/parity/worker.mjs", "worker.mjs");
await bundle("scripts/parity/battle.mjs", "battle.mjs", ["./observation.mjs"]);
await build({
  absWorkingDir: resolve(out, "data/engine/client"),
  entryPoints: ["observation.ts"],
  outfile: dest("observation.mjs"),
  platform: "node",
  bundle: true,
  format: "esm",
  target: "node24",
});
files.push("observation.mjs");
writeFileSync(
  dest("release.json"),
  JSON.stringify({ commit, node: process.version, referenceSha256: hash(reference) }, null, 2) + "\n",
);
files.push("release.json");
writeFileSync(
  dest("SHA256SUMS"),
  files
    .sort()
    .map((name) => hash(dest(name)) + "  " + name + "\n")
    .join(""),
);
console.log(commit, files.length, "verified inputs and build outputs in", out);
