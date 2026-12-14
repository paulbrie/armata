import { z } from "zod";
import { IsoDateTimeSchema, UuidSchema } from "@/schemas/common/primitives";
import { DUEL_STATUSES } from "@/schemas/common/armata";

export { DUEL_STATUSES } from "@/schemas/common/armata";

/** An agent duel: two of a person's agents fighting each other in a private room the agent worker hosts. */

export const DuelStatusSchema = z.enum(DUEL_STATUSES);
export type DuelStatus = z.output<typeof DuelStatusSchema>;

/** The duels a person may have waiting or under way at once. */
export const ACTIVE_DUELS_MAX = 5;

/** One side of a duel: the agent, and its own record of the battle once it has one (/battles/:id). */
export const DuelSideSchema = z.object({
  agentId: UuidSchema,
  name: z.string(),
  battleId: UuidSchema.nullable(),
});
export type DuelSide = z.output<typeof DuelSideSchema>;

/** Who won, as the agents recorded the battle's end (null: not over, or no result recorded). */
export const DuelWinnerSchema = z.enum(["blue", "red", "draw"]);
export type DuelWinner = z.output<typeof DuelWinnerSchema>;

export const PublicDuelSchema = z.object({
  id: UuidSchema,
  status: DuelStatusSchema,
  blue: DuelSideSchema,
  red: DuelSideSchema,
  room: z.string().nullable(),
  battle: z.string().nullable(),
  detail: z.string().nullable(),
  winner: DuelWinnerSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  startedAt: IsoDateTimeSchema.nullable(),
  finishedAt: IsoDateTimeSchema.nullable(),
});
export type PublicDuel = z.output<typeof PublicDuelSchema>;

/** #945: the duel series a person may have going at once. */
export const ACTIVE_SERIES_MAX = 2;

export const CreateDuelInputSchema = z
  .object({
    blueAgentId: z.uuid({ error: "Pick Blue's AI" }),
    redAgentId: z.uuid({ error: "Pick Red's AI" }),
    /**
     * #945: keep them fighting: a series of arenas (public rooms the host watches, anyone can watch on armata.game) at
     * this clock speed, sides swapped each duel, until it is stopped
     */
    series: z.object({ speed: z.number().int().min(1).max(8) }).optional(),
  })
  .refine((input) => input.blueAgentId !== input.redAgentId, { path: ["redAgentId"], error: "Pick two different AIs" });
export type CreateDuelInput = z.input<typeof CreateDuelInputSchema>;

/** #945, a series' agent, as the page shows it. */
export const SeriesSideSchema = z.object({ agentId: UuidSchema, name: z.string() });

/** #945, a duel of a series as its score counts it: who won it (first, second, a draw; null: no result). */
export const SeriesResultSchema = z.object({
  winner: z.enum(["first", "second", "draw"]).nullable(),
  /** whether the series' first agent played Blue */
  firstBlue: z.boolean(),
  finishedAt: IsoDateTimeSchema.nullable(),
});

/** #945, a duel series: its two agents, its score so far, the duel under way, the latest results (newest first). */
export const PublicSeriesSchema = z.object({
  id: UuidSchema,
  active: z.boolean(),
  speed: z.number().int(),
  first: SeriesSideSchema,
  second: SeriesSideSchema,
  wins: z.object({ first: z.number().int(), second: z.number().int() }),
  draws: z.number().int(),
  /** duels that ended without a result (a room that didn't start, a battle cut) */
  failed: z.number().int(),
  current: z.object({ status: DuelStatusSchema, room: z.string().nullable(), firstBlue: z.boolean() }).nullable(),
  recent: z.array(SeriesResultSchema),
  createdAt: IsoDateTimeSchema,
});
export type PublicSeries = z.output<typeof PublicSeriesSchema>;
