import { z } from "zod";

/** #733, the Armory: Armata's catalogue as a person compares it (`lib/armata/armory.ts` makes it from a briefing). */

const n = z.number().nullable();

export const ArmoryWeaponSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** the mount (or a squad's soldier) carrying it */
  mount: z.string().nullable(),
  rangeM: n,
  minRangeM: n,
  penetration: n,
  damage: n,
  blastM: n,
  reloadS: n,
  aimS: n,
  /** rounds in a magazine (null: fired one at a time) */
  magazine: n,
  /** rounds carried (null: unlimited) */
  ammo: n,
  trajectory: z.string().nullable(),
  guided: z.boolean(),
  topAttack: z.boolean(),
  /** fires from a standstill only */
  stationary: z.boolean(),
  ground: z.boolean(),
  air: z.boolean(),
  airRangeM: n,
});
export type ArmoryWeapon = z.output<typeof ArmoryWeaponSchema>;

export const ArmoryUnitSchema = z.object({
  key: z.string(),
  name: z.string(),
  variant: z.string().nullable(),
  description: z.string().nullable(),
  factions: z.array(z.string()),
  /** the shop's: inf, rec, veh, hel, air, sup */
  category: z.string().nullable(),
  roles: z.array(z.string()),
  cost: z.number(),
  /** a vehicle's hull, a squad's soldiers together */
  hp: n,
  soldiers: n,
  armour: z.object({ front: z.number(), side: z.number(), rear: z.number(), roof: z.number() }).nullable(),
  weight: z.string().nullable(),
  /** foot, wheeled, tracked, rotor, fixed_wing */
  movement: z.string().nullable(),
  /** on roads (aircraft: cruise) */
  speedKmh: n,
  seats: n,
  sightM: z.object({ ground: n, lowAir: n, highAir: n }),
  concealment: n,
  weapons: z.array(ArmoryWeaponSchema),
});
export type ArmoryUnit = z.output<typeof ArmoryUnitSchema>;

export const ArmoryResponseSchema = z.object({ units: z.array(ArmoryUnitSchema) });
export type ArmoryResponse = z.output<typeof ArmoryResponseSchema>;
