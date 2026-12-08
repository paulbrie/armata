import { z } from "zod";
import { HIDDEN_SIZES } from "@/lib/lite/brain";
import type { RewardWeights } from "@/lib/lite/sim";
import type { GenerationStats, LiteConfig, SavedSlot } from "@/lib/lite/trainer";
import { KINDS, type Roster } from "@/lib/lite/units";

/**
 * #469, the lite simulator's saved state: in the browser's storage, and the file "Export" downloads and "Import"
 * reads back. Never sent to the server.
 */

export const LITE_SAVE_VERSION = 1;
/** generations kept in the chart */
export const LITE_HISTORY = 1000;
/** units per side at most (each one a network) */
export const LITE_MAX_UNITS = 24;

const KindSchema = z.enum(KINDS);
const count = z.number().int().min(0).max(LITE_MAX_UNITS);

export const RosterSchema = z
  .object({ infantry: count, tank: count, helicopter: count, transport: count, artillery: count })
  .refine((roster) => Object.values(roster).reduce((sum, value) => sum + value, 0) >= 1, "At least one unit")
  .refine((roster) => Object.values(roster).reduce((sum, value) => sum + value, 0) <= LITE_MAX_UNITS, `At most ${LITE_MAX_UNITS} units`) satisfies z.ZodType<Roster>;

export const LiteConfigSchema = z.object({
  population: z.number().int().min(2).max(200).multipleOf(2),
  sigma: z.number().positive().max(2),
  learningRate: z.number().positive().max(1),
  hidden: z
    .number()
    .int()
    .refine((size) => (HIDDEN_SIZES as readonly number[]).includes(size), `One of ${HIDDEN_SIZES.join(", ")}`),
  duration: z.number().int().min(10).max(600),
  blue: RosterSchema,
  opponent: z.enum(["scripted", "none"]),
  sameMap: z.boolean(),
  mapSeed: z.number().int().min(0).max(1_000_000_000),
  // fog of war (#469): saves from before it had none, they get it on
  fog: z.boolean().default(true),
}) satisfies z.ZodType<LiteConfig>;

const weight = z.number().min(-1000).max(1000);
export const RewardWeightsSchema = z.object({
  approach: weight,
  hold: weight,
  capture: weight,
  damage: weight,
  death: weight,
  carry: weight,
  // #469: saves from before these had none
  seeOne: weight.default(1),
  seeMany: weight.default(-1),
  steady: weight.default(2),
}) satisfies z.ZodType<RewardWeights>;

export const SavedSlotSchema = z.object({ kind: KindSchema, params: z.array(z.number()).max(100_000) }) satisfies z.ZodType<SavedSlot>;

const stat = z.number();
export const GenerationStatsSchema = z.object({
  generation: z.number().int().min(0),
  meanReward: stat,
  evalReward: stat,
  scoreBlue: stat,
  scoreRed: stat,
  zonesBlue: stat,
  zonesRed: stat,
  aliveBlue: stat,
  aliveRed: stat,
  wins: z.number().int().min(0),
  maps: z.number().int().min(0),
  slots: z.array(z.object({ kind: KindSchema, reward: stat })),
  ms: stat,
}) satisfies z.ZodType<GenerationStats>;

export const LiteSaveSchema = z.object({
  version: z.literal(LITE_SAVE_VERSION),
  config: LiteConfigSchema,
  rewards: RewardWeightsSchema,
  generation: z.number().int().min(0),
  slots: z.array(SavedSlotSchema).max(LITE_MAX_UNITS),
  history: z.array(GenerationStatsSchema).max(LITE_HISTORY),
});
export type LiteSave = z.output<typeof LiteSaveSchema>;
