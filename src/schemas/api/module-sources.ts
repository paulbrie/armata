import { z } from "zod";

/**
 * #932: what goes into the public player module (public/tnn/armata-tnn.mjs, /networks): `npm run lab:build` writes it
 * beside the module (public/tnn/armata-tnn.sources.json) from the bundler's own list of what it read, so it is exactly
 * what that build bundled. Our TypeScript whole, as written (comments kept); a library only by its name and size.
 */
export const ModuleSourceFileSchema = z.object({
  /** from the repository's root: "src/lib/armata/tnn/player.ts" */
  path: z.string().min(1),
  /** the files of ours it imports, as the bundler resolved them (type-only imports are gone by then) */
  imports: z.array(z.string()),
  source: z.string(),
});
export type ModuleSourceFile = z.output<typeof ModuleSourceFileSchema>;

export const ModuleLibrarySchema = z.object({
  name: z.string().min(1),
  version: z.string().nullable(),
  /** its files the bundler read, and their size (the bundler keeps only what is used) */
  files: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
});
export type ModuleLibrary = z.output<typeof ModuleLibrarySchema>;

/** GET /tnn/armata-tnn.sources.json (anyone) */
export const ModuleSourcesSchema = z.object({
  /** the module's file name: "armata-tnn.mjs" */
  module: z.string().min(1),
  /** where the bundler starts: the module's exports */
  entry: z.string().min(1),
  /** the built module's size (minified) */
  bytes: z.number().int().nonnegative(),
  files: z.array(ModuleSourceFileSchema),
  libraries: z.array(ModuleLibrarySchema),
});
export type ModuleSources = z.output<typeof ModuleSourcesSchema>;
