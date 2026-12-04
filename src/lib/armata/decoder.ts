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
