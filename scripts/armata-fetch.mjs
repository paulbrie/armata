/**
 * Downloads Armata's reference files from the game's developer docs (all gitignored):
 *
 *   npm run armata:fetch              the decoder and the views the agent worker reads the battle through
 *                                     (vendor/armata-client/)
 *   npm run armata:fetch -- --sample  also the docs' recorded sample stream (1.7 MB)
 *   npm run armata:fetch -- --sim     also `armata`, the battle simulation as a command line (~100 MB), what the
 *                                     tiny nets train against (vendor/armata-sim/armata, this machine's platform)
 *
 * The files are built with the site, so they speak the protocol version the live game speaks:
 * fetch again when the briefing's `api` changes (the worker refuses an api it doesn't know), and the simulation
 * when it refuses a state another build made.
 * ARMATA_SITE_URL overrides the site (default https://www.armata.game).
 */
import { chmod, mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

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

const client = join(root, "armata-client");
await mkdir(client, { recursive: true });
for (const name of files) {
  const bytes = await download(name);
  await writeFile(join(client, name), bytes);
  console.log(`${name.padEnd(24)} ${String(bytes.length).padStart(9)} bytes`);
}
console.log(`saved in ${client}`);

if (process.argv.includes("--sim")) {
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
