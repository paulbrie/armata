import { z } from "zod";
import { CommandAckSchema } from "@/schemas/armata/orders";

/**
 * What `armata`, the battle simulation as a command line (developer docs, "Running the simulation"), prints:
 * one line of JSON per command. Unknown keys are kept loose; the observation is the decoder's plain view
 * (parsed by the caller with `PlainViewSchema`).
 */

export const SimPlayerSchema = z.object({
  id: z.string(),
  side: z.string(),
  faction: z.string().optional(),
  controller: z.string().optional(),
  human_capable: z.boolean().optional(),
});
export type SimPlayer = z.output<typeof SimPlayerSchema>;

export const SimNewResultSchema = z.object({
  tick: z.number(),
  digest: z.string(),
  players: z.array(SimPlayerSchema),
});
export type SimNewResult = z.output<typeof SimNewResultSchema>;

export const SimTickResultSchema = z.object({
  tick: z.number(),
  digest: z.string(),
  finished: z.boolean(),
  acks: z.array(z.object({ player: z.string(), ack: CommandAckSchema })).default([]),
  observation: z.unknown().optional(),
});
export type SimTickResult = z.output<typeof SimTickResultSchema>;

/** A room's settings patch, as `new --settings` takes it (the docs' "Settings"): every key optional. */
export const SimSettingsSchema = z.object({
  map: z
    .object({
      type: z.string().optional(),
      size: z.string().optional(),
      region: z.string().nullable().optional(),
      /** a whole number 0 … 2^64 − 1, as a string of digits */
      seed: z.string().regex(/^\d{1,20}$/).optional(),
    })
    .optional(),
  factions: z.object({ blue: z.string().optional(), red: z.string().optional() }).optional(),
  lighting: z.string().optional(),
  difficulty: z.string().optional(),
});
export type SimSettings = z.output<typeof SimSettingsSchema>;
