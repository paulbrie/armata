/**
 * What a Railway build needs beyond `next build` (#443): Armata's decoder and simulation (`armata:fetch -- --sim`:
 * the agent worker reads battles through the decoder, the lab's game worker bundles it, the server makes the lab's
 * maps with the simulation) and the Claude Code CLI (`claude:fetch`: the worker's Claude commanders).
 *
 *   node scripts/railway-fetch.mjs           (first step of `npm run build`) only on Railway, and only what's missing
 *   node scripts/railway-fetch.mjs --force   (`npm run build:railway`) fetch them all, wherever this runs
 *
 * A service connected from Railway's dashboard builds with `npm run build` whatever `.railway/railway.ts` says, so
 * the build itself fetches them there; anywhere else `npm run build` stays offline (`npm run armata:fetch` by hand).
 * Railway is recognised by its variables (RAILWAY_PROJECT_ID, …) or by a database on its private network.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const force = process.argv.includes("--force");

function onRailway() {
  if (process.env.RAILWAY_PROJECT_ID || process.env.RAILWAY_ENVIRONMENT_ID || process.env.RAILWAY_SERVICE_ID) return true;
  try {
    return new URL(process.env.DATABASE_URL ?? "").hostname.endsWith(".railway.internal");
  } catch {
    return false;
  }
}

if (!force && !onRailway()) process.exit(0);

const steps = [
  { name: "armata:fetch", args: ["run", "armata:fetch", "--", "--sim"], have: ["vendor/armata-client/frame_reader_bg.wasm", "vendor/armata-sim/armata"] },
  // the units' icons on their own: a site whose icons can't be read (they're optional) doesn't fetch the simulation again
  { name: "armata:icons", args: ["run", "armata:fetch", "--", "--icons"], have: ["public/armata-icons/units"] },
  { name: "claude:fetch", args: ["run", "claude:fetch"], have: ["vendor/claude-code/bin/claude"] },
];
for (const step of steps) {
  if (!force && step.have.every((file) => existsSync(join(root, file)))) continue;
  console.log(`[railway-fetch] npm ${step.args.join(" ")}`);
  const result = spawnSync("npm", step.args, { cwd: root, stdio: "inherit" });
  if (result.status !== 0) {
    console.error(`[railway-fetch] ${step.name} failed (${result.signal ?? result.status})`);
    process.exit(result.status || 1);
  }
}
