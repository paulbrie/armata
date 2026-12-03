import { BriefingSchema } from "@/schemas/armata/briefing";
import { PlainViewSchema, type PlainView } from "@/schemas/armata/view";
import { buildBattleContext, type BattleContext } from "@/lib/armata/situation";
import { sampleBriefing } from "@/lib/armata/fixtures/briefing";
import sampleViews from "@/lib/armata/fixtures/sample-views.json";

/** Test fixtures: the docs' sample views (Blue, ticks 95 and 114) and a briefing that fits them. */

export { sampleBriefing };

/** The raw plain views, as the decoder's `toPlain` gives them (floats for ids). */
export const rawSampleViews: unknown[] = sampleViews.views;

export function sampleView(index: 0 | 1 = 1): PlainView {
  return PlainViewSchema.parse(structuredClone(rawSampleViews[index]));
}

export function sampleContext(overrides: Partial<{ you: number }> = {}): BattleContext {
  return buildBattleContext(BriefingSchema.parse({ ...sampleBriefing, ...overrides }));
}
