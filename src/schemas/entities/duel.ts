import { z } from "zod";
import { IsoDateTimeSchema, UuidSchema } from "@/schemas/common/primitives";
import { DUEL_STATUSES } from "@/schemas/common/armata";
import { MAP_SIZES, MapSizeSchema, type MapSize } from "@/schemas/entities/tnn";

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
  /** #965: the map size its host asked for (null: none, Armata's default: small) */
  mapSize: MapSizeSchema.nullable(),
  detail: z.string().nullable(),
  winner: DuelWinnerSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  startedAt: IsoDateTimeSchema.nullable(),
  finishedAt: IsoDateTimeSchema.nullable(),
});
export type PublicDuel = z.output<typeof PublicDuelSchema>;

/** #945: the duel series a person may have going at once. */
export const ACTIVE_SERIES_MAX = 2;

/**
 * #965: a series' maps: one of Armata's sizes for every duel, or "rotate": small, medium, large, small… (the duel's
 * number in the series picks it, failed ones counted). "small" is Armata's default: every series before #965.
 */
export const SERIES_MAPS = [...MAP_SIZES, "rotate"] as const;
export const SeriesMapsSchema = z.enum(SERIES_MAPS, { error: "Pick small, medium, large or rotate" });
export type SeriesMaps = z.output<typeof SeriesMapsSchema>;

/** #965: the map size of a series' duel number `played` (0 for its first). */
export const seriesMapSize = (maps: SeriesMaps, played: number): MapSize => (maps === "rotate" ? MAP_SIZES[played % MAP_SIZES.length] : maps);

export const CreateDuelInputSchema = z
  .object({
    blueAgentId: z.uuid({ error: "Pick Blue's AI" }),
    redAgentId: z.uuid({ error: "Pick Red's AI" }),
    /**
     * #945: keep them fighting: a series of arenas (public rooms the host watches, anyone can watch on armata.game) at
     * this clock speed, sides swapped each duel (#965: or Blue always Blue, `swap: false`), on `maps`, until it is stopped
     */
    series: z
      .object({ speed: z.number().int().min(1).max(8), swap: z.boolean().default(true), maps: SeriesMapsSchema.default("small") })
      .optional(),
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
  /** #965: the duel's map size (null: none asked, Armata's default) */
  mapSize: MapSizeSchema.nullable(),
  finishedAt: IsoDateTimeSchema.nullable(),
});

/** #945, a duel series: its two agents, its score so far, the duel under way, the latest results (newest first). */
export const PublicSeriesSchema = z.object({
  id: UuidSchema,
  active: z.boolean(),
  speed: z.number().int(),
  /** #965: sides swapped each duel (else the first agent is always Blue), and its maps */
  swap: z.boolean(),
  maps: SeriesMapsSchema,
  first: SeriesSideSchema,
  second: SeriesSideSchema,
  wins: z.object({ first: z.number().int(), second: z.number().int() }),
  draws: z.number().int(),
  /** duels that ended without a result (a room that didn't start, a battle cut) */
  failed: z.number().int(),
  current: z.object({ status: DuelStatusSchema, room: z.string().nullable(), firstBlue: z.boolean(), mapSize: MapSizeSchema.nullable() }).nullable(),
  recent: z.array(SeriesResultSchema),
  createdAt: IsoDateTimeSchema,
});
export type PublicSeries = z.output<typeof PublicSeriesSchema>;
