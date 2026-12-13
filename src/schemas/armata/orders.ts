import { z } from "zod";

/**
 * Armata's orders, as the battle server's `POST /battles/:id/up` takes them (developer docs, "API reference →
 * Orders"). `CommanderOrderSchema` is the subset a commander (Claude, the scripted baseline, later a tiny net)
 * may give: no `gesture` (the agent adds it) and only the orders a commander plays with. Ids are JSON integers:
 * the server refuses a whole batch `invalid` on `37.0`.
 */

// fixed-length arrays rather than z.tuple: the structured-output JSON Schema (claude --json-schema) has no prefixItems
export const PointSchema = z
  .array(z.number().finite())
  .length(2)
  .transform((point) => point as [number, number]);
export type Point = z.output<typeof PointSchema>;

const IdSchema = z.number().int().nonnegative();
const UnitsSchema = z.array(IdSchema).min(1).max(40).describe("ids of your own units (the `id`s in `own`)");

export const RoutePolicySchema = z.enum(["shortest", "fastest"]);
export const EngagementSchema = z.enum(["fire_at_will", "return_fire_only"]);

export const TargetRefSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("identified"), id: IdSchema.describe("an identified enemy's id") }),
  z.object({ kind: z.literal("contact"), id: IdSchema.describe("a contact's id: fire at the area it marks") }),
  z.object({
    kind: z.literal("ground"),
    point: z
      .array(z.number().finite())
      .length(3)
      .transform((point) => point as [number, number, number])
      .describe("[x, y, z]: area fire"),
  }),
]);

export const CommanderOrderSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("confirm_purchase"),
    variant: z.string().min(1).describe("a shop unit's key"),
    carrier: z.string().min(1).nullable().optional().describe("a carrier's key, to buy a squad aboard it"),
    destination: PointSchema.describe("where the purchase heads once it arrives"),
  }),
  z.object({ kind: z.literal("ready").describe("end your preparation") }),
  z.object({
    kind: z.literal("move"),
    units: UnitsSchema,
    goal: PointSchema,
    route: RoutePolicySchema.optional().describe("fastest (roads, default) or shortest"),
    direction: z.enum(["forward", "reverse"]).optional().describe("reverse: back a vehicle out, its front kept toward the threat"),
    facing: z.number().finite().nullable().optional().describe("bearing in radians once there"),
  }),
  z.object({ kind: z.literal("attack_move"), units: UnitsSchema, goal: PointSchema }),
  z.object({ kind: z.literal("attack"), units: UnitsSchema, target: TargetRefSchema }),
  z.object({ kind: z.literal("patrol"), units: UnitsSchema, goal: PointSchema }),
  z.object({ kind: z.literal("stop"), units: UnitsSchema }),
  z.object({ kind: z.literal("set_engagement"), units: UnitsSchema, policy: EngagementSchema }),
  z.object({ kind: z.literal("set_deployment"), units: UnitsSchema, deployed: z.boolean() }),
  z.object({ kind: z.literal("occupy_building"), units: UnitsSchema, building: IdSchema }),
  z.object({ kind: z.literal("exit_building"), units: UnitsSchema }),
  z.object({ kind: z.literal("board"), units: UnitsSchema, carrier: IdSchema }),
  z.object({ kind: z.literal("unload"), units: UnitsSchema, goal: PointSchema.nullable().optional() }),
  z.object({ kind: z.literal("pop_smoke"), units: UnitsSchema }),
  z.object({ kind: z.literal("refund"), units: UnitsSchema }),
  z.object({ kind: z.literal("cancel_pending"), purchase: IdSchema }),
  z.object({ kind: z.literal("note"), text: z.string().max(400) }),
]);
export type CommanderOrder = z.output<typeof CommanderOrderSchema>;
export type CommanderOrderKind = CommanderOrder["kind"];

/**
 * The longest each text of a decision may be. The JSON Schema Claude gets says so (`maxLength`); a longer one is cut
 * to fit before the decision is read (`clampDecisionText`), never a reason to drop its orders (#460).
 */
export const DECISION_TEXT_MAX = { plan: 1200, rationale: 1200, explanation: 4000, reply: 500 } as const;

/** #945: a unit's map label for watchers (armata.game's notes take 80 characters), and how many a decision gives at most. */
export const UNIT_LABEL_MAX = 60;
export const UNIT_LABELS_MAX = 12;

/** What a commander answers each time it is asked. */
export const CommanderDecisionSchema = z.object({
  plan: z.string().max(DECISION_TEXT_MAX.plan).describe("your standing plan, handed back to you next time: keep it short"),
  rationale: z.string().max(DECISION_TEXT_MAX.rationale).describe("why these orders now, for the people watching"),
  /**
   * #454: an order-by-order briefing for the people watching: what each order is for, which facts on the battlefield
   * call for it, what the side holds back and the tactical reason. Claude's commander must give it (decisionJsonSchema
   * makes it required); the others needn't. #462: worded as a briefing about the battle, never as a request for the
   * model's own thinking ("why you chose", "the options you weighed"): Claude's safeguards refuse that as reasoning
   * extraction, and the whole decision failed.
   */
  explanation: z
    .string()
    .max(DECISION_TEXT_MAX.explanation)
    .optional()
    .describe(
      "a briefing for the people watching: for each order or group of orders, its purpose and the facts on the battlefield that call for it; then what the side holds back for now and the tactical reason",
    ),
  orders: z.array(CommanderOrderSchema).max(30),
  /**
   * #945: a label over each of some of its units for the people watching (armata.game's notes for watchers): what the
   * unit is doing and what for, in a few words. Worded as a briefing about the battle (#462), not the model's thinking.
   */
  labels: z
    .array(
      z.object({
        unit: IdSchema.describe("one of your own units' id"),
        text: z.string().max(UNIT_LABEL_MAX).describe("what it is doing now and what for, in a few words"),
      }),
    )
    .max(UNIT_LABELS_MAX)
    .optional()
    .describe("map labels the people watching see over your units: for the units whose task matters most now, what each is doing and what for"),
  reply: z
    .string()
    .max(DECISION_TEXT_MAX.reply)
    .default("")
    .describe("one or two sentences back to your human commander when they sent you something new; empty otherwise"),
});
export type CommanderDecision = z.output<typeof CommanderDecisionSchema>;

/**
 * #460: a decision as a model answered it, with each text too long for DECISION_TEXT_MAX cut to fit (ending in "…"),
 * so the schema reads it and its orders are sent. Anything else is left as it is, for the schema to judge.
 */
export function clampDecisionText(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  for (const [key, max] of Object.entries(DECISION_TEXT_MAX)) {
    const value = out[key];
    if (typeof value === "string" && value.length > max) out[key] = `${value.slice(0, max - 1).trimEnd()}…`;
  }
  // #945: labels are for watchers: ones that don't fit are cut or left out, never a reason to drop the orders
  if ("labels" in out) {
    const labels = Array.isArray(out.labels) ? out.labels : [];
    out.labels = labels
      .filter((label): label is { unit: number; text: string } => !!label && typeof label === "object" && Number.isInteger((label as { unit?: unknown }).unit) && ((label as { unit: number }).unit >= 0) && typeof (label as { text?: unknown }).text === "string")
      .slice(0, UNIT_LABELS_MAX)
      .map((label) => ({ unit: label.unit, text: label.text.length > UNIT_LABEL_MAX ? `${label.text.slice(0, UNIT_LABEL_MAX - 1).trimEnd()}…` : label.text }));
  }
  return out;
}

/** An order as sent: the commander's, with the gesture token and defaults the wire wants. */
export type WireOrder = Record<string, unknown> & { kind: CommanderOrderKind };

export const OrderBatchSchema = z.object({
  seq: z.number().int().positive(),
  items: z.array(z.object({ id: IdSchema, order: z.record(z.string(), z.unknown()), queued: z.boolean() })),
});
export type OrderBatch = z.output<typeof OrderBatchSchema>;

// --- what comes back -----------------------------------------------------------------------------

export const OrderErrorSchema = z.looseObject({ reason: z.string() });
export type OrderError = z.output<typeof OrderErrorSchema>;

export const CommandAckSchema = z.looseObject({
  seq: z.number().optional(),
  applied_tick: z.number().optional(),
  error: OrderErrorSchema.nullable(),
  refused: z.array(z.object({ unit: z.number(), reason: OrderErrorSchema })).default([]),
});
export type CommandAck = z.output<typeof CommandAckSchema>;

/** One ack per order, or the whole batch refused (`rate`, `invalid`, `sequence`, `not_seated`, `unavailable`). */
export const BatchReplySchema = z.union([
  z.object({ seq: z.number(), results: z.array(z.object({ id: z.number(), ack: CommandAckSchema })) }),
  z.object({ seq: z.number().optional(), refused: z.string() }),
]);
export type BatchReply = z.output<typeof BatchReplySchema>;
