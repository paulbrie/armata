import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Armata's official stream decoder (a WebAssembly module and the typed views over its tables), fetched from
 * the game by `npm run armata:fetch` into vendor/armata-client/. It is loaded at run time, by path: the files
 * are the live game's build, not part of this repository. Only the agent worker uses it (never Next).
 */

export const DEFAULT_CLIENT_DIR = "vendor/armata-client";

/** One battle stream's decoder: `open` at each keyframe open, `decode` every publication in order. */
export interface ViewDecoder {
  open(layout: string): void;
  /** false for a stale record; throws on a record that doesn't follow the last (reopen from a keyframe) */
  decode(words: Uint32Array): boolean;
  /** the side's current view as plain objects (copied out: safe to keep), or null before the first record */
  plainView(): unknown;
}

// The shapes of the vendored modules this file uses (frame_reader.d.ts, observation.ts).
interface FrameReaderInstance {
  decode(words: Uint32Array): boolean;
  observation(): number | undefined;
  free(): void;
}
interface FrameReaderModule {
  FrameReader: new (layout: string) => FrameReaderInstance;
  initSync(input: { module: BufferSource }): { memory: WebAssembly.Memory };
}
interface ObservationModule {
  TableSource: new (memory: WebAssembly.Memory, guard: boolean) => unknown;
  decodedViews(source: unknown, header: number): unknown;
  toPlain(views: unknown): unknown;
}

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

  return () => {
    let reader: FrameReaderInstance | null = null;
    let source: unknown = null;
    return {
      open(layout) {
        reader?.free();
        reader = new frames.FrameReader(layout);
        source = new views.TableSource(memory, true);
      },
      decode(words) {
        if (!reader) throw new Error("decode before open");
        return reader.decode(words);
      },
      plainView() {
        const header = reader?.observation();
        if (!reader || header === undefined) return null;
        return views.toPlain(views.decodedViews(source, header));
      },
    };
  };
}
