import { EngineError, type GameEngine } from "@/lib/armata/sim/wasm";
import { sessionCaller, sessionEngine, type SessionModule } from "./session";

/**
 * Finds and loads Armata's game module from the live site (knowledge/armata-browser-sim.md). Its files have
 * hashed names that change with every deploy, so they are looked up in the site's index each time; the site
 * answers `access-control-allow-origin: *`, so a page (or a worker) of ours can load them. The module is the
 * site's internal engine, not a documented interface: what it needs is checked before it is used.
 */

export const ARMATA_SITE = "https://www.armata.game";

export interface EngineFiles {
  /** the wasm-bindgen glue (an ES module) */
  glue: string;
  wasm: string;
}

/** The glue's file names in a page or a script: `assets/module-<hash>.js`. */
export function glueCandidates(text: string, site: string): string[] {
  const names = [...text.matchAll(/(?:\/|\.\/)?assets\/(module-[\w-]+\.js)/g)].map((match) => `${site}/assets/${match[1]}`);
  return [...new Set(names)];
}

/** The engine's WebAssembly named in the glue: `game_wasm_bg-<hash>.wasm`. */
export function wasmIn(glue: string, site: string): string | null {
  const name = glue.match(/game_wasm_bg-[\w-]+\.wasm/)?.[0];
  return name ? `${site}/assets/${name}` : null;
}

export async function findEngine(site: string = ARMATA_SITE, fetcher: typeof fetch = fetch): Promise<EngineFiles> {
  const text = async (url: string) => {
    const response = await fetcher(url, { cache: "no-cache", credentials: "omit" });
    if (!response.ok) throw new EngineError(`${url}: HTTP ${response.status}`);
    return response.text();
  };
  const page = await text(`${site}/`);
  let candidates = glueCandidates(page, site);
  if (!candidates.length) {
    // not preloaded: look in the page's entry scripts
    const entries = [...page.matchAll(/src="(\/assets\/index-[\w-]+\.js)"/g)].map((match) => `${site}${match[1]}`);
    for (const entry of entries) candidates = [...candidates, ...glueCandidates(await text(entry), site)];
  }
  for (const glue of candidates) {
    const wasm = wasmIn(await text(glue), site);
    if (wasm) return { glue, wasm };
  }
  throw new EngineError(`Armata's game module was not found on ${site} (the site changed how it ships it)`);
}

/** What the trainer calls on the engine: checked, so a changed engine fails with a reason rather than mid-game. */
export const BATTLE_METHODS = [
  "tick",
  "finished",
  "digest",
  "step",
  "accept_order",
  "publish",
  "publication_ptr",
  "observation_layout",
  "free",
] as const;

interface GlueNamespace {
  Battle?: { resume?: unknown; prototype?: Record<string, unknown> };
  /** armata.game since 2026-12-10: the battle behind a session (`session.ts`) */
  Session?: unknown;
  aborted?: unknown;
  default?: (input: { module_or_path: WebAssembly.Module }) => Promise<{ memory?: WebAssembly.Memory }>;
}

/** The engine behind a session (its battle's methods are named in each call: checked as they're called). */
const sessionShaped = (ns: GlueNamespace) => typeof ns.Session === "function";

/** The names it lacks (empty: usable). */
export function missingFromEngine(ns: GlueNamespace): string[] {
  const missing: string[] = [];
  if (typeof ns.default !== "function") missing.push("init");
  if (sessionShaped(ns)) return missing;
  if (typeof ns.Battle?.resume !== "function") missing.push("Battle.resume");
  for (const name of BATTLE_METHODS) if (typeof ns.Battle?.prototype?.[name] !== "function") missing.push(`Battle.${name}`);
  return missing;
}

/** Imports the glue, compiles and instantiates the module. In a worker (Chrome refuses big modules' sync init on a page). */
export async function loadEngine(files: EngineFiles, fetcher: typeof fetch = fetch): Promise<GameEngine> {
  const exported = (await import(/* webpackIgnore: true */ files.glue)) as Record<string, unknown>;
  // the glue exports the bindings' namespace under a minified name (with its Battle, or since 2026-12-10 its Session)
  const ns = (Object.values(exported).find((value) => value && typeof value === "object" && ("Battle" in value || "Session" in value)) ?? exported) as GlueNamespace;
  const missing = missingFromEngine(ns);
  if (missing.length) throw new EngineError(`Armata's game module changed: it lacks ${missing.join(", ")}`);
  const response = await fetcher(files.wasm, { credentials: "omit" });
  if (!response.ok) throw new EngineError(`${files.wasm}: HTTP ${response.status}`);
  const compiled = await WebAssembly.compile(await response.arrayBuffer());
  const instance = await ns.default!({ module_or_path: compiled });
  if (!instance.memory) throw new EngineError("Armata's game module has no memory export");
  if (sessionShaped(ns)) return sessionEngine(sessionCaller(ns as SessionModule), instance.memory);
  return { Battle: ns.Battle as GameEngine["Battle"], memory: instance.memory };
}
