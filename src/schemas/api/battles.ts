import { z } from "zod";
import { IsoDateTimeSchema, UuidSchema } from "@/schemas/common/primitives";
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

/** GET /api/battles?agent=<id>&before=<startedAt> */
export const BattlesQuerySchema = z.object({
  agent: UuidSchema.optional(),
  /** the next page: battles started before this one's start */
  before: IsoDateTimeSchema.optional(),
});
export type BattlesQuery = z.output<typeof BattlesQuerySchema>;

export const BATTLES_PAGE = 50;

export const BattlesResponseSchema = z.object({
  battles: z.array(BattleSummarySchema),
  /** older battles past this page */
  more: z.boolean(),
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
