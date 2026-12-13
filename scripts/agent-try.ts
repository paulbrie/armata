/**
 * Asks a commander for one decision on a recorded situation, without the game: for working on the prompt
 * and seeing what Claude would order. Uses the fixture briefing and a view from the docs' sample stream.
 *
 *   npm run agent:try                               Claude CLI, its default model
 *   npm run agent:try -- --model haiku --view 1     another model, the later view (0: tick 95, 1: tick 114)
 *   npm run agent:try -- --commander scripted
 *   npm run agent:try -- --prompt                   print the prompt only
 *   npm run agent:try -- --say "focus the tanks"    with a person's instruction (repeat for several)
 *   npm run agent:try -- --general "prefer helicopters to move troops"   with the agent's general instructions
 *   npm run agent:try -- --doctrine my-doctrine.txt   with an agent's own doctrine (#442) instead of the built-in one
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { env } from "@/lib/env";
import { BriefingSchema } from "@/schemas/armata/briefing";
import { PlainViewSchema } from "@/schemas/armata/view";
import { buildBattleContext, buildSituation } from "@/lib/armata/situation";
import { decisionMessage, systemPrompt } from "@/lib/armata/commanders/prompt";
import { ClaudeCliCommander } from "@/lib/armata/commanders/claude-cli";
import { ScriptedCommander } from "@/lib/armata/commanders/scripted";
import { savedDoctrine } from "@/lib/armata/commanders/doctrine";
import { emptyMemory, type Instruction } from "@/lib/armata/commanders/types";
import { labelOrder, unitNamesOf } from "@/lib/armata/orders";
import { sampleBriefing } from "@/lib/armata/fixtures/briefing";

const { values } = parseArgs({
  options: {
    commander: { type: "string", default: "claude" },
    model: { type: "string" },
    view: { type: "string", default: "1" },
    prompt: { type: "boolean", default: false },
    say: { type: "string", multiple: true, default: [] },
    general: { type: "string", default: "" },
    doctrine: { type: "string" },
  },
});

const fixture = JSON.parse(readFileSync(join(process.cwd(), "src/lib/armata/fixtures/sample-views.json"), "utf8")) as {
  views: unknown[];
};
const context = buildBattleContext(BriefingSchema.parse(sampleBriefing));
const situation = buildSituation(context, PlainViewSchema.parse(fixture.views[Number(values.view)]));
const memory = emptyMemory();
const instructions: Instruction[] = values.say.map((text, index) => ({ id: index + 1, text, fresh: true }));
const doctrine = values.doctrine ? savedDoctrine(readFileSync(values.doctrine, "utf8")) : null;

if (values.prompt) {
  console.log(`--- system ---\n${systemPrompt(context, { decisionIntervalS: 15, doctrine })}\n\n--- message ---\n${decisionMessage(situation, memory, instructions, values.general)}`);
  process.exit(0);
}

async function main(): Promise<void> {
  const commander =
    values.commander === "scripted"
      ? new ScriptedCommander()
      : new ClaudeCliCommander({ bin: env.CLAUDE_BIN, model: values.model ?? null, decisionIntervalS: 15, doctrine: async () => doctrine });
  const started = Date.now();
  const decision = await commander.decide({ context, situation, memory, instructions, general: values.general });
  console.log(`${commander.kind}${commander.model ? ` (${commander.model})` : ""}, ${((Date.now() - started) / 1000).toFixed(1)} s`);
  if (decision.reply) console.log(`\nREPLY: ${decision.reply}`);
  console.log(`\nRATIONALE: ${decision.rationale}\n\nPLAN: ${decision.plan}`);
  if (decision.explanation) console.log(`\nEXPLANATION (#454):\n${decision.explanation}`);
  console.log("\nORDERS:");
  for (const order of decision.orders) console.log(`- ${labelOrder(order, context, unitNamesOf(situation))}   ${JSON.stringify(order)}`);
  // #945: what watchers see over the units (its labels, else its orders in words)
  const notes = "annotations" in commander ? commander.annotations() : [];
  if (notes.length) {
    console.log("\nWATCHERS SEE (#945):");
    for (const note of notes) console.log(`- ${note.unit !== undefined ? `#${note.unit}` : "entry"}: ${note.text}${note.to && "unit" in note.to ? ` → enemy #${note.to.unit}` : ""}`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
