/**
 * #470, the lite simulator's units: two armies, West (blue) and East (red), five kinds each, from public figures
 * (manufacturers', armies' and reference sites'; penetration and armour are open-source estimates, no army publishes
 * them: see knowledge/lite.md, "Sources"). The kinds are the same on both sides (so a roster, the commander's orders
 * and the networks' shapes are the same), the machines aren't: an M1A2 against a T-90M, a Bradley against a BMP-3...
 * Distances are metres, times seconds, on a 2 km field.
 */

export const KINDS = ["infantry", "tank", "helicopter", "transport", "artillery"] as const;
export type UnitKind = (typeof KINDS)[number];
export type Side = "blue" | "red";

export const ARMY_NAME: Record<Side, string> = { blue: "West", red: "East" };
/** what a kind is, whichever army */
export const KIND_LABEL: Record<UnitKind, string> = { infantry: "Infantry squad", tank: "Tank", helicopter: "Attack helicopter", transport: "IFV", artillery: "Howitzer" };

/** ke: a dart (APFSDS, APDS) against the armour as it is; heat: a shaped charge, against it × `heat`; he: blast and splinters; bullet: small arms */
export type WeaponClass = "ke" | "heat" | "he" | "bullet";
/** none: a shell or a bullet; saclos: guided by its shooter to the end (it must live and keep the target in sight); fire and forget: on its own once launched */
export type Guidance = "none" | "saclos" | "fireAndForget";

export interface Weapon {
  name: string;
  class: WeaponClass;
  range: number;
  minRange: number;
  /** mm of steel (RHA) it goes through */
  pen: number;
  /** what it does when it goes through, or to a target with no armour (a unit has 100) */
  damage: number;
  /** seconds between shots (a burst, for guns and rifles) */
  reload: number;
  /** rounds carried (Infinity: as many as a battle takes) */
  ammo: number;
  /** m/s: the time it takes to get there (0: a howitzer's shell, its own flight time, `shellFlight`) */
  speed: number;
  guidance: Guidance;
  /** strikes the roof (Javelin, TOW-2B) */
  topAttack: boolean;
  /** what it can shoot at */
  air: boolean;
  ground: boolean;
  /** lobbed: over hills and buildings, at what its side sees, landing where it was aimed, not where the target went */
  indirect: boolean;
  /** blast radius (m): it hurts everyone on the ground there, friends too */
  splash: number;
  /** chance to hit a still target from a still gun, at point blank, and the range at which that halves (guided: barely) */
  accuracy: number;
  halfRange: number;
}

export interface Armour {
  /** mm of steel equivalent, against a dart */
  front: number;
  side: number;
  rear: number;
  top: number;
  /** against a shaped charge it counts this much more (composite, reactive armour) */
  heat: number;
}

export interface KindStats {
  /** the machine: "M1A2 SEPv3 Abrams" */
  name: string;
  /** #470: what it costs to buy (Armata's own prices, its catalogue's) */
  cost: number;
  /** m/s across country (slower up a slope) */
  speed: number;
  hp: number;
  armour: Armour;
  /** at most MAX_WEAPONS, each with its own reload and ammunition */
  weapons: Weapon[];
  /** how far it sees a tank-sized target (thermal sights); smaller ones (`signature`) nearer */
  sight: number;
  /** how easy it is to see: a tank 1, a squad a fraction, a helicopter more */
  signature: number;
  /** flies FLIGHT_HEIGHT above the ground: buildings don't stop it, only `air` weapons reach it, it can't take a zone */
  air: boolean;
  /** counts for taking and holding a zone */
  captures: boolean;
  /** squads it carries (any machine with seats carries the units that ride) */
  seats: number;
  /** boards a machine with a free seat near it (#473: infantry; never one that has seats itself) */
  rides: boolean;
  /** body radius, for buildings */
  radius: number;
  /** how much room it takes among the others of its layer (ground or air): two never stand closer than the sum */
  spacing: number;
  /** a stabilised gun: it hits nearly as well on the move */
  stabilized: boolean;
  /** its sights' height and its roof's, above the ground (hull down: its hull hidden, its turret not) */
  eye: number;
  height: number;
}

export const MAX_WEAPONS = 3;
const UNLIMITED = Number.POSITIVE_INFINITY;
const SOFT: Armour = { front: 0, side: 0, rear: 0, top: 0, heat: 1 };

const weapon = (w: Partial<Weapon> & Pick<Weapon, "name" | "class" | "range" | "pen" | "damage" | "reload">): Weapon => ({
  minRange: 0,
  ammo: UNLIMITED,
  speed: 1500,
  guidance: "none",
  topAttack: false,
  air: false,
  ground: true,
  indirect: false,
  splash: 0,
  accuracy: 0.9,
  halfRange: 2500,
  ...w,
});

// —— West ——
const M829A4 = weapon({ name: "120 mm M829A4 APFSDS", class: "ke", range: 3500, pen: 750, damage: 100, reload: 6, ammo: 40, speed: 1550, accuracy: 0.95, halfRange: 3500 });
const M2HB = weapon({ name: ".50 cal M2", class: "bullet", range: 1500, pen: 20, damage: 6, reload: 1, speed: 900, accuracy: 0.6, halfRange: 800, air: true });
const M242 = weapon({ name: "25 mm M242 Bushmaster (M919 APFSDS)", class: "ke", range: 2000, pen: 90, damage: 35, reload: 1.5, ammo: 900, speed: 1385, accuracy: 0.85, halfRange: 1600, air: true });
const TOW2B = weapon({ name: "BGM-71F TOW-2B (top attack)", class: "heat", range: 3750, minRange: 65, pen: 600, damage: 100, reload: 25, ammo: 7, speed: 190, guidance: "saclos", topAttack: true, accuracy: 0.9, halfRange: 100_000 });
const HELLFIRE = weapon({ name: "AGM-114L Hellfire (radar)", class: "heat", range: 8000, minRange: 500, pen: 1000, damage: 100, reload: 4, ammo: 16, speed: 425, guidance: "fireAndForget", accuracy: 0.9, halfRange: 100_000 });
const M230 = weapon({ name: "30 mm M230 chain gun (HEDP)", class: "heat", range: 1500, pen: 25, damage: 18, reload: 1.5, ammo: 1200, speed: 805, accuracy: 0.5, halfRange: 900, splash: 3 });
const M795 = weapon({ name: "155 mm M795 HE", class: "he", range: 22_000, minRange: 400, pen: 40, damage: 100, reload: 20, ammo: 39, speed: 0, indirect: true, splash: 40, accuracy: 1, halfRange: 100_000 });
const M4_M249 = weapon({ name: "M4 rifles, M249 SAW", class: "bullet", range: 500, pen: 6, damage: 7, reload: 1, speed: 900, accuracy: 0.6, halfRange: 300 });
const JAVELIN = weapon({ name: "FGM-148 Javelin (top attack)", class: "heat", range: 2500, minRange: 65, pen: 750, damage: 100, reload: 30, ammo: 3, speed: 140, guidance: "fireAndForget", topAttack: true, accuracy: 0.9, halfRange: 100_000 });
const STINGER = weapon({ name: "FIM-92 Stinger", class: "he", range: 4800, minRange: 200, pen: 30, damage: 90, reload: 30, ammo: 2, speed: 750, guidance: "fireAndForget", air: true, ground: false, accuracy: 0.75, halfRange: 100_000 });

// —— East ——
const BM60 = weapon({ name: "125 mm 3BM60 Svinets-2 APFSDS", class: "ke", range: 3000, pen: 650, damage: 100, reload: 7, ammo: 40, speed: 1660, accuracy: 0.9, halfRange: 3000 });
const REFLEKS = weapon({ name: "9M119M Refleks-M (gun-launched)", class: "heat", range: 5000, minRange: 100, pen: 850, damage: 100, reload: 7, ammo: 4, speed: 350, guidance: "saclos", accuracy: 0.85, halfRange: 100_000 });
const KORD = weapon({ name: "12.7 mm Kord", class: "bullet", range: 1500, pen: 20, damage: 6, reload: 1, speed: 860, accuracy: 0.55, halfRange: 800, air: true });
const A2A70 = weapon({ name: "100 mm 2A70 HE-frag", class: "he", range: 4000, pen: 20, damage: 40, reload: 4, ammo: 34, speed: 250, accuracy: 0.6, halfRange: 1500, splash: 12 });
const ARKAN = weapon({ name: "9M117M1 Arkan (gun-launched)", class: "heat", range: 5500, minRange: 100, pen: 750, damage: 100, reload: 10, ammo: 8, speed: 370, guidance: "saclos", accuracy: 0.85, halfRange: 100_000 });
const A2A72 = weapon({ name: "30 mm 2A72 (3UBR8 APDS)", class: "ke", range: 2000, pen: 55, damage: 30, reload: 1.5, ammo: 500, speed: 1120, accuracy: 0.75, halfRange: 1400, air: true });
const VIKHR = weapon({ name: "9K121 Vikhr (laser beam riding)", class: "heat", range: 8000, minRange: 500, pen: 900, damage: 100, reload: 3, ammo: 12, speed: 600, guidance: "saclos", accuracy: 0.85, halfRange: 100_000 });
const A2A42 = weapon({ name: "30 mm 2A42", class: "ke", range: 1500, pen: 50, damage: 20, reload: 1.5, ammo: 460, speed: 970, accuracy: 0.45, halfRange: 900 });
const OF45 = weapon({ name: "152 mm 3OF45 HE", class: "he", range: 24_000, minRange: 400, pen: 35, damage: 100, reload: 7, ammo: 50, speed: 0, indirect: true, splash: 35, accuracy: 1, halfRange: 100_000 });
const AK12_PKP = weapon({ name: "AK-12 rifles, PKP Pecheneg", class: "bullet", range: 500, pen: 6, damage: 7, reload: 1, speed: 880, accuracy: 0.55, halfRange: 300 });
const RPG7V2 = weapon({ name: "RPG-7V2 (PG-7VR tandem)", class: "heat", range: 300, pen: 600, damage: 100, reload: 8, ammo: 4, speed: 120, accuracy: 0.6, halfRange: 250 });
const IGLA = weapon({ name: "9K38 Igla", class: "he", range: 5200, minRange: 300, pen: 30, damage: 90, reload: 30, ammo: 2, speed: 570, guidance: "fireAndForget", air: true, ground: false, accuracy: 0.65, halfRange: 100_000 });

const infantryBody = { hp: 100, armour: SOFT, air: false, captures: true, seats: 0, rides: true, radius: 2, spacing: 8, stabilized: false, eye: 1.5, height: 1.8 };
const tankBody = { hp: 100, air: false, captures: true, seats: 0, rides: false, radius: 3.5, spacing: 10, stabilized: true, eye: 2.6, height: 2.4 };
const ifvBody = { hp: 100, air: false, captures: true, seats: 1, rides: false, radius: 3.5, spacing: 10, stabilized: true, eye: 2.8, height: 2.9 };
const heloBody = { hp: 100, air: true, captures: false, seats: 0, rides: false, radius: 8, spacing: 30, stabilized: true, eye: 0, height: 4 };
const gunBody = { hp: 100, air: false, captures: false, seats: 0, rides: false, radius: 4, spacing: 15, stabilized: false, eye: 3, height: 3.3 };

/** The two armies. A unit is a vehicle, or a squad of nine (its hp the squad's). */
export const ARMY: Record<Side, Record<UnitKind, KindStats>> = {
  blue: {
    infantry: { ...infantryBody, name: "US rifle squad (Javelin, Stinger)", cost: 150, speed: 1.5, weapons: [M4_M249, JAVELIN, STINGER], sight: 2000, signature: 0.3 },
    tank: { ...tankBody, name: "M1A2 SEPv3 Abrams", cost: 420, speed: 13, armour: { front: 900, side: 120, rear: 60, top: 40, heat: 1.4 }, weapons: [M829A4, M2HB], sight: 4000, signature: 1 },
    helicopter: { ...heloBody, name: "AH-64E Apache Guardian", cost: 410, speed: 70, armour: { front: 25, side: 20, rear: 20, top: 15, heat: 1 }, weapons: [HELLFIRE, M230], sight: 8000, signature: 1.3 },
    transport: { ...ifvBody, name: "M2A3 Bradley", cost: 210, speed: 11, armour: { front: 60, side: 35, rear: 25, top: 20, heat: 1.2 }, weapons: [M242, TOW2B], sight: 3500, signature: 0.95 },
    artillery: { ...gunBody, name: "M109A7 Paladin", cost: 350, speed: 10, armour: { front: 25, side: 20, rear: 20, top: 15, heat: 1 }, weapons: [M795], sight: 1500, signature: 1 },
  },
  red: {
    infantry: { ...infantryBody, name: "Motor rifle squad (RPG-7V2, Igla)", cost: 110, speed: 1.5, weapons: [AK12_PKP, RPG7V2, IGLA], sight: 1200, signature: 0.3 },
    tank: { ...tankBody, name: "T-90M Proryv-3", cost: 350, speed: 12, armour: { front: 800, side: 200, rear: 60, top: 40, heat: 1.6 }, weapons: [BM60, REFLEKS, KORD], sight: 3500, signature: 0.9, height: 2.2 },
    helicopter: { ...heloBody, name: "Ka-52 Alligator", cost: 410, speed: 72, armour: { front: 30, side: 25, rear: 20, top: 15, heat: 1 }, weapons: [VIKHR, A2A42], sight: 7000, signature: 1.3 },
    transport: { ...ifvBody, name: "BMP-3", cost: 200, speed: 12, armour: { front: 50, side: 30, rear: 20, top: 15, heat: 1.1 }, weapons: [A2A70, ARKAN, A2A72], sight: 3000, signature: 0.85, height: 2.4 },
    artillery: { ...gunBody, name: "2S19M2 Msta-S", cost: 340, speed: 9, armour: { front: 20, side: 15, rear: 15, top: 15, heat: 1 }, weapons: [OF45], sight: 1500, signature: 1.1 },
  },
};

/**
 * #473, what a person may change of each army's machines (the Units card, `LiteConfig.units`): who carries, who
 * rides, who takes zones, who flies, how fast, how tough, how far it sees, which of its weapons it has. Everything
 * else (armour, each weapon's figures) stays the machine's.
 */
export interface Abilities {
  seats: number;
  rides: boolean;
  captures: boolean;
  air: boolean;
  speed: number;
  hp: number;
  sight: number;
  /** each of the machine's weapons, kept (true) or taken off */
  weapons: boolean[];
}

/** Only what differs from the machines (`ARMY`): an army, a kind, an ability. */
export type AbilityOverrides = Partial<Record<Side, Partial<Record<UnitKind, Partial<Abilities>>>>>;

export const MAX_SEATS = 8;

/** A machine's abilities as they are. */
export const abilitiesOf = (stats: KindStats): Abilities => ({
  seats: stats.seats,
  rides: stats.rides,
  captures: stats.captures,
  air: stats.air,
  speed: stats.speed,
  hp: stats.hp,
  sight: stats.sight,
  weapons: stats.weapons.map(() => true),
});

/** One machine with abilities changed; one that carries never rides (a carrier inside a carrier). */
export function withAbilities(stats: KindStats, change: Partial<Abilities> = {}): KindStats {
  const { weapons: kept, ...rest } = change;
  const next = { ...stats, ...rest };
  if (next.seats > 0) next.rides = false;
  if (kept) next.weapons = stats.weapons.filter((_, w) => kept[w] ?? true);
  return next;
}

/** The armies a battle fields: `ARMY`'s machines with the person's changes (none: `ARMY` itself). */
export function armyWith(overrides: AbilityOverrides | undefined, base: Record<Side, Record<UnitKind, KindStats>> = ARMY): Record<Side, Record<UnitKind, KindStats>> {
  if (!overrides || !Object.values(overrides).some((kinds) => kinds && Object.keys(kinds).length)) return base;
  const side = (army: Side) => Object.fromEntries(KINDS.map((kind) => [kind, withAbilities(base[army][kind], overrides[army]?.[kind])])) as Record<UnitKind, KindStats>;
  return { blue: side("blue"), red: side("red") };
}

/**
 * The overrides with one kind's abilities changed: what equals the machine's own is dropped (so "changed" means
 * changed, and an empty kind or army goes); `null` puts the kind back as it was.
 */
export function changeAbilities(overrides: AbilityOverrides, army: Side, kind: UnitKind, change: Partial<Abilities> | null): AbilityOverrides {
  const own = abilitiesOf(ARMY[army][kind]);
  const merged: Partial<Abilities> = change === null ? {} : { ...overrides[army]?.[kind], ...change };
  const kept = Object.fromEntries(
    Object.entries(merged).filter(([key, value]) => {
      const base = own[key as keyof Abilities];
      return Array.isArray(value) ? value.some((on, w) => on !== (base as boolean[])[w]) : value !== base;
    }),
  ) as Partial<Abilities>;
  const kinds = { ...overrides[army], [kind]: kept };
  if (!Object.keys(kept).length) delete kinds[kind];
  const next: AbilityOverrides = { ...overrides, [army]: kinds };
  if (!Object.keys(kinds).length) delete next[army];
  return next;
}

/** How many of each kind a side fields. */
export type Roster = Record<UnitKind, number>;

export const DEFAULT_ROSTER: Roster = { infantry: 4, tank: 2, helicopter: 1, transport: 2, artillery: 1 };

/** The order a roster's units are listed in (so a side's slot i is the same unit from one game to the next). */
export function rosterKinds(roster: Roster): UnitKind[] {
  return KINDS.flatMap((kind) => Array.from({ length: Math.max(0, Math.floor(roster[kind] ?? 0)) }, () => kind));
}

/** Infantry next to a building: hit this much less, hurt this much less by blasts, seen this much less */
export const COVER = 0.5;
/** Seconds of sole presence to turn a zone (from neutral; twice that from the other side's) */
export const CAPTURE_S = 20;
/** Height helicopters fly at above the ground (nap of the earth: a hill between hides them) */
export const FLIGHT_HEIGHT = 30;
