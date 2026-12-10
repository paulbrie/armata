/**
 * Downloads Armata's reference files from the game's developer docs (all gitignored):
 *
 *   npm run armata:fetch              the decoder and the views the agent worker reads the battle through
 *                                     (vendor/armata-client/), and the units' icons from the site's own script
 *                                     (public/armata-icons/units/<unit key>.svg: the battle replay's units overlay)
 *   npm run armata:fetch -- --icons   only the units' icons
 *   npm run armata:fetch -- --sample  also the docs' recorded sample stream (1.7 MB)
 *   npm run armata:fetch -- --sim     also `armata`, the battle simulation as a command line (~100 MB), what the
 *                                     tiny nets train against (vendor/armata-sim/armata, this machine's platform)
 *
 * The files are built with the site, so they speak the protocol version the live game speaks:
 * fetch again when the briefing's `api` changes (the worker refuses an api it doesn't know), and the simulation
 * when it refuses a state another build made.
 * ARMATA_SITE_URL overrides the site (default https://www.armata.game).
 */
import { chmod, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { iconsScriptOf, mainScriptOf, unitIconsOf } from "./unit-icons.mjs";

const site = (process.env.ARMATA_SITE_URL || "https://www.armata.game").replace(/\/+$/, "");
const root = join(import.meta.dirname, "..", "vendor");
const files = ["frame_reader.js", "frame_reader_bg.wasm", "frame_reader.d.ts", "observation.ts", "observationTables.ts"];
if (process.argv.includes("--sample")) files.push("sample-stream.json");

async function download(name) {
  const url = `${site}/developer/docs/files/${name}`;
  const response = await fetch(url);
  if (!response.ok) {
    console.error(`${url}: HTTP ${response.status}`);
    process.exit(1);
  }
  return Buffer.from(await response.arrayBuffer());
}

const iconsOnly = process.argv.includes("--icons");
const client = join(root, "armata-client");
if (!iconsOnly) {
  await mkdir(client, { recursive: true });
  for (const name of files) {
    const bytes = await download(name);
    await writeFile(join(client, name), bytes);
    console.log(`${name.padEnd(24)} ${String(bytes.length).padStart(9)} bytes`);
  }
  console.log(`saved in ${client}`);
}

// the units' icons (the site's artwork: a nice-to-have, so a site that changed is said, not fatal)
try {
  const text = async (path) => {
    const response = await fetch(`${site}${path}`);
    if (!response.ok) throw new Error(`${site}${path}: HTTP ${response.status}`);
    return response.text();
  };
  const main = mainScriptOf(await text("/"));
  if (!main) throw new Error("the site's page names no main script");
  const script = iconsScriptOf(await text(main));
  if (!script) throw new Error(`${main} names no icons script`);
  const icons = unitIconsOf(await text(`/${script}`));
  const count = Object.keys(icons).length;
  if (!count) throw new Error(`${script} holds no unit icon`);
  const dir = join(import.meta.dirname, "..", "public", "armata-icons", "units");
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  for (const [key, svg] of Object.entries(icons)) await writeFile(join(dir, `${key}.svg`), svg);
  console.log(`${count} unit icons saved in ${dir}`);
} catch (error) {
  console.warn(`unit icons not fetched (the replay draws shapes instead): ${error instanceof Error ? error.message : error}`);
}

if (!iconsOnly && process.argv.includes("--sim")) {
  // the docs' download table: armata-{macos,linux}-{arm64,x64}, armata-windows-x64.exe
  const os = { darwin: "macos", linux: "linux", win32: "windows" }[process.platform];
  const arch = { arm64: "arm64", x64: "x64" }[process.arch];
  if (!os || !arch || (os === "windows" && arch !== "x64")) {
    console.error(`no simulation is published for ${process.platform}/${process.arch}`);
    process.exit(1);
  }
  const name = `armata-${os}-${arch}${os === "windows" ? ".exe" : ""}`;
  const sim = join(root, "armata-sim");
  await mkdir(sim, { recursive: true });
  const bytes = await download(name);
  // written aside, then renamed: a training running the old one is never handed half a file
  const target = join(sim, os === "windows" ? "armata.exe" : "armata");
  await writeFile(`${target}.part`, bytes);
  await chmod(`${target}.part`, 0o755);
  await rename(`${target}.part`, target);
  console.log(`${name.padEnd(24)} ${String(bytes.length).padStart(9)} bytes`);
  console.log(`saved as ${target}`);
}
