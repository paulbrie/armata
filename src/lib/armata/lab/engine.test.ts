import { describe, expect, it } from "vitest";
import { BATTLE_METHODS, findEngine, glueCandidates, missingFromEngine, wasmIn } from "@/lib/armata/lab/engine";
import { EngineError } from "@/lib/armata/sim/wasm";

const site = "https://game.test";

function fetcher(pages: Record<string, string>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    const body = pages[url];
    return new Response(body ?? "missing", { status: body === undefined ? 404 : 200 });
  }) as typeof fetch;
}

describe("the engine's files on the site", () => {
  it("reads the glue's names from a page and the module's from the glue", () => {
    const page = '<link rel="modulepreload" href="/assets/module-CEJ_1.js"><script src="./assets/module-x-2.js"></script>/assets/module-CEJ_1.js';
    expect(glueCandidates(page, site)).toEqual([`${site}/assets/module-CEJ_1.js`, `${site}/assets/module-x-2.js`]);
    expect(wasmIn('new URL("game_wasm_bg-lWBK8t6s.wasm", import.meta.url)', site)).toBe(`${site}/assets/game_wasm_bg-lWBK8t6s.wasm`);
    expect(wasmIn("export const x = 1", site)).toBeNull();
  });

  it("finds the glue that names the engine, looking in the entry scripts when nothing is preloaded", async () => {
    const files = await findEngine(
      site,
      fetcher({
        [`${site}/`]: '<script type="module" src="/assets/index-AbC.js"></script>',
        [`${site}/assets/index-AbC.js`]: 'import("./assets/module-small.js");import("./assets/module-big.js")',
        [`${site}/assets/module-small.js`]: "export const a = 1",
        [`${site}/assets/module-big.js`]: 'fetch("game_wasm_bg-H4sh.wasm")',
      }),
    );
    expect(files).toEqual({ glue: `${site}/assets/module-big.js`, wasm: `${site}/assets/game_wasm_bg-H4sh.wasm` });
  });

  it("says so when the site no longer ships it that way", async () => {
    await expect(findEngine(site, fetcher({ [`${site}/`]: "<html></html>" }))).rejects.toBeInstanceOf(EngineError);
    await expect(findEngine(site, fetcher({}))).rejects.toThrow(/HTTP 404/);
  });

  it("checks the module has what the trainer calls", () => {
    const prototype = Object.fromEntries(BATTLE_METHODS.map((name) => [name, () => {}]));
    const ns = { default: async () => ({}), Battle: { resume: () => {}, prototype } };
    expect(missingFromEngine(ns)).toEqual([]);
    const withoutStep: Record<string, unknown> = { ...prototype };
    delete withoutStep.step;
    expect(missingFromEngine({ Battle: { prototype: withoutStep } })).toEqual(["init", "Battle.resume", "Battle.step"]);
    // armata.game since 2026-12-10: the battle behind a session (its methods named in each call)
    expect(missingFromEngine({ default: async () => ({}), Session: class {} })).toEqual([]);
    expect(missingFromEngine({ Session: class {} })).toEqual(["init"]);
  });
});
