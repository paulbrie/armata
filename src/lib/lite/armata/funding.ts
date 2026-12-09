import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import type { LiteConfig } from "../trainer";

/**
 * #733, East's income as the settings want it. Pure.
 */

/** each map as played with equal funding: its scenario with the built-in AI's income bonus taken out (made once) */
const evenly = new Map<string, WasmMapSource>();

/**
 * The map as the settings want it (#733): with `funding` "equal", the built-in AI's income bonus out of the battle's
 * rules (Armata's medium gives it +30 %, hard +60 %). The rules travel in the scenario; the browser's engine refuses
 * to resume a recording whose scenario was edited, so such a map is started afresh (`fresh`: `new Battle(scenario,
 * seed)`, the recording's seed).
 */
export function fundedSource(config: Pick<LiteConfig, "funding">, source: WasmMapSource): WasmMapSource {
  if (config.funding !== "equal") return source;
  let even = evenly.get(source.key);
  if (!even) {
    const scenario = JSON.parse(source.scenario) as { skirmish?: { rules?: Record<string, unknown> } };
    if (scenario.skirmish?.rules) scenario.skirmish.rules.ai_income_bonus_percent = 0;
    // its recording no longer matches it: the battle starts afresh from it, with the recording's seed
    even = { ...source, scenario: JSON.stringify(scenario), fresh: true };
    if (evenly.size >= 12) evenly.delete(evenly.keys().next().value!);
    evenly.set(source.key, even);
  }
  return even;
}

