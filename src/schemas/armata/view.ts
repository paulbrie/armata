import { z } from "zod";

/**
 * The part of a side's decoded view (the reference decoder's `toPlain`, developer docs "The view") that a
 * commander decides from. Everything else the view holds (projectiles, fog bits, sounds…) is dropped.
 * Numbers arrive as floats (`37` reads `37.0`), so ids are coerced to integers here, once.
 */

const Int = z.number().transform((value) => Math.round(value));
const Point2 = z.tuple([z.number(), z.number()]);
const Point3 = z.tuple([z.number(), z.number(), z.number()]);

export const OwnUnitSchema = z.object({
  id: Int,
  owner: Int.nullable(),
  kind: z.string(),
  position: Point3,
  hp: z.number(),
  memberHp: z.array(z.number()).default([]),
  state: z.string(),
  engagement: z.string().optional(),
  suppression: z.string().optional(),
  goal: Point2.nullable().optional(),
  smoke: z.number().nullable().optional(),
  withdrawing: z.boolean().optional(),
  hold: z
    .object({ host: z.object({ id: Int, kind: z.string() }), phase: z.string() })
    .nullable()
    .optional(),
  steps: z
    .array(z.object({ kind: z.string(), point: Point2.nullable().optional(), attackMove: z.boolean().optional() }))
    .default([]),
});
export type OwnUnit = z.output<typeof OwnUnitSchema>;

export const IdentifiedSchema = z.object({
  id: Int,
  kind: z.string(),
  cost: z.number().optional(),
  position: Point3,
  smoking: z.boolean().optional(),
  building: z.number().nullable().optional(),
});
export type Identified = z.output<typeof IdentifiedSchema>;

export const ContactSchema = z.object({
  id: Int,
  source: z.string().optional(),
  center: Point3,
  layer: z.string().optional(),
  radius: z.number(),
  kind: z.string().nullable().optional(),
  evidenceTick: z.number().optional(),
});
export type Contact = z.output<typeof ContactSchema>;

export const ViewPlayerSchema = z.object({
  index: Int,
  id: z.string(),
  controller: z.string().optional(),
  ready: z.boolean().optional(),
  credits: z.number(),
  incomePerMinute: z.number().optional(),
  unitCount: z.number().optional(),
  cap: z.number().optional(),
  pending: z
    .array(z.object({ id: Int, kind: z.string(), destination: Point2.optional(), carrier: z.string().nullable().optional() }))
    .default([]),
  offered: z.array(z.object({ kind: z.string(), carrier: z.string().nullable().optional() })).nullable().optional(),
});
export type ViewPlayer = z.output<typeof ViewPlayerSchema>;

export const ViewObjectiveSchema = z.object({
  id: z.string(),
  center: Point2,
  radiusM: z.number().optional(),
  owner: z.string().nullable(),
  capturing: z.string().nullable().optional(),
  captureProgress: z.number().optional(),
  contested: z.boolean().optional(),
});

export const SkirmishSchema = z.object({
  phase: z.string(),
  players: z.array(ViewPlayerSchema).default([]),
  preparationRemainingS: z.number().optional(),
  scores: z.tuple([z.number(), z.number()]).optional(),
  result: z.string().nullable().optional(),
  objectives: z.array(ViewObjectiveSchema).default([]),
});
export type Skirmish = z.output<typeof SkirmishSchema>;

export const PlainViewSchema = z.object({
  tick: Int,
  own: z.array(OwnUnitSchema).default([]),
  identified: z.array(IdentifiedSchema).default([]),
  contacts: z.array(ContactSchema).default([]),
  skirmish: SkirmishSchema.nullable().optional(),
  notes: z.array(z.object({ player: Int, tick: Int, text: z.string() })).default([]),
});
export type PlainView = z.output<typeof PlainViewSchema>;
