/**
 * Builds the browser extension (extension/): the Commander panel over the game, the chat with your AI.
 *
 *   npm run extension:build            → extension/dist/ (load unpacked) + public/extension/armata-commander.zip
 *   npm run extension:build -- --test  → extension/dist-test/ (open shadow root, for Playwright), no zip
 *
 * The app's address is baked in (the extension's host permission must name it): APP_URL (the public origin)
 * + NEXT_BASE_PATH, from the environment / .env; on Railway https://$RAILWAY_PUBLIC_DOMAIN (its variables reach the
 * build); else http://localhost:3022 + the base path.
 * The game's pages it runs on: www.armata.game and armata.game, plus ARMATA_SITE_URL's origin.
 */
import { mkdir, readFile, rm, writeFile, readdir } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { crc32, deflateRawSync } from "node:zlib";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: { test: { type: "boolean", default: false } } });

const basePath = (process.env.NEXT_BASE_PATH ?? "").replace(/\/+$/, "");
const railway = process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : "";
const origin = new URL(process.env.APP_URL || railway || "http://localhost:3022").origin;
const appUrl = `${origin}${basePath}`;
const gameOrigins = [...new Set(["https://www.armata.game", "https://armata.game", new URL(process.env.ARMATA_SITE_URL || "https://www.armata.game").origin])];
/**
 * The extension's own version (the manifest's): bumped with each change to the extension, so an installed copy can be
 * told from a newer one (chrome://extensions shows it). Until 0.2.0 it was package.json's (0.1.0). 0.2.0: the Battle tab.
 * 0.2.1: the tab strip no longer shrinks to its diamonds under a long tab (#909).
 */
const version = "0.2.1";

const out = join(root, "extension", values.test ? "dist-test" : "dist");
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

await build({
  entryPoints: { background: join(root, "extension/src/background.ts"), content: join(root, "extension/src/content.tsx") },
  outdir: out,
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "chrome120",
  jsx: "automatic",
  minify: !values.test,
  legalComments: "none",
  tsconfig: join(root, "tsconfig.json"),
  define: {
    __APP_URL__: JSON.stringify(appUrl),
    __SHADOW_MODE__: JSON.stringify(values.test ? "open" : "closed"),
    __GAME_ORIGINS__: JSON.stringify(gameOrigins),
    __TEST_BUILD__: JSON.stringify(Boolean(values.test)),
    __GAME_URL__: JSON.stringify(`${gameOrigins[0]}/`),
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  logLevel: "warning",
});

const manifest = {
  manifest_version: 3,
  // the server in the name: each build talks to one app only (#452: the box's build was taken for production's)
  name: `Armata Commander (${new URL(origin).host})`,
  version,
  description: `Command your Armata AI on ${new URL(appUrl).host} from over the game: tell it what to do, see what it decides.`,
  // scripting: the icon puts the panel into a game tab opened before the extension was (re)loaded (Chrome
  // doesn't inject content scripts into tabs already open); the game's origins are the content script's anyway
  permissions: ["storage", "scripting"],
  host_permissions: [`${origin}/*`, ...gameOrigins.map((game) => `${game}/*`)],
  background: { service_worker: "background.js" },
  action: { default_title: `Show or hide the Commander panel (${new URL(origin).host})` },
  content_scripts: [
    {
      matches: gameOrigins.map((game) => `${game}/*`),
      js: ["content.js"],
      run_at: "document_start",
      all_frames: true,
    },
  ],
};
await writeFile(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

if (!values.test) {
  const zipPath = join(root, "public/extension/armata-commander.zip");
  await mkdir(dirname(zipPath), { recursive: true });
  await writeFile(zipPath, await zipFolder(out, "armata-commander"));
  console.log(`extension for ${appUrl} → ${relative(root, out)}/ and ${relative(root, zipPath)}`);
} else {
  console.log(`test extension for ${appUrl} → ${relative(root, out)}/`);
}

/** A zip of a folder's files under `prefix/` (deflate; enough of the format for a few files). */
async function zipFolder(folder, prefix) {
  const files = (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(`${prefix}/${relative(folder, file).split("\\").join("/")}`);
    const data = await readFile(file);
    const packed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // utf-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(0, 10); // time, date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, packed);
    centrals.push(central, name);
    offset += local.length + name.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
