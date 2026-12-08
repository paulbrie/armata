import { closestPoint, FIELD, gaussian, insideBuilding, lineBlocked, makeMap, seededRandom, type LiteMap } from "./map";
import { CAPTURE_S, COVER, RIFLE_VS_ARMOR, rosterKinds, SEEN_IN_COVER, STATS, type Roster, type Side, type UnitKind } from "./units";

/**
 * #469, the lite battle: fixed steps of `DT` seconds. Each step every unit moves where its controller says (a
 * direction, its length the throttle), infantry boards or leaves a transport, everyone fires at the nearest enemy it
 * can hit, zones turn, and each unit's reward grows (`RewardWeights`). Deterministic: a seed gives the same battle.
 */

export const DT = 0.25;

export interface RewardWeights {
  /** per metre closer to the nearest zone its side doesn't hold (the nearest zone once it holds all three) */
  approach: number;
  /** per second standing in a zone */
  hold: number;
  /** each unit in a zone when it turns to its side */
  capture: number;
  /** per 100 hp it does to enemies (minus what it does to friends) */
  damage: number;
  /** once, when it dies */
  death: number;
  /** a transport: per metre its passengers come closer */
  carry: number;
  /** per second it sees exactly one enemy itself (a scout's job: find one, not walk into many) */
  seeOne: number;
  /** per second, for each enemy beyond the first it sees itself (negative: seeing many is being seen by many) */
  seeMany: number;
  /** artillery: per second it stands still with a target its side sees in range (#469: stop and fire) */
  steady: number;
}

export { DEFAULT_REWARDS } from "./defaults";

/** What a controller decides for one unit, each step: move by (mx, mz) (a length over 1 counts as 1), ride > 0 boards / stays aboard. */
export interface Action {
  mx: number;
  mz: number;
  ride: number;
  /** > 0: stands still this step (artillery fires only standing still), whatever mx, mz say */
  hold?: number;
}

export interface Unit {
  id: number;
  side: Side;
  kind: UnitKind;
  /** its index among its side's units (its network, for blue) */
  slot: number;
  x: number;
  z: number;
  /** where it was a step ago (the view interpolates) */
  px: number;
  pz: number;
  hp: number;
  reload: number;
  /** the transport it rides (a unit id), or -1 */
  aboard: number;
  alive: boolean;
  /** its last move, which its network sees again */
  mx: number;
  mz: number;
  /** metres its own move took it this step (not counting others pushing it): artillery fires at ≤ 0.2 */
  moved: number;
  reward: number;
  /** the scripted side's way round a building: seconds left and the direction */
  detour: number;
  detourX: number;
  detourZ: number;
}

export interface Zone {
  x: number;
  z: number;
  r: number;
  owner: Side | null;
  /** -1 (red's) … 1 (blue's) */
  progress: number;
}

export interface Shot {
  side: Side;
  kind: UnitKind;
  /** the shooter's unit id */
  shooter: number;
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
  /** a shell's blast radius, 0 for a direct shot */
  splash: number;
  /** the shooter or the target flies */
  fromAir: boolean;
  toAir: boolean;
}

export interface World {
  map: LiteMap;
  zones: Zone[];
  units: Unit[];
  time: number;
  duration: number;
  /** seconds of zones held, per side */
  score: Record<Side, number>;
  shots: Shot[];
  rewards: RewardWeights;
  over: boolean;
  random: () => number;
  /** fog of war: each side knows only what its units see */
  fog: boolean;
  /** by side, by unit id: 1 when that side sees the unit now (its own always; everyone's without fog) */
  seen: Record<Side, Uint8Array>;
  /** by unit id: how many enemies that unit sees itself now */
  sight: Uint16Array;
}

export interface WorldOptions {
  mapSeed: number;
  /** seconds */
  duration: number;
  blue: Roster;
  /** null: no opponent */
  red: Roster | null;
  rewards: RewardWeights;
  /** the battle's own randomness (shell scatter); the map's seed when left out */
  seed?: number;
  /** fog of war (on unless false) */
  fog?: boolean;
}

const START_Z: Record<UnitKind, number> = { infantry: 24, tank: 20, helicopter: 12, transport: 18, artillery: 9 };

/** How near a transport infantry boards it (their spacings keep them this far apart at least) */
export const BOARD_REACH = STATS.transport.spacing + STATS.infantry.spacing + 2;

function spawn(side: Side, kinds: UnitKind[], firstId: number): Unit[] {
  const perKind = new Map<UnitKind, number>();
  return kinds.map((kind, slot) => {
    const index = perKind.get(kind) ?? 0;
    perKind.set(kind, index + 1);
    const count = kinds.filter((other) => other === kind).length;
    // each kind on its own row, centred, with room for each; infantry right in front of the transports (they can board at once)
    const spacing = kind === "infantry" ? 4.5 : 12;
    const x = FIELD / 2 + (index - (count - 1) / 2) * spacing;
    const z = side === "blue" ? START_Z[kind] : FIELD - START_Z[kind];
    return {
      id: firstId + slot,
      side,
      kind,
      slot,
      x,
      z,
      px: x,
      pz: z,
      hp: STATS[kind].hp,
      reload: 0,
      aboard: -1,
      alive: true,
      mx: 0,
      mz: 0,
      moved: 0,
      reward: 0,
      detour: 0,
      detourX: 0,
      detourZ: 0,
    };
  });
}

export function createWorld(options: WorldOptions): World {
  const map = makeMap(options.mapSeed);
  const blue = spawn("blue", rosterKinds(options.blue), 0);
  const red = options.red ? spawn("red", rosterKinds(options.red), blue.length) : [];
  const count = blue.length + red.length;
  const world: World = {
    map,
    zones: map.zones.map((zone) => ({ ...zone, owner: null, progress: 0 })),
    units: [...blue, ...red],
    time: 0,
    duration: options.duration,
    score: { blue: 0, red: 0 },
    shots: [],
    rewards: options.rewards,
    over: false,
    random: seededRandom((options.seed ?? options.mapSeed) * 31 + 7),
    fog: options.fog ?? true,
    seen: { blue: new Uint8Array(count), red: new Uint8Array(count) },
    sight: new Uint16Array(count),
  };
  updateSight(world);
  return world;
}

export const enemyOf = (side: Side): Side => (side === "blue" ? "red" : "blue");
export const onField = (unit: Unit) => unit.alive && unit.aboard < 0;
const distance = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz);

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

function seatsTaken(world: World, transport: Unit): number {
  let taken = 0;
  for (const unit of world.units) if (unit.alive && unit.aboard === transport.id) taken += 1;
  return taken;
}

/** The nearest friendly transport with a free seat within `reach` metres, or null. */
export function freeTransport(world: World, unit: Unit, reach: number): Unit | null {
  let best: Unit | null = null;
  let bestD = reach;
  for (const other of world.units) {
    if (other.kind !== "transport" || other.side !== unit.side || !other.alive) continue;
    const d = distance(unit.x, unit.z, other.x, other.z);
    if (d <= bestD && seatsTaken(world, other) < STATS.transport.seats) {
      best = other;
      bestD = d;
    }
  }
  return best;
}

function move(world: World, unit: Unit, action: Action) {
  const stats = STATS[unit.kind];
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
  const clamp = (value: number) => Math.min(FIELD - 1, Math.max(1, value));
  const nx = clamp(unit.x + mx * stats.speed * DT);
  const nz = clamp(unit.z + mz * stats.speed * DT);
  const [fromX, fromZ] = [unit.x, unit.z];
  if (stats.air || !insideBuilding(world.map, nx, nz, stats.radius)) {
    unit.x = nx;
    unit.z = nz;
  } else if (!insideBuilding(world.map, nx, unit.z, stats.radius)) unit.x = nx;
  else if (!insideBuilding(world.map, unit.x, nz, stats.radius)) unit.z = nz;
  unit.moved = distance(fromX, fromZ, unit.x, unit.z);
}

/** Moves a unit by (dx, dz) if it may stand there (on the field; out of buildings, on the ground). */
function shove(world: World, unit: Unit, dx: number, dz: number) {
  const x = Math.min(FIELD - 1, Math.max(1, unit.x + dx));
  const z = Math.min(FIELD - 1, Math.max(1, unit.z + dz));
  if (!STATS[unit.kind].air && insideBuilding(world.map, x, z, STATS[unit.kind].radius)) return;
  unit.x = x;
  unit.z = z;
}

/**
 * No two units in one spot (#469: helicopters were drawn on top of each other): any two of the same layer (on the
 * ground, or in the air) closer than their spacings are pushed apart, half each, friend or foe. Once a step.
 */
function separate(world: World) {
  const { units } = world;
  for (let a = 0; a < units.length; a += 1) {
    const one = units[a]!;
    if (!onField(one)) continue;
    for (let b = a + 1; b < units.length; b += 1) {
      const other = units[b]!;
      if (!onField(other) || STATS[one.kind].air !== STATS[other.kind].air) continue;
      const room = STATS[one.kind].spacing + STATS[other.kind].spacing;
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
  if (unit.kind !== "infantry") return;
  if (unit.aboard >= 0) {
    const transport = world.units[unit.aboard]!;
    if (!transport.alive || action.ride <= 0) {
      unit.aboard = -1;
      // off at the back of the transport, out of any wall
      const ox = transport.x + (unit.slot % 2 ? 2.5 : -2.5);
      if (!insideBuilding(world.map, ox, transport.z, STATS.infantry.radius)) unit.x = ox;
    }
    return;
  }
  if (action.ride > 0) {
    const transport = freeTransport(world, unit, BOARD_REACH);
    if (transport) unit.aboard = transport.id;
  }
}

/** Infantry next to a building is in cover. */
const inCover = (world: World, unit: Unit) =>
  unit.kind === "infantry" &&
  world.map.buildings.some((building) => {
    const [px, pz] = closestPoint(building, unit.x, unit.z);
    return distance(px, pz, unit.x, unit.z) <= 2.5;
  });

function hitFactor(world: World, attacker: UnitKind, target: Unit): number {
  let factor = 1;
  if (attacker === "infantry" && STATS[target.kind].armored) factor *= RIFLE_VS_ARMOR;
  if (inCover(world, target)) factor *= COVER;
  return factor;
}

/**
 * Who sees whom now. An enemy on the field is in a unit's sight when it's within the unit's sight (infantry next to a
 * building: within SEEN_IN_COVER at most) and no building stands between them (unless one of the two flies).
 * `world.sight[id]`: how many enemies that unit sees itself (fog or not). Under fog of war a side sees what any of its
 * units sees (`world.seen`); without fog, everyone sees everything.
 */
export function updateSight(world: World) {
  world.sight.fill(0);
  for (const side of ["blue", "red"] as const) {
    const seen = world.seen[side];
    for (const unit of world.units) seen[unit.id] = !world.fog || unit.side === side ? 1 : 0;
  }
  for (const target of world.units) {
    if (!onField(target)) continue;
    const hidden = inCover(world, target);
    for (const spotter of world.units) {
      if (spotter.side === target.side || !onField(spotter)) continue;
      const reach = hidden ? Math.min(STATS[spotter.kind].sight, SEEN_IN_COVER) : STATS[spotter.kind].sight;
      if (distance(spotter.x, spotter.z, target.x, target.z) > reach) continue;
      if (!STATS[spotter.kind].air && !STATS[target.kind].air && lineBlocked(world.map, spotter.x, spotter.z, target.x, target.z)) continue;
      world.sight[spotter.id] = world.sight[spotter.id]! + 1;
      world.seen[spotter.side][target.id] = 1;
    }
  }
}

/** Whether `side` sees `unit` now (fog of war). */
export const sees = (world: World, side: Side, unit: Unit) => world.seen[side][unit.id] === 1;

/** Who `unit` would fire at now: the nearest enemy its side sees, on the field, that it can reach and hit, or null. */
export function pickTarget(world: World, unit: Unit): Unit | null {
  const stats = STATS[unit.kind];
  let best: Unit | null = null;
  let bestD = stats.range;
  for (const other of world.units) {
    if (other.side === unit.side || !onField(other) || !sees(world, unit.side, other)) continue;
    const targetAir = STATS[other.kind].air;
    if (targetAir && !stats.antiAir) continue;
    const d = distance(unit.x, unit.z, other.x, other.z);
    if (d > bestD || d < stats.minRange) continue;
    // artillery fires over buildings; anything in the air sees and is seen over them
    if (unit.kind !== "artillery" && !stats.air && !targetAir && lineBlocked(world.map, unit.x, unit.z, other.x, other.z)) continue;
    best = other;
    bestD = d;
  }
  return best;
}

function fire(world: World, damage: Float64Array) {
  for (const unit of world.units) {
    if (!onField(unit)) continue;
    unit.reload = Math.max(0, unit.reload - DT);
    if (unit.reload > 0) continue;
    const stats = STATS[unit.kind];
    // artillery fires only standing still
    if (unit.kind === "artillery" && unit.moved > 0.2) continue;
    const target = pickTarget(world, unit);
    if (!target) continue;
    unit.reload = stats.reload;
    const targetAir = STATS[target.kind].air;
    let toX = target.x;
    let toZ = target.z;
    if (stats.splash > 0) {
      // a shell lands near where it aimed and hurts everyone on the ground around it
      // the farther, the wider it falls: 1.5 m off at point blank, 6 m at the longest range
      const scatter = 1.5 + 4.5 * (distance(unit.x, unit.z, target.x, target.z) / stats.range);
      toX += gaussian(world.random) * scatter;
      toZ += gaussian(world.random) * scatter;
      for (const other of world.units) {
        if (!onField(other) || STATS[other.kind].air) continue;
        const d = distance(toX, toZ, other.x, other.z);
        if (d >= stats.splash) continue;
        const dealt = stats.damage * (1 - d / stats.splash) * hitFactor(world, unit.kind, other);
        damage[other.id] += dealt;
        unit.reward += (world.rewards.damage * (other.side === unit.side ? -dealt : Math.min(dealt, other.hp))) / 100;
      }
    } else {
      const dealt = stats.damage * hitFactor(world, unit.kind, target);
      damage[target.id] += dealt;
      unit.reward += (world.rewards.damage * Math.min(dealt, target.hp)) / 100;
    }
    world.shots.push({ side: unit.side, kind: unit.kind, shooter: unit.id, fromX: unit.x, fromZ: unit.z, toX, toZ, splash: stats.splash, fromAir: stats.air, toAir: targetAir });
  }
}

function capture(world: World) {
  for (const zone of world.zones) {
    let blue = 0;
    let red = 0;
    for (const unit of world.units) {
      if (!onField(unit) || !STATS[unit.kind].captures || !inZone(zone, unit.x, unit.z)) continue;
      if (unit.side === "blue") blue += 1;
      else red += 1;
    }
    if ((blue > 0) === (red > 0)) continue;
    const before = zone.owner;
    zone.progress = Math.min(1, Math.max(-1, zone.progress + ((blue > 0 ? 1 : -1) * DT) / CAPTURE_S));
    if (zone.progress >= 1) zone.owner = "blue";
    else if (zone.progress <= -1) zone.owner = "red";
    else if ((zone.owner === "blue" && zone.progress <= 0) || (zone.owner === "red" && zone.progress >= 0)) zone.owner = null;
    if (zone.owner && zone.owner !== before) {
      for (const unit of world.units) if (onField(unit) && unit.side === zone.owner && inZone(zone, unit.x, unit.z)) unit.reward += world.rewards.capture;
    }
  }
}

/** One step: `actions[i]` drives `world.units[i]` (a dead unit's is ignored). */
export function step(world: World, actions: Action[]) {
  if (world.over) return;
  world.shots = [];
  world.time += DT;
  const w = world.rewards;
  const units = world.units;
  // where each one heads, measured before anyone moves (so a zone turning doesn't count as getting closer)
  const before = units.map((unit) => {
    const zone = targetZone(world, unit.side, unit.x, unit.z);
    return { zone, d: distance(unit.x, unit.z, zone.x, zone.z) };
  });
  for (const unit of units) {
    unit.px = unit.x;
    unit.pz = unit.z;
  }
  for (const unit of units) if (onField(unit)) move(world, unit, actions[unit.id] ?? { mx: 0, mz: 0, ride: 0 });
  for (const unit of units) if (unit.alive) ride(world, unit, actions[unit.id] ?? { mx: 0, mz: 0, ride: 0 });
  separate(world);
  // passengers go where their transport went
  for (const unit of units) {
    if (!unit.alive || unit.aboard < 0) continue;
    const transport = units[unit.aboard]!;
    unit.x = transport.x;
    unit.z = transport.z;
  }

  updateSight(world);
  const damage = new Float64Array(units.length);
  fire(world, damage);
  for (const unit of units) {
    if (!unit.alive || damage[unit.id] === 0) continue;
    unit.hp -= damage[unit.id]!;
    if (unit.hp > 0) continue;
    unit.alive = false;
    unit.reward += w.death;
    if (unit.kind !== "transport") continue;
    // a transport lost: its passengers get out hurt
    for (const passenger of units) {
      if (!passenger.alive || passenger.aboard !== unit.id) continue;
      passenger.aboard = -1;
      passenger.hp -= STATS.infantry.hp / 2;
      if (passenger.hp <= 0) {
        passenger.alive = false;
        passenger.reward += w.death;
      }
    }
  }

  capture(world);
  for (const zone of world.zones) if (zone.owner) world.score[zone.owner] += DT;

  // (the dead don't move or stand in zones: nothing more comes to them)
  units.forEach((unit, index) => {
    const { zone, d } = before[index]!;
    const closer = d - distance(unit.x, unit.z, zone.x, zone.z);
    unit.reward += w.approach * closer;
    if (unit.aboard >= 0) units[unit.aboard]!.reward += w.carry * closer;
    if (onField(unit) && world.zones.some((each) => inZone(each, unit.x, unit.z))) unit.reward += w.hold * DT;
    if (onField(unit)) {
      const enemies = world.sight[unit.id]!;
      if (enemies === 1) unit.reward += w.seeOne * DT;
      else if (enemies > 1) unit.reward += w.seeMany * (enemies - 1) * DT;
      if (unit.kind === "artillery" && w.steady !== 0 && unit.moved <= 0.2 && pickTarget(world, unit)) unit.reward += w.steady * DT;
    }
  });

  const blueLeft = units.some((unit) => unit.side === "blue" && unit.alive);
  if (world.time >= world.duration - 1e-9 || !blueLeft) world.over = true;
}

export interface BattleResult {
  score: Record<Side, number>;
  /** zones each side holds at the end */
  zones: Record<Side, number>;
  alive: Record<Side, number>;
  /** blue's units' rewards, by slot */
  rewards: number[];
  time: number;
}

export function result(world: World): BattleResult {
  const count = (side: Side) => world.units.filter((unit) => unit.side === side && unit.alive).length;
  return {
    score: { ...world.score },
    zones: { blue: world.zones.filter((zone) => zone.owner === "blue").length, red: world.zones.filter((zone) => zone.owner === "red").length },
    alive: { blue: count("blue"), red: count("red") },
    rewards: world.units.filter((unit) => unit.side === "blue").map((unit) => unit.reward),
    time: world.time,
  };
}
