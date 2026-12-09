import type { ArmoryUnit, ArmoryWeapon } from "@/schemas/api/armory";

/**
 * Lite Sim's units (#733): what a unit of Armata's catalogue is in Lite's engine, from the Armory's figures (`armoryOf`
 * on the battle's briefing): how fast it goes, how far it sees, how it's armoured and what its weapons do. Pure.
 */

export type Layer = "ground" | "lowAir" | "highAir";

export interface SimWeapon {
  name: string;
  rangeM: number;
  minRangeM: number;
  /** its reach at something flying (0: it can't fire at the air) */
  airRangeM: number;
  ground: boolean;
  penetration: number;
  damage: number;
  /** soldiers a hit can reach (its blast) */
  splash: number;
  /** seconds between two rounds, on average (its magazine and its reload together) */
  everyS: number;
  /** rounds carried (null: unlimited) */
  ammo: number | null;
  indirect: boolean;
  guided: boolean;
  topAttack: boolean;
  /** fires from a standstill only (artillery, a TOW, a Pantsir) */
  stationary: boolean;
  /** a squad's weapon: each soldier alive has one */
  perSoldier: boolean;
}

export interface SimKind {
  key: string;
  name: string;
  category: string | null;
  factions: string[];
  cost: number;
  layer: Layer;
  jet: boolean;
  /** a squad's soldiers (0: a vehicle) and each one's health */
  soldiers: number;
  soldierHp: number;
  /** a vehicle's health (a squad's: its soldiers' together) */
  hp: number;
  armour: { front: number; side: number; rear: number; roof: number };
  /** metres a second across country */
  speed: number;
  /** how far it sees the ground, low and high air (metres) */
  sight: Record<Layer, number>;
  /** how hard it is to see: the Armory's concealment (1: a soldier; more: easier to see) */
  signature: number;
  seats: number;
  /** needs to set up before its stationary weapons fire (artillery, a supply truck's service) */
  deploys: boolean;
  supply: boolean;
  weapons: SimWeapon[];
}

/** Across country, as a share of the road speed (Armata's speed factors, roads and fields averaged). */
const COUNTRY: Record<string, number> = { foot: 0.9, wheeled: 0.7, tracked: 0.8 };
/** A jet's speed (≈650 km/h) and the seconds between rounds of an automatic weapon without a reload (a rifle). */
const JET_MPS = 180;
const AUTO_EVERY_S = 0.6;
/** a weapon fired one round at a time without a reload time given */
const SINGLE_EVERY_S = 3;

function weaponOf(weapon: ArmoryWeapon, squad: boolean): SimWeapon | null {
  const rangeM = weapon.rangeM ?? 0;
  const airRangeM = weapon.air ? (weapon.airRangeM ?? rangeM) : 0;
  if (rangeM <= 0 && airRangeM <= 0) return null;
  const reload = weapon.reloadS ?? 0;
  const magazine = weapon.magazine ?? 1;
  // a magazine's rounds go out quickly, then it's reloaded: rounds over the whole cycle
  const everyS = magazine > 1 ? (reload + magazine * AUTO_EVERY_S) / magazine : Math.max(reload, weapon.aimS ?? 0, reload ? 0 : SINGLE_EVERY_S);
  return {
    name: weapon.name,
    rangeM,
    minRangeM: weapon.minRangeM ?? 0,
    airRangeM,
    ground: weapon.ground,
    penetration: weapon.penetration ?? 0,
    damage: weapon.damage ?? 0,
    splash: 1 + Math.min(3, Math.floor((weapon.blastM ?? 0) / 4)),
    everyS: Math.max(0.2, everyS),
    ammo: weapon.ammo ?? null,
    indirect: weapon.trajectory === "indirect",
    guided: weapon.guided,
    topAttack: weapon.topAttack,
    stationary: weapon.stationary,
    perSoldier: squad,
  };
}

export function kindOf(unit: ArmoryUnit): SimKind {
  const squad = (unit.soldiers ?? 0) > 0;
  const soldiers = unit.soldiers ?? 0;
  const jet = unit.movement === "fixed_wing" || unit.category === "air";
  const layer: Layer = jet ? "highAir" : unit.movement === "rotor" || unit.category === "hel" ? "lowAir" : "ground";
  const road = (unit.speedKmh ?? 20) / 3.6;
  const roles = unit.roles;
  return {
    key: unit.key,
    name: unit.name,
    category: unit.category,
    factions: unit.factions,
    cost: unit.cost,
    layer,
    jet,
    soldiers,
    soldierHp: squad ? (unit.hp ?? 0) / soldiers : 0,
    hp: unit.hp ?? 100,
    armour: unit.armour ?? { front: 0, side: 0, rear: 0, roof: 0 },
    speed: jet ? JET_MPS : layer === "lowAir" ? road : road * (COUNTRY[unit.movement ?? "tracked"] ?? 0.8),
    sight: {
      ground: unit.sightM.ground ?? 400,
      lowAir: unit.sightM.lowAir ?? unit.sightM.ground ?? 400,
      highAir: unit.sightM.highAir ?? 300,
    },
    signature: unit.concealment ?? 1,
    seats: unit.seats ?? 0,
    deploys: roles.includes("artillery") || unit.weapons.some((weapon) => weapon.trajectory === "indirect"),
    supply: roles.includes("logistics") || /resupply|supply/.test(unit.key),
    weapons: unit.weapons.map((weapon) => weaponOf(weapon, squad)).filter((weapon): weapon is SimWeapon => weapon !== null),
  };
}

/** The catalogue as Lite's engine reads it, by key. */
export function kindsOf(units: readonly ArmoryUnit[]): Map<string, SimKind> {
  return new Map(units.map((unit) => [unit.key, kindOf(unit)]));
}
