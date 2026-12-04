/**
 * Builds the lab's game worker (the browser trainer, knowledge/tnn.md "In the browser"):
 *
 *   npm run lab:build   → public/lab/sim-worker.js + public/lab/frame_reader_bg.wasm (gitignored)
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
  await writeFile(
    join(out, "sim-worker.js"),
    `self.onmessage = (event) => self.postMessage({ type: "error", id: event.data?.id ?? null, message: ${JSON.stringify(message)} });\n`,
  );
  console.warn(`lab worker: ${missing.join(", ")} missing in ${vendor}: wrote a stub (${message})`);
} else {
  await build({
    entryPoints: [join(root, "src/lib/armata/lab/sim-worker.ts")],
    outfile: join(out, "sim-worker.js"),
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
  await copyFile(join(vendor, "frame_reader_bg.wasm"), join(out, "frame_reader_bg.wasm"));
  console.log(`lab worker → ${out}`);
}
