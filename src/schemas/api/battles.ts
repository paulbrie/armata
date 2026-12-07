import { z } from "zod";
import { UuidSchema } from "@/schemas/common/primitives";
import { CommanderSchema, DecisionEntrySchema, PublicBattleSchema } from "@/schemas/entities/agent";

/**
 * #457, the battles' review: every battle the viewer's agents played (an admin: everyone's), and each one's decisions
 * to inspect. The feed beside the game (/play) shows only an agent's latest battle; this keeps them all.
 */

/** A battle in the list: who played it, and how its decisions went (counted over all of them). */
export const BattleSummarySchema = PublicBattleSchema.extend({
  agentName: z.string(),
  commander: CommanderSchema,
  decisions: z.number().int().nonnegative(),
  /** decisions whose commander failed */
  failed: z.number().int().nonnegative(),
  /** orders sent to the game (not "unsent"), and the ones it admitted */
  ordersSent: z.number().int().nonnegative(),
  ordersAdmitted: z.number().int().nonnegative(),
});
export type BattleSummary = z.output<typeof BattleSummarySchema>;

/**
 * Where a page of battles ends (#459): the last one's start as Postgres keeps it (microseconds: a JS date's
 * milliseconds would skip battles that started in the same one) and its id, which orders battles that started at
 * the same instant. Opaque to the client: it hands back the `next` it was given.
 */
export const BattlesCursorSchema = z
  .string()
  .regex(/^[0-9 :.+-]{19,40}\|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, { error: "Not a page of battles" });

/** GET /api/battles?agent=<id>&cursor=<the last page's next> */
export const BattlesQuerySchema = z.object({
  agent: UuidSchema.optional(),
  /** the page after the one that gave this `next` */
  cursor: BattlesCursorSchema.optional(),
});
export type BattlesQuery = z.output<typeof BattlesQuerySchema>;

export const BATTLES_PAGE = 50;

export const BattlesResponseSchema = z.object({
  battles: z.array(BattleSummarySchema),
  /** older battles past this page */
  more: z.boolean(),
  /** the cursor of the page after this one (null: this is the last) */
  next: BattlesCursorSchema.nullable(),
});
export type BattlesResponse = z.output<typeof BattlesResponseSchema>;

/** GET /api/battles/:id: the battle and every decision, oldest first (without what each saw: the next call has it) */
export const BattleReviewResponseSchema = z.object({
  battle: BattleSummarySchema,
  decisions: z.array(DecisionEntrySchema),
});
export type BattleReviewResponse = z.output<typeof BattleReviewResponseSchema>;

/**
 * GET /api/battles/:id/decisions/:decision: what the commander decided from (the situation, as the runner built it
 * from the game's view) and the orders exactly as sent to the game.
 */
export const DecisionDetailResponseSchema = z.object({
  situation: z.unknown(),
  orders: z.array(z.unknown()),
});
export type DecisionDetailResponse = z.output<typeof DecisionDetailResponseSchema>;
