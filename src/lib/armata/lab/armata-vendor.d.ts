// Armata's decoder, bundled into the lab's worker from vendor/armata-client/ by scripts/build-lab-worker.mjs
// (esbuild alias `armata-vendor`). Declared here so the code type-checks without the fetched files.
declare module "armata-vendor/frame_reader.js" {
  export class FrameReader {
    constructor(layout: string);
    decode(words: Uint32Array): boolean;
    observation(): number | undefined;
    free(): void;
  }
  export function initSync(input: { module: BufferSource | WebAssembly.Module }): { memory: WebAssembly.Memory };
}

declare module "armata-vendor/observation.ts" {
  export class TableSource {
    constructor(memory: WebAssembly.Memory, guard: boolean);
  }
  export function decodedViews(source: unknown, header: number): unknown;
  export function toPlain(views: unknown): unknown;
}
