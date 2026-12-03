/**
 * Downloads Armata's reference stream decoder into vendor/armata-client/ (gitignored):
 *
 *   npm run armata:fetch              the decoder and the views the agent worker reads the battle through
 *   npm run armata:fetch -- --sample  also the docs' recorded sample stream (1.7 MB)
 *
 * The files are built with the game's site, so they speak the protocol version the live game speaks:
 * fetch again when the briefing's `api` changes (the worker refuses an api it doesn't know).
 * ARMATA_SITE_URL overrides the site (default https://www.armata.game).
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const site = (process.env.ARMATA_SITE_URL || "https://www.armata.game").replace(/\/+$/, "");
const target = join(import.meta.dirname, "..", "vendor", "armata-client");
const files = ["frame_reader.js", "frame_reader_bg.wasm", "frame_reader.d.ts", "observation.ts", "observationTables.ts"];
if (process.argv.includes("--sample")) files.push("sample-stream.json");

await mkdir(target, { recursive: true });
for (const name of files) {
  const url = `${site}/developer/docs/files/${name}`;
  const response = await fetch(url);
  if (!response.ok) {
    console.error(`${url}: HTTP ${response.status}`);
    process.exit(1);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  await writeFile(join(target, name), bytes);
  console.log(`${name.padEnd(24)} ${String(bytes.length).padStart(9)} bytes`);
}
console.log(`saved in ${target}`);
