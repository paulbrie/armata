import { closestPoint, FIELD, gaussian, heightAt, insideBuilding, makeMap, seededRandom, sightBlocked, slope, type LiteMap } from "./map";
import { navFor, wayTo, type Nav, type Way } from "./nav";
import { ECONOMY, incomePerMinute, killReward, MAX_REINFORCEMENTS, STARTING_CREDITS, type Credits } from "./economy";
import { ARMY, CAPTURE_S, COVER, DT, FLIGHT_HEIGHT, KINDS, MAX_WEAPONS, rosterKinds, type KindStats, type Roster, type Side, type UnitKind, type Weapon } from "./units";
import type { KindRewards } from "./armata/kind-rewards";

/**
 * #470, the lite battle: West (blue) against East (red) on a 2 km field with hills, in fixed steps of `DT` seconds.
 * Each step every unit moves where its controller says (slower uphill), infantry boards or leaves its IFV, each side
 * sees what its units see (the ground and the buildings hide, a hull behind a crest is "hull down"), every weapon that's
 * ready fires at what it can best hurt, missiles and shells fly their time and land (a guided one only if its shooter
 * still guides it, a shell where it was aimed), zones turn, and each unit's reward grows (`RewardWeights`). Each side's
 * commander gives every kind of unit an order (`world.orders`): a zone and a stance, attack or survival; the simulator
 * finds the way there (`nav.ts`). Deterministic: a seed gives the same battle.
 */

/** a step, in seconds (kept in units.ts: its weapons fire in whole steps, #668) */
export { DT };

/**
 * What earns a reward. A unit's: what it does, its offence (damage, kill) weighted by its order's stance, ×1.5 on
 * attack down to ×0.5 on survival, its death the other way round. The commander's (`team…`): how the battle goes.
 */
export interface RewardWeights {
  /** per 100 hp it does to enemies (minus what it does to friends) */
  damage: number;
  /** each enemy it finishes (shared by those who hit it that step, by what each did) */
  kill: number;
  /** once, when it dies */
  death: number;
  /** per metre closer, along its way, to where its order sends it */
  follow: number;
  /** per second it sees exactly one enemy itself (a scout's job: find one, not walk into many) */
  seeOne: number;
  /** per second, for each enemy beyond the first it sees itself (negative: seeing many is being seen by many) */
  seeMany: number;
  /**
   * a howitzer: per second it stands still with a target its side sees in range (stop and fire); #930: a new training's
   * 0, replaced by `fire` (it paid an empty gun on an attack order as much as a firing one)
   */
  steady: number;
  /**
   * #930, on Armata: artillery, air defence and supply, per second an identified enemy ground unit has it within its own
   * reach against the ground (`armata/standoff.ts`); a penalty only: a weight above 0 pays nothing
   */
  exposed: number;
  /**
   * #930, on Armata: a howitzer, per round it fires at an identified enemy in its reach (on our order), times its
   * standoff: in full from 900 m to the nearest enemy ground unit, a quarter at 450 m or nearer (`standoffOf`)
   */
  fire: number;
  /** #733, on Armata: per second a ground unit spends in cover (a house it occupies, a tree line) with an enemy in reach */
  cover: number;
  /** #733, on Armata: per second a ground unit stands in a quiet zone of ours beyond its garrison (negative: move on) */
  loiter: number;
  /** #733, on Armata: per second a ground unit stands in a zone not ours (taking or contesting it) */
  take: number;
  /** #733, on Armata: per second a unit is within reach of a friend in contact (an enemy identified within its range) */
  support: number;
  /** #733, on Armata: a counter's damage to the threat it was bought against, on top (per whole unit's strength) */
  counter: number;
  /** #733, on Armata: a supply truck's work, per unit strength or ammunition it gives back to a friend */
  resupply: number;
  /** #733, on Armata, the commander: the match won (lost: minus) */
  win: number;
  /** #733, on Armata: each kind that fought, the match won (lost: minus) */
  teamWin: number;
  /** #733, on Armata, the commander: per point of the match's score margin (ours − theirs) won or lost */
  score: number;
  /** #733, on Armata, the commander: each zone it takes */
  capture: number;
  /** #733, on Armata, the commander: each zone of its own it loses */
  zoneLost: number;
  /** the commander: each enemy unit destroyed */
  teamKill: number;
  /** on Armata, the commander: each enemy tank destroyed, on top (per 200 credits of its price): tanks answered with tanks */
  armourKill: number;
  /** the commander: each of its own lost */
  teamLoss: number;
  /** the commander: per second, for each zone its side holds */
  teamZone: number;
  /** #945, per second while blue holds more than half the zones (Armata's majority, its way to win); minus while red does */
  majority: number;
  /** #733, on Armata: a kind's own unit rewards over the shared ones (`armata/kind-rewards.ts`); absent: none */
  byKind?: KindRewards;
}

/** A commander's order to every unit of a kind: the zone to go to (its index in `world.zones`) and how to fight. */
export interface Order {
  zone: number;
  /** −1 survival … +1 attack */
  stance: number;
}

/** Before the commander's first word: the middle zone, neither attack nor survival */
export const DEFAULT_ORDER: Order = { zone: 1, stance: 0 };

export { DEFAULT_REWARDS } from "./defaults";

/** What a controller decides for one unit, each step: move by (mx, mz) (a length over 1 counts as 1), ride > 0 boards / stays aboard. */
export interface Action {
  mx: number;
  mz: number;
  ride: number;
  /** > 0: stands still this step (a howitzer fires only standing still; guns hit better), whatever mx, mz say */
  hold?: number;
}

export interface Unit {
  id: number;
  side: Side;
  kind: UnitKind;
  /** its index among its side's units (its network, for blue) */
  slot: number;
  /** its machine: its army's for its kind (`ARMY`, or the battle's own, `WorldOptions.army`) */
  stats: KindStats;
  x: number;
  z: number;
  /** where it was a step ago (the view interpolates) */
  px: number;
  pz: number;
  /** where it faces (radians; 0: north, +z), the way it last moved: its front armour */
  heading: number;
  hp: number;
  /** by weapon: seconds until it can fire again, rounds left */
  reloads: number[];
  ammo: number[];
  /** the transport it rides (a unit id), or -1 */
  aboard: number;
  alive: boolean;
  /** its last move, which its network sees again */
  mx: number;
  mz: number;
  /** metres its own move took it this step (not counting others pushing it) */
  moved: number;
  /** seconds since it last fired (a shot gives a unit away) */
  sinceFired: number;
  reward: number;
  /** #470: a reinforcement not bought yet (kept off the field, its kind and slot given when it's bought) */
  reserve: boolean;
}

export interface Zone {
  x: number;
  z: number;
  r: number;
  owner: Side | null;
  /** -1 (red's) … 1 (blue's) */
  progress: number;
}

/** A shot, for the view: from the shooter to where it landed (when it landed). */
export interface Shot {
  side: Side;
  kind: UnitKind;
  /** the shooter's unit id */
  shooter: number;
  weapon: string;
  fromX: number;
  fromZ: number;
  /** heights above sea level */
  fromY: number;
  toX: number;
  toZ: number;
  toY: number;
  /** a blast's radius, 0 for a direct hit */
  splash: number;
  hit: boolean;
  /** seconds it flew (a missile, a shell) */
  flight: number;
}

/** A missile or a shell on its way. */
export interface Flight {
  shooter: number;
  side: Side;
  kind: UnitKind;
  weapon: number;
  /** its target (a direct shot), or -1 (a shell on a spot) */
  target: number;
  /** where it lands (a shell), where it was aimed */
  x: number;
  z: number;
  fromX: number;
  fromZ: number;
  fromY: number;
  launched: number;
  arrives: number;
}

export interface World {
  map: LiteMap;
  zones: Zone[];
  units: Unit[];
  time: number;
  duration: number;
  /** seconds of zones held, per side */
  score: Record<Side, number>;
  /** what landed this step (the view) */
  shots: Shot[];
  /** missiles and shells in the air */
  flights: Flight[];
  rewards: RewardWeights;
  over: boolean;
  random: () => number;
  /** fog of war: each side knows only what its units see */
  fog: boolean;
  /** by side, by unit id: 1 when that side sees the unit now (its own always; everyone's without fog) */
  seen: Record<Side, Uint8Array>;
  /** by unit id: how many enemies that unit sees itself now */
  sight: Uint16Array;
  /** spotter id × units + target id: 2 it sees it whole, 1 hull down (its turret over a crest), 0 not (it has a line of sight and it's within its sight's reach) */
  view: Uint8Array;
  /** the ground's flow fields, one per goal */
  nav: Nav;
  /** by unit id: its last way asked for (a unit asks for the same one several times a step) */
  ways: ({ x: number; z: number; gx: number; gz: number; way: Way } | null)[];
  /** each side's orders, by kind (`KINDS`' order) */
  orders: Record<Side, Order[]>;
  /** each side's commander's reward so far */
  commanderReward: Record<Side, number>;
  /** #470: credits (Armata's economy, `economy.ts`): on or off, each side's credits, the units bought (when, what) */
  economy: boolean;
  credits: Credits;
  bought: { side: Side; kind: UnitKind; time: number }[];
  /** by side, by unit id: 1 once that side has seen the unit (what it knows of the enemy, remembered under fog) */
  known: Record<Side, Uint8Array>;
  /** each army's machines, and each side's roster's size (a bought unit's network slot comes after its roster's) */
  army: Record<Side, Record<UnitKind, KindStats>>;
  roster: Record<Side, number>;
}

export interface WorldOptions {
  mapSeed: number;
  /** seconds */
  duration: number;
  blue: Roster;
  /** null: no opponent */
  red: Roster | null;
  rewards: RewardWeights;
  /** the battle's own randomness (hits, scatter); the map's seed when left out */
  seed?: number;
  /** fog of war (on unless false) */
  fog?: boolean;
  /** each army's machines, when not `ARMY`'s */
  army?: Record<Side, Record<UnitKind, KindStats>>;
  /** #470: credits to buy reinforcements with (off unless true) */
  economy?: boolean;
}

/** A unit's machine: what it can do (read from here, not from `ARMY`: a battle can field its own). */
export const statsOf = (unit: Unit): KindStats => unit.stats;

/** Rows from the start edge: the infantry just ahead of its IFVs (it boards at once), the guns at the back */
export const START_Z: Record<UnitKind, number> = { infantry: 205, tank: 240, helicopter: 120, transport: 190, artillery: 90 };

/** How near its IFV infantry boards it */
export const BOARD_REACH = ARMY.blue.transport.spacing + ARMY.blue.infantry.spacing + 4;

function spawn(map: LiteMap, army: Record<UnitKind, KindStats>, side: Side, kinds: UnitKind[], firstId: number): Unit[] {
  const perKind = new Map<UnitKind, number>();
  return kinds.map((kind, slot) => {
    const index = perKind.get(kind) ?? 0;
    perKind.set(kind, index + 1);
    const count = kinds.filter((other) => other === kind).length;
    const spacing = kind === "infantry" || kind === "transport" ? 40 : 120;
    let x = FIELD / 2 + (index - (count - 1) / 2) * spacing;
    let z = side === "blue" ? START_Z[kind] : FIELD - START_Z[kind];
    // never in a building (a block can reach the start rows' edge): a little further out
    for (let tries = 0; tries < 20 && insideBuilding(map, x, z, army[kind].radius); tries += 1) {
      x += 15;
      z += side === "blue" ? -5 : 5;
    }
    const stats = army[kind];
    return {
      id: firstId + slot,
      side,
      kind,
      slot,
      stats,
      x,
      z,
      px: x,
      pz: z,
      heading: side === "blue" ? 0 : Math.PI,
      hp: stats.hp,
      reloads: stats.weapons.map(() => 0),
      ammo: stats.weapons.map((weapon) => weapon.ammo),
      aboard: -1,
      alive: true,
      mx: 0,
      mz: 0,
      moved: 0,
      sinceFired: 1e9,
      reward: 0,
      reserve: false,
    };
  });
}

/** Reinforcements kept ready off the field (a side's units, roster and bought, are at most `ECONOMY.maxUnits`). */
function reserves(army: Record<UnitKind, KindStats>, side: Side, roster: number, firstId: number): Unit[] {
  const count = Math.max(0, Math.min(MAX_REINFORCEMENTS, ECONOMY.maxUnits - roster));
  return Array.from({ length: count }, (_, index) => {
    const stats = army.infantry;
    const z = side === "blue" ? 1 : FIELD - 1;
    return {
      id: firstId + index,
      side,
      kind: "infantry" as UnitKind,
      slot: -1,
      stats,
      x: FIELD / 2,
      z,
      px: FIELD / 2,
      pz: z,
      heading: side === "blue" ? 0 : Math.PI,
      hp: 0,
      reloads: [],
      ammo: [],
      aboard: -1,
      alive: false,
      mx: 0,
      mz: 0,
      moved: 0,
      sinceFired: 1e9,
      reward: 0,
      reserve: true,
    };
  });
}

export function createWorld(options: WorldOptions): World {
  const map = makeMap(options.mapSeed);
  const army = options.army ?? ARMY;
  const economy = options.economy ?? false;
  const blueRoster = spawn(map, army.blue, "blue", rosterKinds(options.blue), 0);
  const blue = [...blueRoster, ...(economy ? reserves(army.blue, "blue", blueRoster.length, blueRoster.length) : [])];
  const redRoster = options.red ? spawn(map, army.red, "red", rosterKinds(options.red), blue.length) : [];
  const red = [...redRoster, ...(economy && options.red ? reserves(army.red, "red", redRoster.length, blue.length + redRoster.length) : [])];
  const count = blue.length + red.length;
  const world: World = {
    map,
    zones: map.zones.map((zone) => ({ ...zone, owner: null, progress: 0 })),
    units: [...blue, ...red],
    time: 0,
    duration: options.duration,
    score: { blue: 0, red: 0 },
    shots: [],
    flights: [],
    rewards: options.rewards,
    over: false,
    random: seededRandom((options.seed ?? options.mapSeed) * 31 + 7),
    fog: options.fog ?? true,
    seen: { blue: new Uint8Array(count), red: new Uint8Array(count) },
    sight: new Uint16Array(count),
    view: new Uint8Array(count * count),
    nav: navFor(map),
    ways: new Array(count).fill(null),
    orders: { blue: KINDS.map(() => ({ ...DEFAULT_ORDER })), red: KINDS.map(() => ({ ...DEFAULT_ORDER })) },
    commanderReward: { blue: 0, red: 0 },
    economy,
    credits: { blue: economy ? STARTING_CREDITS : 0, red: economy ? STARTING_CREDITS : 0 },
    bought: [],
    known: { blue: new Uint8Array(count), red: new Uint8Array(count) },
    army,
    roster: { blue: blueRoster.length, red: redRoster.length },
  };
  updateSight(world);
  return world;
}

export const enemyOf = (side: Side): Side => (side === "blue" ? "red" : "blue");
export const onField = (unit: Unit) => unit.alive && unit.aboard < 0;
const distance = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz);

/** Its height above sea level: the ground, or the ground and FLIGHT_HEIGHT for a helicopter. */
export const altitude = (world: World, unit: Unit) => heightAt(world.map, unit.x, unit.z) + (statsOf(unit).air ? FLIGHT_HEIGHT : 0);

/** The zone a unit heads for: the nearest one its side doesn't hold; the nearest one when it holds all three. */
export function targetZone(world: World, side: Side, x: number, z: number): Zone {
  let best: Zone | null = null;
  let bestAny: Zone = world.zones[0]!;
  for (const zone of world.zones) {
    const d = distance(x, z, zone.x, zone.z);
    if (d < distance(x, z, bestAny.x, bestAny.z)) bestAny = zone;
    if (zone.owner !== side && (!best || d < distance(x, z, best.x, best.z))) best = zone;
  }
  return best ?? bestAny;
}

const inZone = (zone: Zone, x: number, z: number) => distance(x, z, zone.x, zone.z) <= zone.r;

/** A unit's order (its kind's, from its side's commander). */
export const orderOf = (world: World, unit: Unit): Order => world.orders[unit.side][KINDS.indexOf(unit.kind)] ?? DEFAULT_ORDER;

/** Where a unit's order sends it: its zone's centre. */
export function goalOf(world: World, unit: Unit): { x: number; z: number; zone: Zone } {
  const order = orderOf(world, unit);
  const zone = world.zones[Math.min(world.zones.length - 1, Math.max(0, order.zone))]!;
  return { x: zone.x, z: zone.z, zone };
}

/** The way from where a unit stands to (x, z): on the ground round the buildings and up the easy slopes, in the air straight. */
export function wayFor(world: World, unit: Unit, x: number, z: number): Way {
  if (statsOf(unit).air) {
    const d = distance(unit.x, unit.z, x, z);
    return d < 0.5 ? { dx: 0, dz: 0, distance: d } : { dx: (x - unit.x) / d, dz: (z - unit.z) / d, distance: d };
  }
  const kept = world.ways[unit.id];
  if (kept && kept.x === unit.x && kept.z === unit.z && kept.gx === x && kept.gz === z) return kept.way;
  const way = wayTo(world.map, world.nav, unit.x, unit.z, x, z);
  world.ways[unit.id] = { x: unit.x, z: unit.z, gx: x, gz: z, way };
  return way;
}

/** The way to where its order sends it. */
export function wayToGoal(world: World, unit: Unit): Way {
  const goal = goalOf(world, unit);
  return wayFor(world, unit, goal.x, goal.z);
}

/** A unit's offence pay under its order (×1.5 attack … ×0.5 survival) and its death's cost (the other way). */
const offence = (world: World, unit: Unit) => 1 + orderOf(world, unit).stance / 2;
const caution = (world: World, unit: Unit) => 1 - orderOf(world, unit).stance / 2;

function seatsTaken(world: World, transport: Unit): number {
  let taken = 0;
  for (const unit of world.units) if (unit.alive && unit.aboard === transport.id) taken += 1;
  return taken;
}

/** The nearest friendly vehicle with a free seat within `reach` metres, or null (any machine with seats carries infantry). */
export function freeTransport(world: World, unit: Unit, reach: number): Unit | null {
  let best: Unit | null = null;
  let bestD = reach;
  for (const other of world.units) {
    if (statsOf(other).seats <= 0 || other === unit || other.side !== unit.side || !onField(other)) continue;
    const d = distance(unit.x, unit.z, other.x, other.z);
    if (d <= bestD && seatsTaken(world, other) < statsOf(other).seats) {
      best = other;
      bestD = d;
    }
  }
  return best;
}

/** Up a slope a ground unit slows: half speed up a 1-in-3, a third at most; down it doesn't. */
const slopeFactor = (grade: number) => Math.max(0.3, 1 - 1.5 * Math.max(0, grade));

function move(world: World, unit: Unit, action: Action) {
  const stats = statsOf(unit);
  const holds = (action.hold ?? 0) > 0;
  let mx = Number.isFinite(action.mx) && !holds ? action.mx : 0;
  let mz = Number.isFinite(action.mz) && !holds ? action.mz : 0;
  const length = Math.hypot(mx, mz);
  if (length > 1) {
    mx /= length;
    mz /= length;
  }
  unit.mx = mx;
  unit.mz = mz;
  let reach = stats.speed * DT;
  if (!stats.air && (mx !== 0 || mz !== 0)) reach *= slopeFactor(slope(world.map, unit.x, unit.z, mx * reach, mz * reach));
  const clamp = (value: number) => Math.min(FIELD - 1, Math.max(1, value));
  const nx = clamp(unit.x + mx * reach);
  const nz = clamp(unit.z + mz * reach);
  const [fromX, fromZ] = [unit.x, unit.z];
  if (stats.air || !insideBuilding(world.map, nx, nz, stats.radius)) {
    unit.x = nx;
    unit.z = nz;
  } else if (!insideBuilding(world.map, nx, unit.z, stats.radius)) unit.x = nx;
  else if (!insideBuilding(world.map, unit.x, nz, stats.radius)) unit.z = nz;
  unit.moved = distance(fromX, fromZ, unit.x, unit.z);
  if (unit.moved > 0.05) unit.heading = Math.atan2(unit.x - fromX, unit.z - fromZ);
}

/** Moves a unit by (dx, dz) if it may stand there (on the field; out of buildings, on the ground). */
function shove(world: World, unit: Unit, dx: number, dz: number) {
  const x = Math.min(FIELD - 1, Math.max(1, unit.x + dx));
  const z = Math.min(FIELD - 1, Math.max(1, unit.z + dz));
  const stats = statsOf(unit);
  if (!stats.air && insideBuilding(world.map, x, z, stats.radius)) return;
  unit.x = x;
  unit.z = z;
}

/**
 * No two units in one spot: any two of the same layer (on the ground, or in the air) closer than their spacings are
 * pushed apart, half each, friend or foe. Once a step.
 */
function separate(world: World) {
  const { units } = world;
  for (let a = 0; a < units.length; a += 1) {
    const one = units[a]!;
    if (!onField(one)) continue;
    for (let b = a + 1; b < units.length; b += 1) {
      const other = units[b]!;
      if (!onField(other) || statsOf(one).air !== statsOf(other).air) continue;
      const room = statsOf(one).spacing + statsOf(other).spacing;
      let dx = other.x - one.x;
      let dz = other.z - one.z;
      const d = Math.hypot(dx, dz);
      if (d >= room) continue;
      if (d < 1e-6) {
        // on the very same spot: apart along a direction of their own (the same every time: deterministic)
        const angle = (((one.id * 7 + other.id * 13) % 36) * Math.PI) / 18;
        dx = Math.cos(angle);
        dz = Math.sin(angle);
      } else {
        dx /= d;
        dz /= d;
      }
      const half = (room - d) / 2;
      shove(world, one, -dx * half, -dz * half);
      shove(world, other, dx * half, dz * half);
    }
  }
}

function ride(world: World, unit: Unit, action: Action) {
  if (!statsOf(unit).rides) return;
  if (unit.aboard >= 0) {
    const transport = world.units[unit.aboard]!;
    if (!transport.alive || action.ride <= 0) {
      unit.aboard = -1;
      // off at the back of the IFV, out of any wall
      const back = transport.heading + Math.PI;
      const ox = transport.x + Math.sin(back) * 8 + (unit.slot % 2 ? 4 : -4);
      const oz = transport.z + Math.cos(back) * 8;
      if (!insideBuilding(world.map, ox, oz, statsOf(unit).radius)) {
        unit.x = ox;
        unit.z = oz;
      }
    }
    return;
  }
  if (action.ride > 0) {
    const transport = freeTransport(world, unit, BOARD_REACH);
    if (transport) unit.aboard = transport.id;
  }
}

/** Infantry next to a building is in cover. */
export const inCover = (world: World, unit: Unit) =>
  unit.kind === "infantry" &&
  world.map.buildings.some((building) => {
    const [px, pz] = closestPoint(building, unit.x, unit.z);
    return distance(px, pz, unit.x, unit.z) <= 6;
  });

/**
 * What `spotter` sees of `target` along a straight line: 2 the whole of it, 1 only its top (hull down behind a
 * crest or a wall), 0 nothing (the ground or a building between). From its sights' height to the target's roof and
 * to its middle; a helicopter flies FLIGHT_HEIGHT over the ground, a passenger isn't there.
 */
export function lineOfSight(world: World, spotter: Unit, target: Unit): 0 | 1 | 2 {
  const from = statsOf(spotter);
  const to = statsOf(target);
  const y0 = altitude(world, spotter) + from.eye;
  const ground = altitude(world, target);
  if (sightBlocked(world.map, spotter.x, spotter.z, y0, target.x, target.z, ground + to.height)) return 0;
  if (to.air) return 2;
  return sightBlocked(world.map, spotter.x, spotter.z, y0, target.x, target.z, ground + to.height * 0.4) ? 1 : 2;
}

/** How far `spotter` makes out `target`: its sight × the target's signature (less in cover; more for a while after it fired). */
function sightReach(world: World, spotter: Unit, target: Unit): number {
  let signature = statsOf(target).signature;
  if (inCover(world, target)) signature *= COVER;
  if (target.sinceFired < 10) signature = Math.max(signature, 1);
  return statsOf(spotter).sight * signature;
}

/**
 * Who sees whom now (`world.view`, by spotter and target): a unit sees an enemy on the field when a line of sight
 * joins them (`lineOfSight`) and it's within its sight's reach (fog of war; without it, any line of sight will do).
 * `world.sight[id]`: how many enemies that unit sees itself. A side sees what any of its units sees (`world.seen`);
 * without fog, everything.
 */
export function updateSight(world: World) {
  const { units } = world;
  const n = units.length;
  world.sight.fill(0);
  world.view.fill(0);
  for (const side of ["blue", "red"] as const) {
    const seen = world.seen[side];
    for (const unit of units) seen[unit.id] = !world.fog || unit.side === side ? 1 : 0;
  }
  for (const target of units) {
    if (!onField(target)) continue;
    for (const spotter of units) {
      if (spotter.side === target.side || !onField(spotter)) continue;
      const d = distance(spotter.x, spotter.z, target.x, target.z);
      if (world.fog && d > sightReach(world, spotter, target)) continue;
      const line = lineOfSight(world, spotter, target);
      if (line === 0) continue;
      world.view[spotter.id * n + target.id] = line;
      if (world.fog && line === 1 && d > sightReach(world, spotter, target) * 0.6) continue; // a turret alone, far: not made out
      world.sight[spotter.id] = world.sight[spotter.id]! + 1;
      world.seen[spotter.side][target.id] = 1;
      world.known[spotter.side][target.id] = 1;
    }
  }
}

/** Whether `side` sees `unit` now (fog of war). */
export const sees = (world: World, side: Side, unit: Unit) => world.seen[side][unit.id] === 1;

/** What `spotter` itself sees of `target`: 2 whole, 1 hull down, 0 nothing. */
export const viewOf = (world: World, spotter: Unit, target: Unit) => world.view[spotter.id * world.units.length + target.id]!;

/** The face of `target` a shot from (x, z) strikes: 0 front, 1 side, 2 rear. */
function facing(target: Unit, x: number, z: number): 0 | 1 | 2 {
  const towards = Math.atan2(x - target.x, z - target.z);
  let off = Math.abs(towards - target.heading) % (2 * Math.PI);
  if (off > Math.PI) off = 2 * Math.PI - off;
  return off < Math.PI / 4 ? 0 : off > (3 * Math.PI) / 4 ? 2 : 1;
}

/** The armour a weapon meets on `target` from (x, z) (its roof for a top attack or a shell). */
function armourMet(target: Unit, weapon: Weapon, x: number, z: number): number {
  const armour = statsOf(target).armour;
  const face = weapon.topAttack || weapon.indirect ? armour.top : [armour.front, armour.side, armour.rear][facing(target, x, z)]!;
  return face * (weapon.class === "heat" ? armour.heat : 1);
}

/** What a hit does: all of its damage (±25 %) when it goes through, a twentieth of it when it doesn't (tracks, optics), nothing from a bullet on steel. */
function hitDamage(world: World, weapon: Weapon, armour: number): number {
  if (armour <= 0) return weapon.damage;
  if (weapon.pen >= armour) return weapon.damage * (0.75 + 0.5 * world.random());
  return weapon.class === "bullet" ? 0 : weapon.damage * 0.05 * Math.min(1, weapon.pen / armour);
}

/** A direct shot's chance to hit: its accuracy, halved every `halfRange`, less on the move, at a moving target, at a hull alone, at a squad in cover. */
function hitChance(world: World, shooter: Unit, target: Unit, weapon: Weapon, d: number, view: number): number {
  let p = weapon.accuracy * 0.5 ** (d / weapon.halfRange);
  if (weapon.guidance === "none") {
    if (shooter.moved > 0.5) p *= statsOf(shooter).stabilized ? 0.8 : 0.3;
    if (target.moved > 0.5) p *= 0.8;
    if (view === 1) p *= 0.5;
    if (target.kind === "infantry") p *= 0.7;
    if (statsOf(target).air) p *= 0.5;
  }
  if (inCover(world, target)) p *= COVER;
  return p;
}

/** Whether `weapon` may fire at `target` from `shooter` now (it can reach it, and sees it or its side does for a shell). */
function canEngage(world: World, shooter: Unit, target: Unit, weapon: Weapon): boolean {
  if (target.side === shooter.side || !onField(target)) return false;
  if (statsOf(target).air ? !weapon.air : !weapon.ground) return false;
  // missiles are kept for vehicles and helicopters
  if (weapon.guidance !== "none" && target.kind === "infantry") return false;
  const d = distance(shooter.x, shooter.z, target.x, target.z);
  if (d > weapon.range || d < weapon.minRange) return false;
  return weapon.indirect ? sees(world, shooter.side, target) : viewOf(world, shooter, target) > 0;
}

/** What `weapon` is expected to do to `target`: its chance to hit × what a hit does on average. */
function expected(world: World, shooter: Unit, target: Unit, weapon: Weapon): number {
  const d = distance(shooter.x, shooter.z, target.x, target.z);
  const armour = armourMet(target, weapon, shooter.x, shooter.z);
  const damage = armour <= 0 ? weapon.damage : weapon.pen >= armour ? weapon.damage : weapon.class === "bullet" ? 0 : weapon.damage * 0.05;
  const p = weapon.indirect ? 0.3 : hitChance(world, shooter, target, weapon, d, viewOf(world, shooter, target));
  return p * Math.min(damage, target.hp);
}

/** The target `weapon` would hurt most now, or null. */
function bestTarget(world: World, shooter: Unit, weapon: Weapon): Unit | null {
  let best: Unit | null = null;
  let bestValue = 0;
  for (const target of world.units) {
    if (!canEngage(world, shooter, target, weapon)) continue;
    const value = expected(world, shooter, target, weapon);
    if (value > bestValue) {
      best = target;
      bestValue = value;
    }
  }
  return best;
}

/** Who `unit` would fire at now with any of its weapons (ready or not), or null: what its networks know as "target in range". */
export function pickTarget(world: World, unit: Unit): Unit | null {
  if (!onField(unit)) return null;
  const weapons = statsOf(unit).weapons;
  for (let w = 0; w < weapons.length; w += 1) {
    if (unit.ammo[w]! <= 0) continue;
    const target = bestTarget(world, unit, weapons[w]!);
    if (target) return target;
  }
  return null;
}

/** A howitzer's shell's flight: half a minute at the field's length (high angle), a dozen seconds close. */
export const shellFlight = (d: number) => 10 + d / 150;

interface Hit {
  shooter: Unit;
  target: Unit;
  dealt: number;
}

/** Damage to `target` from `shooter` (rewards: hurting enemies pays, friends costs; kills are shared later). */
function wound(world: World, shooter: Unit, target: Unit, dealt: number, damage: Float64Array, hits: Hit[]) {
  if (dealt <= 0) return;
  damage[target.id] += dealt;
  if (target.side === shooter.side) shooter.reward -= (world.rewards.damage * dealt) / 100;
  else {
    shooter.reward += (world.rewards.damage * offence(world, shooter) * Math.min(dealt, target.hp)) / 100;
    hits.push({ shooter, target, dealt });
  }
}

/** A blast at (x, z): everyone on the ground within `splash` is hurt, less the farther, armour by its roof. */
function blast(world: World, shooter: Unit, weapon: Weapon, x: number, z: number, damage: Float64Array, hits: Hit[]) {
  for (const other of world.units) {
    if (!onField(other) || statsOf(other).air) continue;
    const d = distance(x, z, other.x, other.z);
    if (d >= weapon.splash) continue;
    const near = 1 - d / weapon.splash;
    const roof = statsOf(other).armour.top;
    // splinters go through a thin roof; a direct hit (within a few metres) through more
    const through = roof <= 0 ? 1 : weapon.pen * (d < 4 ? 3 : 1) >= roof ? 0.8 : 0.03;
    wound(world, shooter, other, weapon.damage * near * through * (inCover(world, other) ? COVER : 1), damage, hits);
  }
}

/** A shot lands (now, or at the end of its flight): hits or misses, does its damage, and is drawn. */
function land(world: World, flight: Flight, damage: Float64Array, hits: Hit[]) {
  const shooter = world.units[flight.shooter]!;
  const weapon = statsOf(shooter).weapons[flight.weapon]!;
  let { x, z } = flight;
  let hit = false;
  if (weapon.indirect) {
    blast(world, shooter, weapon, x, z, damage, hits);
    hit = true;
  } else {
    const target = world.units[flight.target]!;
    // a guided missile needs its shooter alive and still seeing the target; any shot, its target still there
    const guided = weapon.guidance !== "saclos" || (shooter.alive && viewOf(world, shooter, target) > 0);
    if (onField(target) && guided) {
      const d = distance(flight.fromX, flight.fromZ, target.x, target.z);
      const p = hitChance(world, shooter, target, weapon, d, Math.max(1, viewOf(world, shooter, target)));
      if (world.random() < p) {
        hit = true;
        wound(world, shooter, target, hitDamage(world, weapon, armourMet(target, weapon, flight.fromX, flight.fromZ)), damage, hits);
        if (weapon.splash > 0) blast(world, shooter, { ...weapon, damage: weapon.damage * 0.3 }, target.x, target.z, damage, hits);
      }
      x = target.x;
      z = target.z;
      if (!hit) {
        // it goes past: a few metres off
        x += gaussian(world.random) * 6;
        z += gaussian(world.random) * 6;
      }
    }
  }
  const target = flight.target >= 0 ? world.units[flight.target] : undefined;
  world.shots.push({
    side: flight.side,
    kind: flight.kind,
    shooter: flight.shooter,
    weapon: weapon.name,
    fromX: flight.fromX,
    fromZ: flight.fromZ,
    fromY: flight.fromY,
    toX: x,
    toZ: z,
    toY: heightAt(world.map, x, z) + (target && statsOf(target).air && hit ? FLIGHT_HEIGHT : 1),
    splash: weapon.indirect || (hit && weapon.splash > 0) ? weapon.splash : 0,
    hit,
    flight: world.time - flight.launched,
  });
}

/** Every ready weapon fires at what it can best hurt; what flies longer than a step lands later. */
function fire(world: World, damage: Float64Array, hits: Hit[]) {
  for (const unit of world.units) {
    unit.sinceFired += DT;
    for (let w = 0; w < unit.reloads.length; w += 1) unit.reloads[w] = Math.max(0, unit.reloads[w]! - DT);
    if (!onField(unit)) continue;
    const stats = statsOf(unit);
    stats.weapons.forEach((weapon, w) => {
      if (unit.reloads[w]! > 0 || unit.ammo[w]! <= 0) return;
      // a howitzer fires only standing still
      if (weapon.indirect && unit.moved > 0.5) return;
      const target = bestTarget(world, unit, weapon);
      if (!target) return;
      unit.reloads[w] = weapon.reload;
      unit.ammo[w] = unit.ammo[w]! - 1;
      unit.sinceFired = 0;
      const d = distance(unit.x, unit.z, target.x, target.z);
      let x = target.x;
      let z = target.z;
      let flightTime = weapon.speed > 0 ? d / weapon.speed : 0;
      if (weapon.indirect) {
        // aimed where the target is now, scattered more the farther; it lands there half a minute later
        const scatter = 10 + d * 0.012;
        x += gaussian(world.random) * scatter;
        z += gaussian(world.random) * scatter;
        flightTime = shellFlight(d);
      }
      const flight: Flight = {
        shooter: unit.id,
        side: unit.side,
        kind: unit.kind,
        weapon: w,
        target: weapon.indirect ? -1 : target.id,
        x,
        z,
        fromX: unit.x,
        fromZ: unit.z,
        fromY: altitude(world, unit) + stats.eye,
        launched: world.time,
        arrives: world.time + flightTime,
      };
      if (flightTime < DT) land(world, flight, damage, hits);
      else world.flights.push(flight);
    });
  }
}

function capture(world: World) {
  for (const zone of world.zones) {
    let blue = 0;
    let red = 0;
    for (const unit of world.units) {
      if (!onField(unit) || !statsOf(unit).captures || !inZone(zone, unit.x, unit.z)) continue;
      if (unit.side === "blue") blue += 1;
      else red += 1;
    }
    if ((blue > 0) === (red > 0)) continue;
    zone.progress = Math.min(1, Math.max(-1, zone.progress + ((blue > 0 ? 1 : -1) * DT) / CAPTURE_S));
    if (zone.progress >= 1) zone.owner = "blue";
    else if (zone.progress <= -1) zone.owner = "red";
    else if ((zone.owner === "blue" && zone.progress <= 0) || (zone.owner === "red" && zone.progress >= 0)) zone.owner = null;
  }
}

/** One step: `actions[i]` drives `world.units[i]` (a dead unit's is ignored). */
export function step(world: World, actions: Action[]) {
  if (world.over) return;
  world.shots = [];
  world.time += DT;
  const w = world.rewards;
  const units = world.units;
  // how far each one has to go to where its order sends it, before anyone moves
  const before = units.map((unit) => (unit.alive && w.follow !== 0 ? wayToGoal(world, unit).distance : 0));
  for (const unit of units) {
    unit.px = unit.x;
    unit.pz = unit.z;
    unit.moved = 0;
  }
  for (const unit of units) if (onField(unit)) move(world, unit, actions[unit.id] ?? { mx: 0, mz: 0, ride: 0 });
  for (const unit of units) if (unit.alive) ride(world, unit, actions[unit.id] ?? { mx: 0, mz: 0, ride: 0 });
  separate(world);
  // passengers go where their IFV went
  for (const unit of units) {
    if (!unit.alive || unit.aboard < 0) continue;
    const transport = units[unit.aboard]!;
    unit.x = transport.x;
    unit.z = transport.z;
  }

  updateSight(world);
  const damage = new Float64Array(units.length);
  const hits: Hit[] = [];
  // what was in the air and arrives now, then what fires now
  const arriving = world.flights.filter((flight) => flight.arrives <= world.time + 1e-9);
  world.flights = world.flights.filter((flight) => flight.arrives > world.time + 1e-9);
  for (const flight of arriving) land(world, flight, damage, hits);
  fire(world, damage, hits);

  const lost = (unit: Unit) => {
    unit.alive = false;
    unit.reward += w.death * caution(world, unit);
    world.commanderReward[unit.side] += w.teamLoss;
    world.commanderReward[enemyOf(unit.side)] += w.teamKill;
    // a kill pays its side (#470, the economy)
    if (world.economy) world.credits[enemyOf(unit.side)] += killReward(statsOf(unit).cost);
  };
  for (const unit of units) {
    if (!unit.alive || damage[unit.id] === 0) continue;
    unit.hp -= damage[unit.id]!;
    if (unit.hp > 0) continue;
    // finished: those who hit it this step share the kill, by what each did
    const by = hits.filter((hit) => hit.target === unit);
    const total = by.reduce((sum, hit) => sum + hit.dealt, 0);
    for (const hit of by) hit.shooter.reward += (w.kill * offence(world, hit.shooter) * hit.dealt) / Math.max(1e-9, total);
    lost(unit);
    if (statsOf(unit).seats <= 0) continue;
    // a carrier lost: its passengers get out hurt
    for (const passenger of units) {
      if (!passenger.alive || passenger.aboard !== unit.id) continue;
      passenger.aboard = -1;
      passenger.hp -= statsOf(passenger).hp / 2;
      if (passenger.hp <= 0) lost(passenger);
    }
  }

  capture(world);
  for (const zone of world.zones) {
    if (!zone.owner) continue;
    world.score[zone.owner] += DT;
    world.commanderReward[zone.owner] += w.teamZone * DT;
  }
  // the income (#470): Armata's, tapering with the army fielded, more for the side behind
  if (world.economy) {
    const blueValue = fieldedValue(world, "blue");
    const redValue = fieldedValue(world, "red");
    world.credits.blue += (incomePerMinute(blueValue, redValue) / 60) * DT;
    world.credits.red += (incomePerMinute(redValue, blueValue) / 60) * DT;
  }

  // (the dead don't move: nothing more comes to them)
  units.forEach((unit, index) => {
    if (!unit.alive) return;
    if (w.follow !== 0) unit.reward += w.follow * (before[index]! - wayToGoal(world, unit).distance);
    if (onField(unit)) {
      const enemies = world.sight[unit.id]!;
      if (enemies === 1) unit.reward += w.seeOne * DT;
      else if (enemies > 1) unit.reward += w.seeMany * (enemies - 1) * DT;
      if (unit.kind === "artillery" && w.steady !== 0 && unit.moved <= 0.5 && pickTarget(world, unit)) unit.reward += w.steady * DT;
    }
  });

  // over at its end, or when blue has nothing left (and can't buy anything: no credits for its cheapest, no room)
  const blueLeft = units.some((unit) => unit.side === "blue" && unit.alive) || (world.economy && canBuyAny(world, "blue"));
  if (world.time >= world.duration - 1e-9 || !blueLeft) world.over = true;
}

// —— #470: the economy ——

/** What a side's army on the field is worth (its units alive, their prices). */
export function fieldedValue(world: World, side: Side): number {
  let value = 0;
  for (const unit of world.units) if (unit.side === side && unit.alive) value += statsOf(unit).cost;
  return value;
}

/** A side's units alive now (the cap counts them). */
export const fieldedCount = (world: World, side: Side) => world.units.filter((unit) => unit.side === side && unit.alive).length;

/** Whether a side may buy a unit of `kind` now: the economy on, a reinforcement left, under the cap, the credits. */
export function canBuy(world: World, side: Side, kind: UnitKind): boolean {
  if (!world.economy) return false;
  if (!world.units.some((unit) => unit.side === side && unit.reserve)) return false;
  if (fieldedCount(world, side) >= ECONOMY.maxUnits) return false;
  return world.credits[side] >= world.army[side][kind].cost;
}

const canBuyAny = (world: World, side: Side) => KINDS.some((kind) => canBuy(world, side, kind));

/**
 * Buys a unit of `kind` for `side` (false when it can't): a reinforcement takes the field at its side's edge, on its
 * kind's row, its network the slot after its roster's for its kind.
 */
export function buy(world: World, side: Side, kind: UnitKind): boolean {
  if (!canBuy(world, side, kind)) return false;
  const unit = world.units.find((each) => each.side === side && each.reserve)!;
  const stats = world.army[side][kind];
  const already = world.bought.filter((each) => each.side === side).length;
  let x = FIELD / 2 + ((already % 9) - 4) * 45;
  let z = side === "blue" ? START_Z[kind] : FIELD - START_Z[kind];
  for (let tries = 0; tries < 20 && insideBuilding(world.map, x, z, stats.radius); tries += 1) {
    x += 15;
    z += side === "blue" ? -5 : 5;
  }
  Object.assign(unit, {
    kind,
    stats,
    slot: world.roster[side] + KINDS.indexOf(kind),
    x,
    z,
    px: x,
    pz: z,
    heading: side === "blue" ? 0 : Math.PI,
    hp: stats.hp,
    reloads: stats.weapons.map(() => 0),
    ammo: stats.weapons.map((weapon) => weapon.ammo),
    aboard: -1,
    alive: true,
    mx: 0,
    mz: 0,
    moved: 0,
    sinceFired: 1e9,
    reserve: false,
  });
  world.ways[unit.id] = null;
  world.credits[side] -= stats.cost;
  world.bought.push({ side, kind, time: world.time });
  return true;
}

/** The enemy units a side knows of (seen once, not destroyed), by kind (`KINDS`' order), and what they're worth. */
export function knownEnemies(world: World, side: Side): { byKind: number[]; value: number } {
  const byKind = KINDS.map(() => 0);
  let value = 0;
  for (const unit of world.units) {
    if (unit.side === side || !unit.alive || world.known[side][unit.id] !== 1) continue;
    byKind[KINDS.indexOf(unit.kind)]! += 1;
    value += statsOf(unit).cost;
  }
  return { byKind, value };
}

export interface BattleResult {
  score: Record<Side, number>;
  /** zones each side holds at the end */
  zones: Record<Side, number>;
  alive: Record<Side, number>;
  /** units each side started with */
  start: Record<Side, number>;
  /** blue's networks' rewards: by slot its roster's units', then (#470) the reinforcements' (by kind, all those bought of it), then its commander's */
  rewards: number[];
  time: number;
}

export function result(world: World): BattleResult {
  const count = (side: Side) => world.units.filter((unit) => unit.side === side && unit.alive).length;
  // the units it fielded: its roster and what it bought
  const all = (side: Side) => world.units.filter((unit) => unit.side === side && !unit.reserve).length;
  const rewards = new Array<number>(world.roster.blue + KINDS.length).fill(0);
  for (const unit of world.units) if (unit.side === "blue" && unit.slot >= 0) rewards[unit.slot] = rewards[unit.slot]! + unit.reward;
  return {
    score: { ...world.score },
    zones: { blue: world.zones.filter((zone) => zone.owner === "blue").length, red: world.zones.filter((zone) => zone.owner === "red").length },
    alive: { blue: count("blue"), red: count("red") },
    start: { blue: all("blue"), red: all("red") },
    rewards: [...rewards, world.commanderReward.blue],
    time: world.time,
  };
}

export { MAX_WEAPONS };
