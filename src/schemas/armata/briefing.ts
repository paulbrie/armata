import { z } from "zod";

/**
 * The part of a battle's briefing (`GET /battles/:id/briefing`, developer docs "The briefing") the agent
 * reads: who plays, the shop, the objectives and entries, the pace of the match. Unknown keys are dropped.
 */

const Point = z.tuple([z.number(), z.number()]);

/** The API version this agent was written against: an old bot stops rather than guess (docs, "Versioning"). */
export const SUPPORTED_API = 1;

export const BriefingPlayerSchema = z.object({
  id: z.string(),
  side: z.string(),
  faction: z.string().optional(),
  controller: z.string().optional(),
});

export const UnitTypeSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  roles: z.array(z.string()).default([]),
  cost: z.number().optional(),
  planned: z.unknown().optional(),
  roster: z
    .object({
      factions: z.array(z.string()),
      category: z.string(),
      family_name: z.string().optional(),
      variant: z.string().optional(),
    })
    .optional(),
  // `{ squad: { slots } }` or `{ hull: { hp, … } }`
  body: z
    .object({
      squad: z.object({ slots: z.array(z.string()) }).optional(),
      hull: z.object({ hp: z.number() }).optional(),
    })
    .optional(),
  // how far it sees the ground (#418: the watch page draws it); the catalog also has air ranges and a sight shape
  sensors: z.object({ ground_m: z.number().optional() }).optional(),
  // its weapons, by id in `rules.weapons` (#416: how far it reaches, and whether it fires from a standstill only)
  mounts: z.array(z.object({ weapons: z.array(z.string()).default([]) })).optional(),
  capabilities: z
    .object({
      carriage: z.object({ seats: z.number() }).optional(),
      deploy: z.unknown().optional(),
      supply: z.unknown().optional(),
      smoke: z.unknown().optional(),
    })
    .optional(),
});
export type UnitType = z.output<typeof UnitTypeSchema>;

export const BriefingSchema = z.object({
  api: z.number(),
  you: z.number().int().nonnegative(),
  players: z.array(BriefingPlayerSchema).min(1),
  map: z.object({ size: Point }),
  rules: z.object({
    tick_hz: z.coerce.number().positive(),
    commands: z.object({ orders_per_s: z.number().positive(), note_max_bytes: z.number().optional() }).optional(),
    catalog: z.array(z.object({ units: z.record(z.string(), UnitTypeSchema) })),
    weapons: z
      .record(
        z.string(),
        z.object({
          range_m: z.number().nullable().optional(),
          min_range_m: z.number().nullable().optional(),
          trajectory: z.string().nullable().optional(),
          stationary: z.boolean().nullable().optional(),
        }),
      )
      .optional(),
  }),
  match_rules: z
    .object({
      credits_per_minute: z.number().optional(),
      starting_minutes: z.number().optional(),
      preparation_s: z.number().optional(),
      max_units: z.number().optional(),
      capture_s: z.number().optional(),
    })
    .default({}),
  sites: z.object({
    entries: z.array(z.object({ side: z.string(), center: Point, yaw: z.number().optional() })),
    objectives: z.array(
      z.object({ id: z.string(), center: Point, radius_m: z.number().optional(), kind: z.string().optional() }),
    ),
  }),
  lanes: z.array(z.object({ side: z.string(), lane: z.number().optional(), holder: z.string().nullable() })).default([]),
});
export type Briefing = z.output<typeof BriefingSchema>;
