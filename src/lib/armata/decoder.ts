import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { decoderFactory, type FrameReaderModule, type ObservationModule, type ViewDecoder } from "@/lib/armata/view-decoder";

/**
 * Armata's official stream decoder (a WebAssembly module and the typed views over its tables), fetched from
 * the game by `npm run armata:fetch` into vendor/armata-client/. It is loaded at run time, by path: the files
 * are the live game's build, not part of this repository. Only the agent worker uses it (never Next).
 */

export const DEFAULT_CLIENT_DIR = "vendor/armata-client";

export type { ViewDecoder } from "@/lib/armata/view-decoder";

export class DecoderMissingError extends Error {
  constructor(dir: string) {
    super(`Armata's decoder is not in ${dir}: run \`npm run armata:fetch\``);
    this.name = "DecoderMissingError";
  }
}

/** Loads the module once per process; each call to the returned factory makes a decoder for one stream. */
export async function loadDecoderFactory(dir: string = DEFAULT_CLIENT_DIR): Promise<() => ViewDecoder> {
  const root = resolve(dir);
  for (const file of ["frame_reader.js", "frame_reader_bg.wasm", "observation.ts", "observationTables.ts"]) {
    if (!existsSync(join(root, file))) throw new DecoderMissingError(root);
  }
  const frames = (await import(/* webpackIgnore: true */ pathToFileURL(join(root, "frame_reader.js")).href)) as FrameReaderModule;
  const views = (await import(/* webpackIgnore: true */ pathToFileURL(join(root, "observation.ts")).href)) as ObservationModule;
  const { memory } = frames.initSync({ module: await readFile(join(root, "frame_reader_bg.wasm")) });
  return decoderFactory(frames, views, memory);
}

/** The decoder's files, as `npm run armata:fetch` takes them from armata.game's developer docs. */
export const DECODER_FILES = ["frame_reader.js", "frame_reader_bg.wasm", "frame_reader.d.ts", "observation.ts", "observationTables.ts"] as const;

/** A decoder that follows armata.game's: `current()` makes one from the latest loaded, `refresh()` looks for a newer one. */
export interface LiveDecoder {
  current(): ViewDecoder;
  /** fetches armata.game's decoder; loads it when it differs from the one in use (true: a new one is in use) */
  refresh(): Promise<boolean>;
  /** what's in use: "vendor" (the build's copy) or the fetched one's digest */
  version(): string;
}

/**
 * #945, the agent worker's decoder (armata.game changes how its battles are published now and then: 2026-12-13, twice
 * in an evening, and a decoder older than its battle servers refuses them, "the publication layout is not this
 * writer's", until the next deploy fetched it again). It starts from armata.game's current one (vendor's copy when
 * that can't be had) and `refresh` takes a newer one into use for the battles that start after it. Each version is
 * written to its own folder (a module is loaded once per path).
 */
export async function liveDecoder(options: {
  site: string;
  /** where fetched versions are kept: a private folder of its own made right in it (0700; the system's temp folder) */
  dir: string;
  fetch?: typeof fetch;
  log?: { info: (detail: object, message: string) => void; warn: (detail: object, message: string) => void };
}): Promise<LiveDecoder> {
  const get = options.fetch ?? fetch;
  const { createHash } = await import("node:crypto");
  const { mkdir, mkdtemp, writeFile } = await import("node:fs/promises");
  // (its own folder, made right in `dir`, the sticky temp folder: 0700, nobody else can rename it or write in it; none:
  // vendor's copy plays, as when armata.game can't be reached)
  const home = await mkdtemp(join(resolve(options.dir), "armata-decoder-")).catch((error: unknown) => {
    options.log?.warn({ err: error instanceof Error ? error.message : String(error) }, "Armata's decoder has no folder to be kept in: vendor's plays");
    return null;
  });
  let factory: (() => ViewDecoder) | null = null;
  let version = "vendor";
  let running: Promise<boolean> | null = null;
  const refresh = (): Promise<boolean> => (running ??= look().finally(() => (running = null)));
  const look = async (): Promise<boolean> => {
    if (!home) return false;
    try {
      const files: Record<string, Buffer> = {};
      for (const name of DECODER_FILES) {
        const response = await get(`${options.site.replace(/\/+$/, "")}/developer/docs/files/${name}`);
        if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
        files[name] = Buffer.from(await response.arrayBuffer());
      }
      // (every file: a change to the tables alone is a new decoder too)
      const hash = createHash("sha256");
      for (const name of DECODER_FILES) hash.update(name).update(files[name]!);
      const digest = hash.digest("hex").slice(0, 12);
      if (digest === version && factory) return false;
      const folder = join(home, digest);
      await mkdir(folder, { recursive: true });
      for (const [name, bytes] of Object.entries(files)) await writeFile(join(folder, name), bytes);
      factory = await loadDecoderFactory(folder);
      const was = version;
      version = digest;
      options.log?.info({ from: was, to: digest }, "Armata's decoder: a new one in use");
      return true;
    } catch (error) {
      options.log?.warn({ err: error instanceof Error ? error.message : String(error), version }, "Armata's decoder couldn't be fetched: the one in use stays");
      return false;
    }
  };
  if (!(await refresh())) factory = await loadDecoderFactory();
  return { current: () => factory!(), refresh, version: () => version };
}
