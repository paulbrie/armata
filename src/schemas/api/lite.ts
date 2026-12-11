import { z } from "zod";
import { CurrentLiteSaveSchema, LiteSaveSchema } from "@/schemas/entities/lite";
import { UuidSchema } from "@/schemas/common/primitives";

/** /lite's networks saved on the server: what a list shows of each (not the networks themselves). */
export const LiteNetworkSummarySchema = z.object({
  id: UuidSchema,
  name: z.string(),
  generation: z.number().int().min(0),
  hidden: z.number().int(),
  /** units per side (West's roster) */
  units: z.number().int().min(0),
  /** its last generation's test: wins of maps (null: never trained) */
  wins: z.number().int().min(0).nullable(),
  maps: z.number().int().min(0).nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  /** #667: the home page's battle plays it */
  home: z.boolean(),
  /** #733: its save's version (3 and before: lite's own simulator's, which nothing plays now) */
  version: z.number().int(),
  /** anyone can see and download it on /networks */
  exposed: z.boolean().default(false),
  /** #914: /networks says its owner trained it (no: shown without their name, from before #910) */
  named: z.boolean().optional(),
});
export type LiteNetworkSummary = z.output<typeof LiteNetworkSummarySchema>;

export const LiteNetworkNameSchema = z.string().trim().min(1, "A name").max(80, "At most 80 characters");

export const LiteNetworksResponseSchema = z.object({ networks: z.array(LiteNetworkSummarySchema) });
export const SaveLiteNetworkRequestSchema = z.object({ name: LiteNetworkNameSchema, save: LiteSaveSchema });
export const LiteNetworkSummaryResponseSchema = z.object({ network: LiteNetworkSummarySchema });
export const LiteNetworkResponseSchema = z.object({ network: LiteNetworkSummarySchema, save: CurrentLiteSaveSchema });
export type LiteNetworkResponse = z.output<typeof LiteNetworkResponseSchema>;

/** Its owner shows one of their saves on /networks (anyone can download it), or takes it off. */
export const SetExposedLiteNetworkRequestSchema = z.object({ exposed: z.boolean() });

const TallySchema = z.object({ wins: z.number().int().min(0), maps: z.number().int().min(0) });

/**
 * A battlegroup on /networks, as anyone sees it: a commander's network and one per kind of unit, trained together, with
 * its last evaluation (wins of maps, and against each of East's opponents), and who trained it (#910: their name, as
 * Google gave it; never their email nor their account).
 */
export const ExposedLiteNetworkSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  generation: z.number().int().min(0),
  hidden: z.number().int(),
  /** networks in it (a commander's and one per kind) */
  networks: z.number().int().min(0),
  /** their weights, all together */
  weights: z.number().int().min(0),
  /** its last evaluation: wins of maps (null: never judged), the generation judged, and against each opponent */
  wins: z.number().int().min(0).nullable(),
  maps: z.number().int().min(0).nullable(),
  judged: z.number().int().min(0).nullable(),
  against: z.record(z.string(), TallySchema).nullable(),
  exposedAt: z.iso.datetime({ offset: true }),
  /** #910: who trained it (their name; null: none known) */
  trainedBy: z.string().nullable().default(null),
});
export type ExposedLiteNetwork = z.output<typeof ExposedLiteNetworkSchema>;
export const ExposedLiteNetworksResponseSchema = z.object({ networks: z.array(ExposedLiteNetworkSchema) });
export type ExposedLiteNetworksResponse = z.output<typeof ExposedLiteNetworksResponseSchema>;

/** #667: an admin shows one of their saves on the home page, or stops showing it (#669: several may be shown). */
export const SetHomeLiteNetworkRequestSchema = z.object({ home: z.boolean() });

/** #669: a save shown on the home page, as anyone sees it: its name and numbers (never its owner). */
export const HomeLiteNetworkSchema = LiteNetworkSummarySchema.pick({ id: true, name: true, generation: true, hidden: true, wins: true, maps: true });
export type HomeLiteNetwork = z.output<typeof HomeLiteNetworkSchema>;

/** #669: the saves the home page's battle picks its two sides from (no networks; none: plain rules). */
export const HomeLiteNetworksResponseSchema = z.object({ networks: z.array(HomeLiteNetworkSchema) });
export type HomeLiteNetworksResponse = z.output<typeof HomeLiteNetworksResponseSchema>;

/** #669: one of them with its networks, read when it plays (#733: a save of lite's own simulator, which the home page's battle plays). */
// #733: a save of Armata's battles (the home page plays it on Lite Sim), its history left out
export const HomeLiteSaveResponseSchema = z.object({ network: HomeLiteNetworkSchema, save: LiteSaveSchema });
export type HomeLiteSaveResponse = z.output<typeof HomeLiteSaveResponseSchema>;

/** The most battles a training tab reports at once (a minute's on a big computer, Lite Sim's battles in well under a second each). */
export const TRAINING_BATTLES_REPORT_MAX = 100_000;
/** A training tab's latest battles (its generations' training and evaluation ones), for the home page's count. */
export const AddTrainingBattlesRequestSchema = z.object({ battles: z.number().int().min(1).max(TRAINING_BATTLES_REPORT_MAX) });
/** Every training battle played (the home page's count). */
export const TrainingBattlesResponseSchema = z.object({ total: z.number().int().min(0) });
export type TrainingBattlesResponse = z.output<typeof TrainingBattlesResponseSchema>;
