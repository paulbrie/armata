/**
 * Builds the lab's game worker (the browser trainer, knowledge/tnn.md "In the browser"):
 *
 *   npm run lab:build   → public/lab/sim-worker.js + public/lab/frame_reader_bg.wasm (gitignored)
 *                        + public/lab/lite-worker.js: /lite's battles on Armata's engine (#733)
 *                        + public/tnn/armata-tnn.mjs: a network as a player anyone can run (#416, the /networks page)
 *
 * The worker bundles Armata's decoder from vendor/armata-client/ (`npm run armata:fetch`); Armata's engine is
 * not bundled, the worker loads it from the live site. Without the fetched decoder the worker is a stub that
 * says so, so `npm run build` still passes on a machine (CI) that never fetched it.
 */
import { existsSync } from "node:fs";
import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const vendor = join(root, "vendor", "armata-client");
const out = join(root, "public", "lab");
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const needed = ["frame_reader.js", "frame_reader_bg.wasm", "observation.ts", "observationTables.ts"];
const missing = needed.filter((file) => !existsSync(join(vendor, file)));
if (missing.length) {
  const message = "This app was built without Armata's decoder: run npm run armata:fetch, then npm run lab:build.";
  const stub = `self.onmessage = (event) => self.postMessage({ type: "error", id: event.data?.id ?? null, message: ${JSON.stringify(message)} });\n`;
  await writeFile(join(out, "sim-worker.js"), stub);
  await writeFile(join(out, "lite-worker.js"), stub);
  console.warn(`lab worker: ${missing.join(", ")} missing in ${vendor}: wrote a stub (${message})`);
} else {
  const workers = [
    ["src/lib/armata/lab/sim-worker.ts", "sim-worker.js"],
    ["src/lib/lite/armata/battle-worker.ts", "lite-worker.js"],
  ];
  for (const [entry, file] of workers) {
    await build({
      entryPoints: [join(root, entry)],
      outfile: join(out, file),
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "es2022",
      minify: true,
      sourcemap: false,
      legalComments: "none",
      tsconfig: join(root, "tsconfig.json"),
      alias: { "armata-vendor": vendor },
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      logLevel: "warning",
    });
  }
  await copyFile(join(vendor, "frame_reader_bg.wasm"), join(out, "frame_reader_bg.wasm"));
  console.log(`lab worker → ${out}`);
}

// the public /networks page's module (#416): a network file + Armata's briefing and views in, Armata's orders out.
// Ours alone (no vendor code), so it is always built.
const tnnOut = join(root, "public", "tnn");
await rm(tnnOut, { recursive: true, force: true });
await mkdir(tnnOut, { recursive: true });
await build({
  entryPoints: [join(root, "src/lib/armata/tnn/player.ts")],
  outfile: join(tnnOut, "armata-tnn.mjs"),
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  minify: true,
  sourcemap: false,
  legalComments: "none",
  tsconfig: join(root, "tsconfig.json"),
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  banner: { js: "// armata-tnn: a tiny net (armata.game) as a player. createTnnPlayer({ network, briefing }).decide(view) → orders. https://www.armata.game" },
  logLevel: "warning",
});
console.log(`tnn player → ${tnnOut}`);
