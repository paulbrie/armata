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

export const CreateDuelInputSchema = z
  .object({
    blueAgentId: z.uuid({ error: "Pick Blue's AI" }),
    redAgentId: z.uuid({ error: "Pick Red's AI" }),
  })
  .refine((input) => input.blueAgentId !== input.redAgentId, { path: ["redAgentId"], error: "Pick two different AIs" });
export type CreateDuelInput = z.input<typeof CreateDuelInputSchema>;
