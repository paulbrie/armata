import { z } from "zod";
import type { ArmoryUnit, ArmoryWeapon } from "@/schemas/api/armory";
import { WeaponRefSchema } from "@/schemas/armata/briefing";

/**
 * The Armory (#733): Armata's catalogue as its briefing gives it (`rules.catalog[0]`: every unit of every faction,
 * its hull, mobility, sensors and mounts; `rules.weapons`: each weapon's figures; `.soldiers`: a squad's soldiers and
 * their weapons), boiled down to what a person compares. Pure: the briefing is the caller's (the server's map).
 */

const num = z.number().nullable().optional();
const Armour = z.looseObject({ front: num, side: num, rear: num, roof: num });
const Mount = z.looseObject({ name: z.string().nullable().optional(), weapons: z.array(WeaponRefSchema).default([]) });
const UnitEntry = z.looseObject({
  name: z.string(),
  description: z.string().nullable().optional(),
  faction: z.string().nullable().optional(),
  family: z.string().nullable().optional(),
  cost: num,
  planned: z.unknown().optional(),
  roles: z.array(z.string()).default([]),
  concealment: num,
  roster: z.looseObject({ factions: z.array(z.string()).default([]), category: z.string().nullable().optional(), variant: z.string().nullable().optional() }).nullable().optional(),
  body: z
    .looseObject({
      hull: z.looseObject({ hp: num, armor: Armour.nullable().optional(), weight_class: z.string().nullable().optional() }).nullable().optional(),
      squad: z.looseObject({ slots: z.array(z.string()).default([]) }).nullable().optional(),
    })
    .nullable()
    .optional(),
  // a record of anything: a value that isn't an object is skipped, not the unit (Armata's briefing is a third party's)
  mobility: z.record(z.string(), z.unknown()).nullable().optional(),
  sensors: z.looseObject({ ground_m: num, low_air_m: num, high_air_m: num }).nullable().optional(),
  capabilities: z.looseObject({ carriage: z.looseObject({ seats: num }).nullable().optional() }).nullable().optional(),
  mounts: z.array(Mount).default([]),
});
const Soldier = z.looseObject({ name: z.string().nullable().optional(), hp: num, mounts: z.array(Mount).default([]) });
const Weapon = z.looseObject({
  // what it's called: `heard_as` since armata.game's 2026-12-11 build (`name` before)
  heard_as: z.string().nullable().optional(),
  name: z.string().nullable().optional(),
  range_m: num,
  min_range_m: num,
  penetration: num,
  damage: num,
  blast_radius_m: num,
  reload_s: num,
  aim_s: num,
  magazine: z.looseObject({ rounds: num, shot_interval_s: num }).nullable().optional(),
  ammo: z.union([z.number(), z.string()]).nullable().optional(),
  trajectory: z.string().nullable().optional(),
  guidance: z.string().nullable().optional(),
  top_attack: z.unknown().optional(),
  stationary: z.boolean().nullable().optional(),
  targets: z.record(z.string(), z.unknown()).nullable().optional(),
});
const Move = z.looseObject({ road_kmh: num, cruise_kmh: num, flight: z.string().nullable().optional() });
const Target = z.looseObject({ range_m: num });
/** a record's entries that are what `schema` reads (the rest skipped) */
function entriesOf<T>(record: Record<string, unknown> | null | undefined, schema: z.ZodType<T>): [string, T][] {
  return Object.entries(record ?? {}).flatMap(([key, value]) => {
    const parsed = schema.safeParse(value);
    return parsed.success ? [[key, parsed.data] as [string, T]] : [];
  });
}
/** a figure, or null when it isn't a finite number */
const finite = (value: number) => (Number.isFinite(value) ? value : null);
const BriefingCatalogue = z.looseObject({
  rules: z.looseObject({
    catalog: z.array(z.looseObject({ units: z.record(z.string(), z.unknown()).default({}), soldiers: z.record(z.string(), z.unknown()).default({}) })),
    weapons: z.record(z.string(), z.unknown()).default({}),
  }),
});

const round = (value: number | null | undefined) => (value === null || value === undefined ? null : Math.round(value * 10) / 10);

function weaponOf(id: string, raw: unknown, mount: string | null): ArmoryWeapon | null {
  const parsed = Weapon.safeParse(raw);
  if (!parsed.success) return null;
  const w = parsed.data;
  const targets = Object.fromEntries(entriesOf(w.targets, Target));
  return {
    id,
    name: w.heard_as ?? w.name ?? id,
    mount,
    rangeM: round(w.range_m),
    minRangeM: round(w.min_range_m),
    penetration: round(w.penetration),
    damage: round(w.damage),
    blastM: round(w.blast_radius_m),
    reloadS: round(w.reload_s),
    aimS: round(w.aim_s),
    magazine: w.magazine?.rounds ?? null,
    // a count of rounds; "unlimited" (or anything not a number): null
    ammo: typeof w.ammo === "number" ? finite(w.ammo) : typeof w.ammo === "string" && w.ammo !== "unlimited" ? finite(Number(w.ammo)) : null,
    trajectory: w.trajectory ?? null,
    guided: !!w.guidance,
    topAttack: !!w.top_attack,
    stationary: !!w.stationary,
    ground: !!targets.ground,
    air: !!(targets.low_air || targets.high_air),
    airRangeM: round(Math.max(targets.low_air?.range_m ?? 0, targets.high_air?.range_m ?? 0)) || null,
  };
}

/** Every buyable unit of Armata's catalogue (a cost, not `planned`), with its weapons, cheapest first within a faction's order. */
export function armoryOf(briefing: unknown): ArmoryUnit[] {
  const parsed = BriefingCatalogue.safeParse(briefing);
  if (!parsed.success) return [];
  const weapons = parsed.data.rules.weapons;
  const units: ArmoryUnit[] = [];
  for (const document of parsed.data.rules.catalog) {
    const soldiers = document.soldiers;
    for (const [key, raw] of Object.entries(document.units)) {
      const entry = UnitEntry.safeParse(raw);
      if (!entry.success) continue;
      const u = entry.data;
      if (u.cost === null || u.cost === undefined || u.planned) continue;
      const squadSlots = u.body?.squad?.slots ?? [];
      // a squad's weapons are its soldiers' (each weapon once); a vehicle's its mounts'
      const mounts: { name: string | null; weapons: string[] }[] = squadSlots.length
        ? [...new Set(squadSlots)].flatMap((slot) => {
            const soldier = Soldier.safeParse(soldiers[slot]);
            return soldier.success ? soldier.data.mounts.map((mount) => ({ name: soldier.data.name ?? slot, weapons: mount.weapons })) : [];
          })
        : u.mounts.map((mount) => ({ name: mount.name ?? null, weapons: mount.weapons }));
      const seen = new Set<string>();
      const its: ArmoryWeapon[] = [];
      for (const mount of mounts) {
        for (const id of mount.weapons) {
          if (seen.has(id)) continue;
          seen.add(id);
          const weapon = weaponOf(id, weapons[id], mount.name);
          if (weapon) its.push(weapon);
        }
      }
      const soldierHp = squadSlots.map((slot) => Soldier.safeParse(soldiers[slot])).filter((s) => s.success).map((s) => s.data!.hp ?? 0);
      const [moveKind, move] = entriesOf(u.mobility, Move)[0] ?? [null, null];
      const armour = u.body?.hull?.armor ?? null;
      units.push({
        key,
        name: u.name,
        variant: u.roster?.variant ?? null,
        description: u.description ?? null,
        factions: u.roster?.factions ?? (u.faction ? [u.faction] : []),
        category: u.roster?.category ?? null,
        roles: u.roles,
        cost: u.cost,
        hp: squadSlots.length ? round(soldierHp.reduce((sum, hp) => sum + hp, 0)) : round(u.body?.hull?.hp),
        soldiers: squadSlots.length || null,
        armour: armour ? { front: round(armour.front) ?? 0, side: round(armour.side) ?? 0, rear: round(armour.rear) ?? 0, roof: round(armour.roof) ?? 0 } : null,
        weight: u.body?.hull?.weight_class ?? null,
        movement: moveKind === "air" ? (move?.flight ?? "air") : moveKind,
        speedKmh: round(move?.road_kmh ?? move?.cruise_kmh ?? null),
        seats: u.capabilities?.carriage?.seats ?? null,
        sightM: { ground: round(u.sensors?.ground_m), lowAir: round(u.sensors?.low_air_m), highAir: round(u.sensors?.high_air_m) },
        concealment: round(u.concealment),
        weapons: its,
      });
    }
  }
  return units.sort((a, b) => (a.category ?? "").localeCompare(b.category ?? "") || a.cost - b.cost || a.name.localeCompare(b.name));
}

/** What the Armory's table sorts by. */
export const ARMORY_SORTS = ["name", "cost", "hp", "armour", "speed", "sight", "range", "penetration", "damage", "seats"] as const;
export type ArmorySort = (typeof ARMORY_SORTS)[number];

export interface ArmoryFilter {
  /** a faction's key, or "all" */
  faction: string;
  /** a shop category (inf, rec, veh, hel, air, sup), or "all" */
  category: string;
  /** words in the name, variant, key or roles */
  query: string;
  sort: ArmorySort;
  descending: boolean;
}

/** the farthest any of its weapons reaches (m) */
export const reachOf = (unit: ArmoryUnit) => Math.max(0, ...unit.weapons.map((weapon) => weapon.rangeM ?? 0));
/** its best penetration */
export const penetrationOf = (unit: ArmoryUnit) => Math.max(0, ...unit.weapons.map((weapon) => weapon.penetration ?? 0));
/** its hardest hit */
export const damageOf = (unit: ArmoryUnit) => Math.max(0, ...unit.weapons.map((weapon) => weapon.damage ?? 0));

const sortValue: Record<Exclude<ArmorySort, "name">, (unit: ArmoryUnit) => number> = {
  cost: (unit) => unit.cost,
  hp: (unit) => unit.hp ?? 0,
  armour: (unit) => unit.armour?.front ?? 0,
  speed: (unit) => unit.speedKmh ?? 0,
  sight: (unit) => unit.sightM.ground ?? 0,
  range: reachOf,
  penetration: penetrationOf,
  damage: damageOf,
  seats: (unit) => unit.seats ?? 0,
};

/** The units the table shows, filtered and sorted (ties: cost, then name). */
export function armoryRows(units: readonly ArmoryUnit[], filter: ArmoryFilter): ArmoryUnit[] {
  const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = units.filter((unit) => {
    if (filter.faction !== "all" && !unit.factions.includes(filter.faction)) return false;
    if (filter.category !== "all" && unit.category !== filter.category) return false;
    const text = [unit.name, unit.variant ?? "", unit.key, ...unit.roles].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const sign = filter.descending ? -1 : 1;
  const by = (a: ArmoryUnit, b: ArmoryUnit) =>
    filter.sort === "name" ? a.name.localeCompare(b.name) : sortValue[filter.sort](a) - sortValue[filter.sort](b);
  return shown.sort((a, b) => sign * by(a, b) || a.cost - b.cost || a.name.localeCompare(b.name));
}

/** Every faction of the catalogue, in the order the table offers them (ours, the built-in AI's, then the rest). */
export function factionsOf(units: readonly ArmoryUnit[]): string[] {
  const all = [...new Set(units.flatMap((unit) => unit.factions))];
  // #967: the built-in AI's East is Russia since armata.game's api 3 build (Eastern before it)
  const first = ["us", "russia", "eastern"];
  return [...first.filter((faction) => all.includes(faction)), ...all.filter((faction) => !first.includes(faction)).sort()];
}
