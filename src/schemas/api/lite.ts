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
});
export type LiteNetworkSummary = z.output<typeof LiteNetworkSummarySchema>;

export const LiteNetworkNameSchema = z.string().trim().min(1, "A name").max(80, "At most 80 characters");

export const LiteNetworksResponseSchema = z.object({ networks: z.array(LiteNetworkSummarySchema) });
export const SaveLiteNetworkRequestSchema = z.object({ name: LiteNetworkNameSchema, save: LiteSaveSchema });
export const LiteNetworkSummaryResponseSchema = z.object({ network: LiteNetworkSummarySchema });
export const LiteNetworkResponseSchema = z.object({ network: LiteNetworkSummarySchema, save: CurrentLiteSaveSchema });
export type LiteNetworkResponse = z.output<typeof LiteNetworkResponseSchema>;

/** #667: an admin shows one of their saves on the home page, or stops showing it. */
export const SetHomeLiteNetworkRequestSchema = z.object({ home: z.boolean() });

/** #667: what the home page's battle plays: a save's name and numbers (never its owner) and its networks; none: plain rules. */
export const HomeLiteNetworkResponseSchema = z.object({
  network: LiteNetworkSummarySchema.pick({ name: true, generation: true, hidden: true, wins: true, maps: true }).nullable(),
  save: CurrentLiteSaveSchema.nullable(),
});
export type HomeLiteNetworkResponse = z.output<typeof HomeLiteNetworkResponseSchema>;
