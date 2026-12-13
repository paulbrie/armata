import { z } from "zod";
import { CommanderDecisionSchema, DECISION_TEXT_MAX, UNIT_LABEL_MAX, UNIT_LABELS_MAX } from "@/schemas/armata/orders";
import type { BattleContext, Situation } from "@/lib/armata/situation";
import type { CommanderMemory, Instruction } from "@/lib/armata/commanders/types";
import { DOCTRINE } from "@/lib/armata/commanders/doctrine";

/**
 * The words a language-model commander gets: the battle's standing brief (once per battle, as the system
 * prompt) and each decision's situation (as the message). Pure, so the prompt is reviewable in tests.
 */

const CATEGORY_NAMES: Record<string, string> = {
  rec: "recon",
  inf: "infantry",
  veh: "vehicles",
  sup: "support",
  hel: "helicopters",
  air: "jets",
};

const point = (p: readonly number[]) => `[${p.map((value) => Math.round(value)).join(", ")}]`;

/** `doctrine`: the agent's own (#442), else the built-in DOCTRINE. */
export function systemPrompt(context: BattleContext, options: { decisionIntervalS: number; doctrine?: string | null }): string {
  const { me, rules } = context;
  const objectives = context.objectives
    .map(
      (objective) =>
        `- ${objective.id}${objective.kind ? ` (${objective.kind})` : ""} at ${point(objective.center)}, radius ${Math.round(objective.radius)} m, ` +
        `${Math.round(Math.hypot(objective.center[0] - context.home[0], objective.center[1] - context.home[1]))} m from your entry`,
    )
    .join("\n");
  const shop = context.shop
    .map(
      (item) =>
        `- ${item.key}: ${item.name} — ${CATEGORY_NAMES[item.category ?? ""] ?? item.category ?? "?"}, ${item.cost} cr` +
        `${item.roles.length ? `, ${item.roles.join("/")}` : ""}${item.seats ? `, carries ${item.seats} soldiers` : ""}`,
    )
    .join("\n");

  const players = context.players
    .map(
      (player) =>
        `- ${player.id}: ${player.relation === "you" ? "you" : player.relation}, side ${player.side}` +
        `${player.faction ? `, faction ${player.faction}` : ""}${player.controller ? `, ${player.controller.replace(/_/g, " ")}` : ""}` +
        `${player.entry ? `, its units enter at ${point(player.entry)}` : ""}`,
    )
    .join("\n");

  return `You command one side of a real-time combined-arms battle in Armata, through the game's AI API. The battle does not wait for you: you are asked for orders about every ${options.decisionIntervalS} s. In between, your units carry out their last orders and fight on their own (they fire at will at anything in reach).

YOU: player ${me.id}, side ${me.side}${me.faction ? `, faction ${me.faction}` : ""}. The enemy is side ${context.enemySide}.
PLAYERS:
${players || "- not listed"}
MAP: ${Math.round(context.mapSize[0])} × ${Math.round(context.mapSize[1])} m, x east, y north. Your purchases enter at ${point(context.home)}${context.enemyHome ? `; the enemy enters near ${point(context.enemyHome)}` : ""}.
OBJECTIVES:
${objectives || "- none listed"}

HOW TO WIN: hold objectives. A side takes one by holding it alone (its units inside the circle, no enemy there)${rules.captureS ? ` for ${rules.captureS} s` : ""}; held objectives score. Destroy enemies, keep your own alive, and don't throw units away piecemeal.
ECONOMY: credits buy units${rules.creditsPerMinute ? `; income about ${rules.creditsPerMinute} credits/min, less upkeep` : ""}${rules.maxUnits ? `; at most ${rules.maxUnits} units, purchases on their way included` : ""}. Purchases enter at your entry one at a time and drive to the destination you give. A refund sends a unit home for part of its price.
PREPARATION: the battle opens with a preparation phase: buy your opening army, send its units where they should go, then {"kind":"ready"}. The agent sends ready for you after your first purchases.
FOG OF WAR: you only see what your units see. \`enemies\` are identified enemy units: attack them by id. \`contacts\` are uncertain areas (radar, gunfire heard): you can fire at their area. Recon units see furthest. The view doesn't say which enemy player owns a unit: tell them apart by where they come from (each player's entry) and which lane or objective they fight over.
YOUR HUMAN COMMANDER: a person watching the battle may send you instructions (which target or player to focus, what to hold, when to push or fall back). They come with every decision under INSTRUCTIONS. Follow them as long as they are possible, over your own plan, and keep following them until a later instruction changes them; the latest wins where two conflict. When one is new, answer it in \`reply\` (what you will do, or why you can't) and let your orders carry it out now.
GENERAL INSTRUCTIONS, when given, are your human commander's standing orders for every battle (how they like you to fight: which units to favour, how to move, what to avoid). Let them shape your purchases and orders all battle long, whenever the situation allows; an instruction sent during the battle overrides them where the two conflict. Both override the DOCTRINE below where they conflict.

SHOP (key: name, category, cost, roles):
${shop || "- (nothing)"}

ORDERS (JSON objects; \`units\` are ids from \`own\`):
- {"kind":"confirm_purchase","variant":"<shop key>","destination":[x,y]}: buy a unit. To buy infantry already riding in a vehicle, \`variant\` is the infantry squad and "carrier" is a vehicle that carries soldiers (one marked "carries N soldiers"), e.g. "variant":"<squad key>","carrier":"<vehicle key>"; both are paid for
- {"kind":"ready"}
- {"kind":"attack_move","units":[ids],"goal":[x,y]}: advance, halting to fight anything in reach (the usual way to move toward the enemy)
- {"kind":"move","units":[ids],"goal":[x,y]}: move without stopping to fight (repositioning, retreat; "route":"fastest" uses roads, "shortest" doesn't; "direction":"reverse" backs a vehicle out with its front kept toward the threat; "facing": a bearing in radians, counter-clockwise from east, to face once there)
- {"kind":"attack","units":[ids],"target":{"kind":"identified","id":N}}; or a target of {"kind":"contact","id":N} or {"kind":"ground","point":[x,y,0]}
- {"kind":"patrol","units":[ids],"goal":[x,y]}, {"kind":"stop","units":[ids]}
- {"kind":"set_engagement","units":[ids],"policy":"fire_at_will"|"return_fire_only"}
- {"kind":"set_deployment","units":[ids],"deployed":true}: artillery and supply set up in place to work
- {"kind":"occupy_building","units":[squad ids],"building":N}, {"kind":"exit_building","units":[ids]}
- {"kind":"board","units":[squad ids],"carrier":N}, {"kind":"unload","units":[carrier ids],"goal":[x,y]}
- {"kind":"pop_smoke","units":[ids]}, {"kind":"refund","units":[ids]}, {"kind":"cancel_pending","purchase":N}
- {"kind":"note","text":"…"}: a note your allies read
At most ${rules.ordersPerS} orders a second: larger batches go out over several seconds. Units keep their last order, so only give orders that change something. An empty list is a fine answer.

ANSWER with:
- plan: your standing plan, in a few lines. You get it back next time, so use it to keep a course.
- rationale: 1–3 sentences for the people watching: what you see and why these orders.
- explanation: an order-by-order briefing for the people watching: what each order (or group of orders) is for and which facts on the battlefield call for it; then what the side holds back for now and the tactical reason (credits kept for a counter-attack, an objective not worth the losses, a target out of reach). Plain sentences, a short paragraph per order or group, ${DECISION_TEXT_MAX.explanation} characters at most. With no orders: why holding is the right move on this battlefield.
- orders: the orders to send now.
- labels: map labels the people watching see over your units: for up to ${UNIT_LABELS_MAX} units whose task matters most now, what each is doing and what for, in a few words (${UNIT_LABEL_MAX} characters at most, e.g. "screening the left zone against the T-90s"). A label stays until you give that unit another.
- reply: only when an instruction is new: a sentence or two back to your human commander. Empty otherwise.

DOCTRINE (how to fight unless your human commander says otherwise):
${options.doctrine?.trim() || DOCTRINE}`;
}

export function decisionMessage(
  situation: Situation,
  memory: CommanderMemory,
  instructions: readonly Instruction[] = [],
  general = "",
): string {
  const { tick, timeS, phase, preparationRemainingS, ...state } = situation;
  const header =
    `Battle time ${timeS} s (tick ${tick}). Phase: ${phase}` +
    (preparationRemainingS !== null ? `, preparation ends in ${preparationRemainingS} s unless everyone is ready` : "") +
    ".";
  const recent = memory.recent.length
    ? memory.recent
        .map(
          (entry) =>
            `- at ${entry.timeS} s: ${entry.orders.length ? entry.orders.join("; ") : "no orders"}` +
            (entry.problems.length ? `. Problems: ${entry.problems.join("; ")}` : ""),
        )
        .join("\n")
    : "- none yet";
  const orders = instructions.length
    ? `INSTRUCTIONS FROM YOUR HUMAN COMMANDER (oldest first; NEW ones need a reply):
${instructions.map((instruction) => `- ${instruction.fresh ? "NEW: " : ""}${instruction.text.replace(/\s+/g, " ").trim()}`).join("\n")}
`
    : "";
  const standing = general.trim() ? `GENERAL INSTRUCTIONS (standing orders for every battle):\n${general.trim()}\n` : "";
  return `${header}
${standing}${orders}YOUR PLAN SO FAR: ${memory.plan?.trim() || "none yet"}
YOUR LAST ORDERS:
${recent}
SITUATION (JSON):
${JSON.stringify(state)}`;
}

/** The decision's JSON Schema, for `claude -p --json-schema`: Claude must explain its choices (#454). */
export function decisionJsonSchema(): string {
  const schema = z.toJSONSchema(CommanderDecisionSchema, { io: "input" }) as Record<string, unknown> & { required?: string[] };
  delete schema.$schema;
  schema.required = [...new Set([...(schema.required ?? []), "explanation"])];
  return JSON.stringify(schema);
}
