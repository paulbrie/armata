/**
 * #470, the lite simulator's units: two armies, West (blue) and East (red), five kinds each. Since #668 their figures
 * are Armata's own (armata.game's catalog: ranges, rates of fire, penetration, damage, blasts, armour, hp, sight,
 * speed, prices; see knowledge/lite.md, "Sources"). The kinds are the same on both sides (so a roster, the commander's
 * orders and the networks' shapes are the same), the machines aren't: an M1A2 against a T-90M, a Bradley against a
 * BMP-3... Distances are metres, times seconds, on a 2 km field.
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
  /** what it goes through (Armata's penetration, on its armour's scale) */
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
  /** Armata's armour, against a weapon's penetration */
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
/** The simulator's step, in seconds (`sim.ts` exports it): a weapon fires at most once a step (#668) */
export const DT = 0.5;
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

// —— #668: Armata's own figures ——
// Every number below is Armata's (armata.game), from its catalog as a battle's briefing gives it (`armata briefing`:
// `rules.weapons`, `rules.catalog[0].units`, `rules.movement`). What Armata models and lite doesn't is folded in:
// a magazine's bursts become one shot per burst, a weapon's scatter becomes lite's accuracy (`fromArmata`).

/** Armata's off-road speed factors (`rules.movement.speed_factors`): lite's field is all country */
const OFFROAD = { foot: 0.8, tracked: 0.7 } as const;
/** km/h on a road (Armata's `road_kmh`, `cruise_kmh`) to m/s across country */
const across = (kmh: number, factor = 1) => (kmh / 3.6) * factor;

/** Half the size of what a direct shot aims at (Armata: a soldier is 0.3 m round and 1.7 m tall; a tank's face about 3.6 × 2.4 m) */
const SOLDIER_HALF: [number, number] = [0.3, 0.85];
const VEHICLE_HALF: [number, number] = [1.8, 1.2];

/** The error function (Abramowitz and Stegun 7.1.26, to 1.5e-7) */
function erf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x >= 0 ? y : -y;
}

/** The chance a round with this scatter (mrad, one standard deviation each way) hits a target of these half sizes at d metres */
export function scatterHit(scatter: number, d: number, [halfWidth, halfHeight]: [number, number]): number {
  const sigma = Math.max(1e-6, (scatter * d) / 1000) * Math.SQRT2;
  return erf(halfWidth / sigma) * erf(halfHeight / sigma);
}

/** One of Armata's weapons as its catalog has it (`rules.weapons.<id>`) */
interface ArmataWeapon {
  name: string;
  class: WeaponClass;
  /** range_m and min_range_m (against the ground; for an air-only weapon, against the air) */
  range: number;
  minRange?: number;
  /** penetration, and damage per round */
  pen: number;
  damage: number;
  /** blast_radius_m */
  splash?: number;
  /** reload_s: after a magazine, or after each round without one */
  reload: number;
  /** magazine: its rounds, shot_interval_s, a burst's rounds (none: 1) and aim_max_s between bursts */
  magazine?: { rounds: number; interval: number; burst: number; aimMax: number };
  /** rounds carried ("unlimited": UNLIMITED) */
  ammo: number;
  /** speed_mps (a howitzer's: 0, lite's own flight time) */
  speed: number;
  /** targets.ground.scatter_mrad (targets.low_air for an air-only weapon) */
  scatter: number;
  /** how many fire it together (a squad's rifles: its 8 soldiers) */
  shooters?: number;
  guidance?: Guidance;
  topAttack?: boolean;
  air?: boolean;
  ground?: boolean;
  indirect?: boolean;
}

/**
 * An Armata weapon as lite fires it (#668). Lite fires a weapon at most once a step and rolls one hit per shot, so:
 * - a shot is one burst (one round without bursts) from each shooter: its damage the rounds' together, its ammunition
 *   counted in bursts;
 * - its reload, Armata's sustained rate: the magazine's rounds, the aim between bursts and the reload, over its bursts.
 *   Lite fires on whole steps (`DT`), so a reload that isn't one is rounded up and each shot carries the rounds fired
 *   meanwhile (damage and ammunition scaled alike): the rate stays Armata's;
 * - its hit chance, fitted to the scatter: a round's chance against a vehicle's face (a soldier, for bullets) at a tenth
 *   of its range (lite's `accuracy`, at most 0.95), halving so as to match it again at full range (`halfRange`). A guided
 *   missile (scatter 0.5 mrad) and a shell (lite's own spread) barely miss.
 */
function fromArmata(a: ArmataWeapon): Weapon {
  const burst = a.magazine?.burst ?? 1;
  const shooters = a.shooters ?? 1;
  let reload = a.reload;
  if (a.magazine) {
    const bursts = a.magazine.rounds / burst;
    reload = (a.magazine.rounds * a.magazine.interval + (bursts - 1) * a.magazine.aimMax + a.reload) / bursts;
  }
  const guidance = a.guidance ?? "none";
  let accuracy = 0.95;
  let halfRange = 100_000;
  if (guidance === "none" && !a.indirect) {
    const target = a.class === "bullet" ? SOLDIER_HALF : VEHICLE_HALF;
    accuracy = Math.min(0.95, scatterHit(a.scatter, a.range / 10, target));
    const far = scatterHit(a.scatter, a.range, target);
    if (far < accuracy) halfRange = Math.round((a.range * Math.LN2) / Math.log(accuracy / far));
  }
  // fired on whole steps: the reload rounded up, a shot carrying what Armata fires meanwhile
  const period = Math.max(DT, Math.ceil(reload / DT - 1e-9) * DT);
  const per = reload > 0 ? period / reload : 1;
  return weapon({
    name: a.name,
    class: a.class,
    range: a.range,
    minRange: a.minRange ?? 0,
    pen: a.pen,
    damage: Math.round(a.damage * burst * shooters * per * 10) / 10,
    reload: period,
    ammo: a.ammo === UNLIMITED ? UNLIMITED : Math.max(1, Math.floor(a.ammo / burst / per)),
    speed: a.speed,
    guidance,
    topAttack: a.topAttack ?? false,
    air: a.air ?? false,
    ground: a.ground ?? true,
    indirect: a.indirect ?? false,
    splash: a.splash ?? 0,
    accuracy: Math.round(accuracy * 1000) / 1000,
    halfRange,
  });
}

// the same on both sides (Armata's generic weapons)
const HMG = fromArmata({ name: "HMG (12.7 mm)", class: "bullet", range: 500, pen: 20, damage: 35, reload: 3, magazine: { rounds: 50, interval: 0.1, burst: 5, aimMax: 1 }, ammo: UNLIMITED, speed: 800, scatter: 10, air: true });
const AUTOCANNON = fromArmata({ name: "Autocannon", class: "he", range: 650, pen: 25, damage: 40, splash: 3, reload: 3.5, magazine: { rounds: 30, interval: 0.3, burst: 3, aimMax: 1 }, ammo: 240, speed: 600, scatter: 4, air: true });
const HELI_AUTOCANNON = fromArmata({ name: "Chin autocannon", class: "he", range: 400, pen: 25, damage: 40, splash: 3, reload: 3.5, magazine: { rounds: 30, interval: 0.3, burst: 3, aimMax: 1 }, ammo: 240, speed: 600, scatter: 6, air: true });
const HELI_ATGM = fromArmata({ name: "Air ATGM", class: "heat", range: 650, minRange: 5, pen: 300, damage: 100, splash: 4, reload: 4, ammo: 8, speed: 50, scatter: 0.5, guidance: "saclos" });
const HOWITZER = fromArmata({ name: "Howitzer HE", class: "he", range: 1300, minRange: 150, pen: 12, damage: 200, splash: 36, reload: 5, ammo: 24, speed: 0, scatter: 4, indirect: true });
const RIFLES = fromArmata({ name: "Rifles (8 soldiers)", class: "bullet", range: 300, pen: 5, damage: 35, reload: 0, magazine: { rounds: 30, interval: 0.1, burst: 3, aimMax: 1 }, ammo: UNLIMITED, speed: 800, scatter: 8, shooters: 8, air: true });

// —— West ——
const AP_SEPV3 = fromArmata({ name: "120 mm AP (advanced)", class: "ke", range: 750, pen: 325, damage: 50, reload: 3.5, ammo: 20, speed: 400, scatter: 3.43 });
const HE_SEPV3 = fromArmata({ name: "120 mm HE (advanced)", class: "he", range: 750, pen: 20, damage: 140, splash: 8, reload: 3.5, ammo: 15, speed: 400, scatter: 3.43 });
const TOW = fromArmata({ name: "TOW 2A", class: "heat", range: 900, minRange: 5, pen: 300, damage: 100, splash: 4, reload: 4, ammo: 3, speed: 50, scatter: 0.5, guidance: "saclos" });
const ROCKET_POD = fromArmata({ name: "Rocket pod", class: "he", range: 450, pen: 15, damage: 60, splash: 7, reload: 4.5, magazine: { rounds: 8, interval: 0.12, burst: 1, aimMax: 0 }, ammo: 38, speed: 300, scatter: 12 });
const JAVELIN = fromArmata({ name: "Javelin (top attack)", class: "heat", range: 900, minRange: 100, pen: 200, damage: 105, splash: 4, reload: 4, ammo: 3, speed: 50, scatter: 0.5, guidance: "saclos", topAttack: true });
const STINGER = fromArmata({ name: "Stinger", class: "he", range: 800, minRange: 50, pen: 40, damage: 50, splash: 3, reload: 4, ammo: 8, speed: 100, scatter: 0.5, guidance: "saclos", air: true, ground: false });

// —— East ——
const AP_T90 = fromArmata({ name: "125 mm AP", class: "ke", range: 700, pen: 300, damage: 45, reload: 3.5, ammo: 20, speed: 400, scatter: 3.43 });
const HE_T90 = fromArmata({ name: "125 mm HE", class: "he", range: 700, pen: 20, damage: 140, splash: 8, reload: 3.5, ammo: 15, speed: 400, scatter: 3.43 });
const HE_100 = fromArmata({ name: "100 mm HE", class: "he", range: 650, pen: 15, damage: 110, splash: 10, reload: 3.5, ammo: 20, speed: 400, scatter: 4 });
const BASTION = fromArmata({ name: "Bastion (gun-launched)", class: "heat", range: 850, minRange: 5, pen: 320, damage: 110, splash: 4, reload: 4.5, ammo: 3, speed: 50, scatter: 0.5, guidance: "saclos" });
const RPG7 = fromArmata({ name: "RPG-7", class: "heat", range: 350, minRange: 5, pen: 90, damage: 140, splash: 4, reload: 4, ammo: 4, speed: 300, scatter: 8 });
const IGLA = fromArmata({ name: "Igla-S", class: "he", range: 800, minRange: 50, pen: 40, damage: 50, splash: 3, reload: 4, ammo: 8, speed: 100, scatter: 0.5, guidance: "saclos", air: true, ground: false });

/** Armata's hull armour (front, side, rear, roof); it has no extra against shaped charges */
const armour = (front: number, side: number, rear: number, top: number): Armour => ({ front, side, rear, top, heat: 1 });

/** a rifle squad: 8 soldiers of 67 hp (Armata hurts them one by one; here the squad's hp is theirs together) */
const infantryBody = { hp: 8 * 67, armour: SOFT, air: false, captures: true, seats: 0, rides: true, radius: 2, spacing: 8, stabilized: false, eye: 1.5, height: 1.8 };
const tankBody = { air: false, captures: true, seats: 0, rides: false, radius: 3.5, spacing: 10, stabilized: true, eye: 2.6, height: 2.4 };
const ifvBody = { air: false, captures: true, seats: 1, rides: false, radius: 3.5, spacing: 10, stabilized: true, eye: 2.8, height: 2.9 };
const heloBody = { air: true, captures: false, seats: 0, rides: false, radius: 8, spacing: 30, stabilized: true, eye: 0, height: 4 };
const gunBody = { air: false, captures: false, seats: 0, rides: false, radius: 4, spacing: 15, stabilized: false, eye: 3, height: 3.3 };

/**
 * The two armies (#668: Armata's machines, figures and prices). A unit is a vehicle, or a squad of eight. A squad
 * carries what an Armata rifle squad and its team weapons have between them (lite's squad has three weapons): the
 * rifles, then West's Javelin and Stinger, East's RPG-7 and Igla-S; its price is lite's own.
 */
export const ARMY: Record<Side, Record<UnitKind, KindStats>> = {
  blue: {
    infantry: { ...infantryBody, name: "US rifle squad (Javelin, Stinger)", cost: 150, speed: across(14, OFFROAD.foot), weapons: [RIFLES, JAVELIN, STINGER], sight: 600, signature: 0.3 },
    tank: { ...tankBody, name: "M1A2 SEP v3 Trophy", cost: 480, speed: across(60, OFFROAD.tracked), hp: 200, armour: armour(400, 100, 60, 35), weapons: [AP_SEPV3, HE_SEPV3, HMG], sight: 350, signature: 1 },
    helicopter: { ...heloBody, name: "AH-64E Apache", cost: 410, speed: across(240), hp: 150, armour: armour(25, 50, 50, 25), weapons: [HELI_ATGM, HELI_AUTOCANNON, ROCKET_POD], sight: 650, signature: 1.3 },
    transport: { ...ifvBody, name: "M2A4 Bradley", cost: 220, speed: across(65, OFFROAD.tracked), hp: 90, armour: armour(75, 40, 25, 20), weapons: [AUTOCANNON, TOW], sight: 500, signature: 0.95 },
    artillery: { ...gunBody, name: "M109A7 Paladin", cost: 350, speed: across(58, OFFROAD.tracked), hp: 150, armour: armour(90, 55, 35, 25), weapons: [HOWITZER], sight: 350, signature: 1 },
  },
  red: {
    infantry: { ...infantryBody, name: "Motor rifle squad (RPG-7, Igla-S)", cost: 110, speed: across(14, OFFROAD.foot), weapons: [RIFLES, RPG7, IGLA], sight: 600, signature: 0.3 },
    tank: { ...tankBody, name: "T-90M Proryv", cost: 350, speed: across(65, OFFROAD.tracked), hp: 160, armour: armour(350, 115, 65, 40), weapons: [AP_T90, HE_T90, HMG], sight: 350, signature: 0.9, height: 2.2 },
    helicopter: { ...heloBody, name: "Ka-52M Alligator", cost: 410, speed: across(240), hp: 150, armour: armour(25, 50, 50, 25), weapons: [HELI_ATGM, HELI_AUTOCANNON], sight: 650, signature: 1.3 },
    transport: { ...ifvBody, name: "BMP-3", cost: 200, speed: across(65, OFFROAD.tracked), hp: 90, armour: armour(75, 40, 25, 20), weapons: [HE_100, BASTION, AUTOCANNON], sight: 500, signature: 0.85, height: 2.4 },
    artillery: { ...gunBody, name: "2S19M2 Msta-S", cost: 340, speed: across(58, OFFROAD.tracked), hp: 150, armour: armour(90, 55, 35, 25), weapons: [HOWITZER], sight: 350, signature: 1.1 },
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
