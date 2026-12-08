/**
 * #469, the lite simulator's units: five kinds, each a handful of numbers. Not Armata's units, a toy close enough to
 * try ideas on in seconds (who rides a transport, who keeps away from artillery, who takes a zone).
 * Distances are metres, times seconds, on a 200 m field.
 */

export const KINDS = ["infantry", "tank", "helicopter", "transport", "artillery"] as const;
export type UnitKind = (typeof KINDS)[number];
export type Side = "blue" | "red";

export interface KindStats {
  label: string;
  /** metres per second, at full stick */
  speed: number;
  hp: number;
  /** how far it hits (and no nearer than `minRange`) */
  range: number;
  minRange: number;
  damage: number;
  /** seconds between shots */
  reload: number;
  /** a shell's blast radius (artillery): it hurts everyone on the ground there, friends too */
  splash: number;
  /** flies: buildings don't stop it or hide it, only `antiAir` units hit it, it can't take a zone */
  air: boolean;
  /** infantry's rifles barely scratch it */
  armored: boolean;
  /** can shoot at helicopters */
  antiAir: boolean;
  /** counts for taking and holding a zone */
  captures: boolean;
  /** infantry it carries */
  seats: number;
  /** body radius, for buildings */
  radius: number;
  /** how far it sees (fog of war); buildings hide what's behind them from the ground */
  sight: number;
  /** how much room it takes among the others of its layer (ground or air): two never stand closer than the sum */
  spacing: number;
}

export const STATS: Record<UnitKind, KindStats> = {
  infantry: { label: "Infantry", speed: 1.6, hp: 30, range: 30, minRange: 0, damage: 4, reload: 1, splash: 0, air: false, armored: false, antiAir: true, captures: true, seats: 0, radius: 0.6, sight: 45, spacing: 2 },
  tank: { label: "Tank", speed: 6, hp: 120, range: 50, minRange: 0, damage: 30, reload: 3, splash: 0, air: false, armored: true, antiAir: false, captures: true, seats: 0, radius: 2.2, sight: 50, spacing: 5 },
  helicopter: { label: "Helicopter", speed: 14, hp: 60, range: 45, minRange: 0, damage: 18, reload: 2, splash: 0, air: true, armored: false, antiAir: false, captures: false, seats: 0, radius: 2, sight: 80, spacing: 4.5 },
  transport: { label: "Transport", speed: 10, hp: 60, range: 25, minRange: 0, damage: 3, reload: 1, splash: 0, air: false, armored: true, antiAir: true, captures: true, seats: 4, radius: 2, sight: 40, spacing: 5.5 },
  artillery: { label: "Artillery", speed: 3, hp: 40, range: 160, minRange: 25, damage: 28, reload: 6, splash: 9, air: false, armored: false, antiAir: false, captures: false, seats: 0, radius: 1.8, sight: 35, spacing: 4 },
};

/** How many of each kind a side fields. */
export type Roster = Record<UnitKind, number>;

export const DEFAULT_ROSTER: Roster = { infantry: 4, tank: 2, helicopter: 1, transport: 1, artillery: 1 };

/** The order a roster's units are listed in (so a side's slot i is the same unit from one game to the next). */
export function rosterKinds(roster: Roster): UnitKind[] {
  return KINDS.flatMap((kind) => Array.from({ length: Math.max(0, Math.floor(roster[kind] ?? 0)) }, () => kind));
}

/** Infantry's rifles against armour */
export const RIFLE_VS_ARMOR = 0.35;
/** Infantry next to a building takes this much of what hits it */
export const COVER = 0.5;
/** Seconds of sole presence to turn a zone (from neutral; twice that from the other side's) */
export const CAPTURE_S = 8;
/** Infantry next to a building is seen only this close (fog of war) */
export const SEEN_IN_COVER = 20;
/** Height helicopters fly at, for the view */
export const FLIGHT_HEIGHT = 14;
