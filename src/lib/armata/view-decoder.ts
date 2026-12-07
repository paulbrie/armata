/**
 * Armata's stream decoder over its two vendored modules (frame_reader's WebAssembly and observation.ts's typed
 * views), whoever loaded them: the agent worker from vendor/ (decoder.ts), a browser worker from its bundle
 * (lab/). Pure: no node: imports.
 */

/** One battle stream's decoder: `open` at each keyframe open, `decode` every publication in order. */
export interface ViewDecoder {
  open(layout: string): void;
  /** false for a stale record; throws on a record that doesn't follow the last (reopen from a keyframe) */
  decode(words: Uint32Array): boolean;
  /** the side's current view as plain objects (copied out: safe to keep), or null before the first record */
  plainView(): unknown;
  /** its decoded state back to the module's memory (a game's end): a reader not freed stays there for good */
  free?(): void;
}

// The shapes of the vendored modules used here (frame_reader.d.ts, observation.ts).
export interface FrameReaderInstance {
  decode(words: Uint32Array): boolean;
  observation(): number | undefined;
  free(): void;
}
export interface FrameReaderModule {
  FrameReader: new (layout: string) => FrameReaderInstance;
  initSync(input: { module: BufferSource | WebAssembly.Module }): { memory: WebAssembly.Memory };
}
export interface ObservationModule {
  TableSource: new (memory: WebAssembly.Memory, guard: boolean) => unknown;
  decodedViews(source: unknown, header: number): unknown;
  toPlain(views: unknown): unknown;
}

/** Each call of the returned factory makes a decoder for one stream, over the module instance's memory. */
export function decoderFactory(frames: FrameReaderModule, views: ObservationModule, memory: WebAssembly.Memory): () => ViewDecoder {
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
      free() {
        reader?.free();
        reader = null;
        source = null;
      },
    };
  };
}
