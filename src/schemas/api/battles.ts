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
const CURSOR_SHAPE =
  /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?[+-](\d{2})(?::(\d{2}))?\|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * #461: the start must be a real instant in Postgres' `timestamptz::text` shape ("2026-12-07 20:18:21.415165+00"),
 * not only its characters: one Postgres can't read ("2026-02-31", "99:99:99") would fail the query with a 500.
 */
function isCursor(value: string): boolean {
  const match = CURSOR_SHAPE.exec(value);
  if (!match) return false;
  // an offset without minutes ("+00") has none: 0, not Number(undefined)
  const [year, month, day, hour, minute, second, offsetHours, offsetMinutes] = match.slice(1).map((part) => Number(part ?? 0));
  const date = new Date(Date.UTC(year!, month! - 1, day!, hour!, minute!, second!));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month! - 1 &&
    date.getUTCDate() === day &&
    hour! < 24 &&
    minute! < 60 &&
    second! < 60 &&
    offsetHours! <= 15 &&
    offsetMinutes! < 60
  );
}

export const BattlesCursorSchema = z.string().refine(isCursor, { error: "Not a page of battles" });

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
  /** #465: the agent's general instructions it had ("" = none): not in the lists, which would repeat them */
  generalInstructions: z.string().default(""),
});
export type DecisionDetailResponse = z.output<typeof DecisionDetailResponseSchema>;
