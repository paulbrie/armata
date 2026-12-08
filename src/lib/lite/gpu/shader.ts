import { CAPTURE_S, COVER, FLIGHT_HEIGHT, KINDS } from "../units";
import { ECONOMY } from "../economy";
import { START_Z } from "../sim";
import { FIELD, HEIGHT_CELL, HEIGHT_POINTS } from "../map";
import { CELL, CELLS } from "../nav";
import { BOARD_REACH, DT } from "../sim";
import { COMMAND_STEPS } from "../commander";
import { INPUTS, OUTPUTS } from "../brain";
import { COMMANDER_NET, SCRIPTED_ANSWER } from "../commander";
import {
  BIG,
  DAMAGE_AT,
  DAMAGE_SCALE,
  F,
  F_STRIDE,
  FLIGHTS_AT,
  FLIGHTS_PER_UNIT,
  H,
  HITS_AT,
  KNOWN_AT,
  M,
  M_STRIDE,
  MAP,
  MAP_STRIDE,
  MARKS_STRIDE,
  MAX_HIDDEN,
  MAX_UNITS,
  RNG_AT,
  SEEN_AT,
  STATE_STRIDE,
  U,
  U_STRIDE,
  UNITS_AT,
  VIEW_AT,
  W,
  W_STRIDE,
  WEAPONS_AT,
} from "./layout";

/**
 * #470, the lite battle as a WebGPU compute shader: the twin of `sim.ts` (with `brain.ts`' and `commander.ts`'
 * networks, `scripted.ts`' rules and `nav.ts`' way), one workgroup per battle, one thread per unit, `run.steps` steps per
 * dispatch. Each step runs the simulator's phases in its order, a barrier between them; what must happen in order
 * (boarding, pushing apart, deaths, zones) one thread does, as the CPU does. What differs from the CPU: f32, and a
 * random stream per unit instead of one per battle: the same rules, not the same dice.
 * Keep it in step with `sim.ts`: a rule changed there is changed here.
 */

const f = (value: number) => (Number.isInteger(value) && Math.abs(value) < 1e15 ? `${value}.0` : `${value}`);
const u = (value: number) => `${value}u`;

export function shaderSource(): string {
  const infantry = KINDS.indexOf("infantry");
  const artillery = KINDS.indexOf("artillery");
  const helicopter = KINDS.indexOf("helicopter");
  return /* wgsl */ `
struct Run { battles: u32, hidden: u32, steps: u32, maps: u32 }
@group(0) @binding(0) var<uniform> run: Run;
@group(0) @binding(1) var<storage, read> data: array<f32>;
@group(0) @binding(2) var<storage, read_write> state: array<f32>;
@group(0) @binding(3) var<storage, read_write> marks: array<atomic<u32>>;

const MAX_UNITS = ${u(MAX_UNITS)};
const FLIGHTS = ${u(FLIGHTS_PER_UNIT)};
const DT = ${f(DT)};
const FIELD = ${f(FIELD)};
const HCELL = ${f(HEIGHT_CELL)};
const HPOINTS = ${u(HEIGHT_POINTS)};
const CELL = ${f(CELL)};
const CELLS = ${u(CELLS)};
const BIG = ${f(BIG)};
const PI = 3.14159265358979;
const FLIGHT_HEIGHT = ${f(FLIGHT_HEIGHT)};
const COVER = ${f(COVER)};
const CAPTURE_S = ${f(CAPTURE_S)};
const BOARD_REACH = ${f(BOARD_REACH)};
const COMMAND_STEPS = ${u(COMMAND_STEPS)};
const INPUTS = ${u(INPUTS)};
const OUTPUTS = ${u(OUTPUTS)};
const C_INPUTS = ${u(COMMANDER_NET.inputs)};
const C_OUTPUTS = ${u(COMMANDER_NET.outputs)};
const KINDS = ${u(KINDS.length)};
const INFANTRY = ${f(infantry)};
const ARTILLERY = ${f(artillery)};
const HELICOPTER = ${f(helicopter)};

// state: a battle's header, units, flights, hits
const STATE_STRIDE = ${u(STATE_STRIDE)};
const UNITS_AT = ${u(UNITS_AT)};
const U_STRIDE = ${u(U_STRIDE)};
const FLIGHTS_AT = ${u(FLIGHTS_AT)};
const F_STRIDE = ${u(F_STRIDE)};
const HITS_AT = ${u(HITS_AT)};
// marks
const MARKS_STRIDE = ${u(MARKS_STRIDE)};
const VIEW_AT = ${u(VIEW_AT)};
const SEEN_AT = ${u(SEEN_AT)};
const DAMAGE_AT = ${u(DAMAGE_AT)};
const RNG_AT = ${u(RNG_AT)};
const DAMAGE_SCALE = ${f(DAMAGE_SCALE)};
const KNOWN_AT = ${u(KNOWN_AT)};
// the economy (economy.ts: Armata's skirmish rules)
const CREDITS_PER_MINUTE = ${f(ECONOMY.creditsPerMinute)};
const MAX_FIELDED = ${f(ECONOMY.maxUnits)};
const TAPER_FROM = ${f(ECONOMY.upkeep.taperFrom)};
const TAPER_TO = ${f(ECONOMY.upkeep.taperTo)};
const TAPER_FLOOR = ${f(ECONOMY.upkeep.floor)};
const CATCH_BELOW = ${f(ECONOMY.catchUp.below)};
const CATCH_FULL = ${f(ECONOMY.catchUp.fullAt)};
const CATCH_BONUS = ${f(ECONOMY.catchUp.bonus)};
const KILL_SHARE = ${f(ECONOMY.killShare)};
const START_Z = array<f32, 5>(${KINDS.map((kind) => f(START_Z[kind])).join(", ")});
// data
const M_STRIDE = ${u(M_STRIDE)};
const WEAPONS_AT = ${u(WEAPONS_AT)};
const W_STRIDE = ${u(W_STRIDE)};
const MAP_STRIDE = ${u(MAP_STRIDE)};

var<private> B: u32;
var<private> K: u32;
var<private> MAPB: u32;
var<private> N: u32;
var<private> ME: u32;

// —— access ——
fn hd(field: u32) -> f32 { return state[B + field]; }
fn set_hd(field: u32, value: f32) { state[B + field] = value; }
fn un(i: u32, field: u32) -> f32 { return state[B + UNITS_AT + i * U_STRIDE + field]; }
fn set_un(i: u32, field: u32, value: f32) { state[B + UNITS_AT + i * U_STRIDE + field] = value; }
fn mach(i: u32, field: u32) -> f32 { return data[u32(un(i, ${u(U.machine)})) * M_STRIDE + field]; }
fn wp(w: u32, field: u32) -> f32 { return data[WEAPONS_AT + w * W_STRIDE + field]; }
fn weapon_of(i: u32, k: u32) -> u32 { return u32(mach(i, ${u(M.weapon0)} + k)); }
fn weapons_of(i: u32) -> u32 { return u32(mach(i, ${u(M.weapons)})); }
fn alive(i: u32) -> bool { return un(i, ${u(U.alive)}) > 0.5; }
fn is_reserve(i: u32) -> bool { return un(i, ${u(U.reserve)}) > 0.5; }
fn on_field(i: u32) -> bool { return alive(i) && un(i, ${u(U.aboard)}) < 0.0; }
fn is_air(i: u32) -> bool { return mach(i, ${u(M.air)}) > 0.5; }
fn side_of(i: u32) -> u32 { return u32(un(i, ${u(U.side)})); }
fn kind_of(i: u32) -> f32 { return un(i, ${u(U.kind)}); }
fn ux(i: u32) -> f32 { return un(i, ${u(U.x)}); }
fn uz(i: u32) -> f32 { return un(i, ${u(U.z)}); }
fn reward_weight(k: u32) -> f32 { return hd(${u(H.rewards)} + k); }
fn dist(ax: f32, az: f32, bx: f32, bz: f32) -> f32 { return length(vec2f(ax - bx, az - bz)); }
fn mk(index: u32) -> u32 { return atomicLoad(&marks[K + index]); }
fn set_mk(index: u32, value: u32) { atomicStore(&marks[K + index], value); }
/** 2 whole, 1 hull down, 0 nothing (bit 4: it counts as seen, \`counted\`) */
fn view_of(s: u32, t: u32) -> u32 { return mk(VIEW_AT + s * MAX_UNITS + t) & 3u; }
fn sees(side: u32, i: u32) -> bool { return mk(SEEN_AT + side * MAX_UNITS + i) == 1u; }
fn flight(i: u32, slot: u32, field: u32) -> f32 { return state[B + FLIGHTS_AT + (i * FLIGHTS + slot) * F_STRIDE + field]; }
fn set_flight(i: u32, slot: u32, field: u32, value: f32) { state[B + FLIGHTS_AT + (i * FLIGHTS + slot) * F_STRIDE + field] = value; }
fn hits(s: u32, t: u32) -> f32 { return state[B + HITS_AT + s * MAX_UNITS + t]; }
fn set_hits(s: u32, t: u32, value: f32) { state[B + HITS_AT + s * MAX_UNITS + t] = value; }
fn order_zone(i: u32) -> u32 { return min(2u, u32(max(0.0, hd(${u(H.orders)} + side_of(i) * 10u + u32(kind_of(i)) * 2u)))); }
fn order_stance(i: u32) -> f32 { return hd(${u(H.orders)} + side_of(i) * 10u + u32(kind_of(i)) * 2u + 1u); }
fn offence(i: u32) -> f32 { return 1.0 + order_stance(i) / 2.0; }
fn caution(i: u32) -> f32 { return 1.0 - order_stance(i) / 2.0; }
fn zone_x(z: u32) -> f32 { return data[MAPB + ${u(MAP.zones)} + z * 3u]; }
fn zone_z(z: u32) -> f32 { return data[MAPB + ${u(MAP.zones)} + z * 3u + 1u]; }
fn zone_r(z: u32) -> f32 { return data[MAPB + ${u(MAP.zones)} + z * 3u + 2u]; }

// —— dice: mulberry32, a stream per unit ——
fn rnd() -> f32 {
  let index = K + RNG_AT + ME;
  let a = atomicLoad(&marks[index]) + 0x6d2b79f5u;
  atomicStore(&marks[index], a);
  var t = a;
  t = (t ^ (t >> 15u)) * (t | 1u);
  t = t ^ (t + (t ^ (t >> 7u)) * (t | 61u));
  return min(f32(t ^ (t >> 14u)) / 4294967296.0, 0.99999994);
}
fn gaussian() -> f32 {
  let a = 1.0 - rnd();
  let b = rnd();
  return sqrt(-2.0 * log(a)) * cos(2.0 * PI * b);
}

// —— the ground (map.ts) ——
fn height_at(x: f32, z: f32) -> f32 {
  let gx = clamp(x / HCELL, 0.0, f32(HPOINTS) - 1.000001);
  let gz = clamp(z / HCELL, 0.0, f32(HPOINTS) - 1.000001);
  let i = u32(floor(gx));
  let j = u32(floor(gz));
  let tx = gx - f32(i);
  let tz = gz - f32(j);
  let row = MAPB + j * HPOINTS;
  let top = data[row + i] * (1.0 - tx) + data[row + i + 1u] * tx;
  let bottom = data[row + HPOINTS + i] * (1.0 - tx) + data[row + HPOINTS + i + 1u] * tx;
  return top * (1.0 - tz) + bottom * tz;
}
fn building(b: u32, field: u32) -> f32 { return data[MAPB + ${u(MAP.buildings)} + b * 6u + field]; }
fn building_count() -> u32 { return u32(data[MAPB + ${u(MAP.buildingCount)}]); }
fn inside_building(x: f32, z: f32, pad: f32) -> bool {
  for (var b = 0u; b < building_count(); b++) {
    if (x > building(b, 0u) - pad && x < building(b, 2u) + pad && z > building(b, 1u) - pad && z < building(b, 3u) + pad) { return true; }
  }
  return false;
}
/** the slab test: where the segment crosses block b, as (enter, leave), or enter >= leave */
fn crossing(b: u32, x0: f32, z0: f32, dx: f32, dz: f32) -> vec2f {
  var enter = 0.0;
  var leave = 1.0;
  if (abs(dx) < 1e-9) {
    if (x0 <= building(b, 0u) || x0 >= building(b, 2u)) { return vec2f(1.0, 0.0); }
  } else {
    var t0 = (building(b, 0u) - x0) / dx;
    var t1 = (building(b, 2u) - x0) / dx;
    if (t0 > t1) { let s = t0; t0 = t1; t1 = s; }
    enter = max(enter, t0);
    leave = min(leave, t1);
    if (enter >= leave) { return vec2f(1.0, 0.0); }
  }
  if (abs(dz) < 1e-9) {
    if (z0 <= building(b, 1u) || z0 >= building(b, 3u)) { return vec2f(1.0, 0.0); }
  } else {
    var t0 = (building(b, 1u) - z0) / dz;
    var t1 = (building(b, 3u) - z0) / dz;
    if (t0 > t1) { let s = t0; t0 = t1; t1 = s; }
    enter = max(enter, t0);
    leave = min(leave, t1);
  }
  return vec2f(enter, leave);
}
fn line_blocked(x0: f32, z0: f32, x1: f32, z1: f32) -> bool {
  for (var b = 0u; b < building_count(); b++) {
    let span = crossing(b, x0, z0, x1 - x0, z1 - z0);
    if (span.x < span.y) { return true; }
  }
  return false;
}
fn sight_blocked(x0: f32, z0: f32, y0: f32, x1: f32, z1: f32, y1: f32) -> bool {
  let dx = x1 - x0;
  let dz = z1 - z0;
  let dy = y1 - y0;
  for (var b = 0u; b < building_count(); b++) {
    let span = crossing(b, x0, z0, dx, dz);
    if (span.x < span.y && min(y0 + dy * span.x, y0 + dy * span.y) < building(b, 5u) + building(b, 4u)) { return true; }
  }
  let steps = u32(floor(length(vec2f(dx, dz)) / 20.0));
  for (var k = 1u; k < steps; k++) {
    let t = f32(k) / f32(steps);
    if (height_at(x0 + dx * t, z0 + dz * t) > y0 + dy * t) { return true; }
  }
  return false;
}
fn slope(x: f32, z: f32, dx: f32, dz: f32) -> f32 {
  let run = length(vec2f(dx, dz));
  if (run < 1e-9) { return 0.0; }
  return (height_at(x + dx, z + dz) - height_at(x, z)) / run;
}

// —— the way (nav.ts) ——
fn cell_of(v: f32) -> u32 { return u32(clamp(floor(v / CELL), 0.0, f32(CELLS - 1u))); }
fn square_of(x: f32, z: f32) -> u32 { return cell_of(z) * CELLS + cell_of(x); }
fn centre(c: u32) -> f32 { return (f32(c) + 0.5) * CELL; }
fn blocked(cell: u32) -> bool { return data[MAPB + ${u(MAP.blocked)} + cell] > 0.5; }
fn field(zone: u32, cell: u32) -> f32 { return data[MAPB + ${u(MAP.fields)} + zone * CELLS * CELLS + cell]; }
fn passable(cx: i32, cz: i32, dx: i32, dz: i32) -> bool {
  let nx = cx + dx;
  let nz = cz + dz;
  let n = i32(CELLS);
  if (nx < 0 || nz < 0 || nx >= n || nz >= n || blocked(u32(nz * n + nx))) { return false; }
  return dx == 0 || dz == 0 || (!blocked(u32(cz * n + nx)) && !blocked(u32(nz * n + cx)));
}
const NEIGHBOURS = array<vec2i, 8>(vec2i(1, 0), vec2i(-1, 0), vec2i(0, 1), vec2i(0, -1), vec2i(1, 1), vec2i(1, -1), vec2i(-1, 1), vec2i(-1, -1));
fn standing(zone: u32, x: f32, z: f32) -> u32 {
  let here = square_of(x, z);
  if (field(zone, here) < BIG * 0.5) { return here; }
  let cx = i32(here % CELLS);
  let cz = i32(here / CELLS);
  var best = here;
  var best_d = BIG * 2.0;
  for (var dz = -2; dz <= 2; dz++) {
    for (var dx = -2; dx <= 2; dx++) {
      let nx = cx + dx;
      let nz = cz + dz;
      if (nx < 0 || nz < 0 || nx >= i32(CELLS) || nz >= i32(CELLS)) { continue; }
      let cell = u32(nz) * CELLS + u32(nx);
      let d = field(zone, cell) + dist(centre(u32(nx)), centre(u32(nz)), x, z);
      if (d < best_d) { best = cell; best_d = d; }
    }
  }
  return best;
}
fn downhill(zone: u32, cell: u32) -> i32 {
  let cx = i32(cell % CELLS);
  let cz = i32(cell / CELLS);
  var best = -1;
  var best_d = field(zone, cell);
  for (var k = 0u; k < 8u; k++) {
    let d = NEIGHBOURS[k];
    if (!passable(cx, cz, d.x, d.y)) { continue; }
    let next = u32((cz + d.y) * i32(CELLS) + cx + d.x);
    if (field(zone, next) < best_d) { best = i32(next); best_d = field(zone, next); }
  }
  return best;
}
fn near_wall(x: f32, z: f32, gx: f32, gz: f32) -> bool {
  let d = dist(x, z, gx, gz);
  let steps = u32(ceil(d / (CELL / 2.0)));
  for (var i = 1u; i < steps; i++) {
    let t = f32(i) / f32(steps);
    if (blocked(square_of(x + (gx - x) * t, z + (gz - z) * t))) { return true; }
  }
  return false;
}
fn aim_of(zone: u32, cell: u32) -> i32 {
  let x = centre(cell % CELLS);
  let z = centre(cell / CELLS);
  let gx = zone_x(zone);
  let gz = zone_z(zone);
  var aim = -1;
  let direct = dist(gx, gz, x, z);
  if (line_blocked(x, z, gx, gz) || near_wall(x, z, gx, gz) || field(zone, cell) > direct * 1.15 + CELL) {
    var at = cell;
    for (var ahead = 0u; ahead < 4u; ahead++) {
      let next = downhill(zone, at);
      if (next < 0) { break; }
      if (aim >= 0 && line_blocked(x, z, centre(u32(next) % CELLS), centre(u32(next) / CELLS))) { break; }
      aim = next;
      at = u32(next);
    }
  }
  return aim;
}
/** (dx, dz, distance): the way from (x, z) to (gx, gz), straight */
fn straight(x: f32, z: f32, gx: f32, gz: f32) -> vec3f {
  let d = dist(x, z, gx, gz);
  if (d < 0.5) { return vec3f(0.0, 0.0, d); }
  return vec3f((gx - x) / d, (gz - z) / d, d);
}
/** the way on the ground from (x, z) to a zone */
fn way_to(zone: u32, x: f32, z: f32) -> vec3f {
  let gx = zone_x(zone);
  let gz = zone_z(zone);
  let cell = standing(zone, x, z);
  if (field(zone, cell) >= BIG * 0.5) { return straight(x, z, gx, gz); }
  let aim = aim_of(zone, cell);
  if (aim < 0) { return straight(x, z, gx, gz); }
  let ax = centre(u32(aim) % CELLS);
  let az = centre(u32(aim) / CELLS);
  let d = dist(ax, az, x, z);
  if (d < 1e-6) { return straight(x, z, gx, gz); }
  return vec3f((ax - x) / d, (az - z) / d, field(zone, u32(aim)) + d);
}
/** a unit's way to a zone: on the ground the simulator's, in the air straight */
fn way_for(i: u32, zone: u32) -> vec3f {
  if (is_air(i)) { return straight(ux(i), uz(i), zone_x(zone), zone_z(zone)); }
  return way_to(zone, ux(i), uz(i));
}
fn way_to_goal(i: u32) -> vec3f { return way_for(i, order_zone(i)); }

// —— units (sim.ts) ——
fn altitude(i: u32) -> f32 { return height_at(ux(i), uz(i)) + select(0.0, FLIGHT_HEIGHT, is_air(i)); }
fn in_cover(i: u32) -> bool {
  if (kind_of(i) != INFANTRY) { return false; }
  let x = ux(i);
  let z = uz(i);
  for (var b = 0u; b < building_count(); b++) {
    let px = clamp(x, building(b, 0u), building(b, 2u));
    let pz = clamp(z, building(b, 1u), building(b, 3u));
    if (dist(px, pz, x, z) <= 6.0) { return true; }
  }
  return false;
}
fn target_zone(side: u32, x: f32, z: f32) -> u32 {
  var best = -1;
  var best_any = 0u;
  for (var zone = 0u; zone < 3u; zone++) {
    let d = dist(x, z, zone_x(zone), zone_z(zone));
    if (d < dist(x, z, zone_x(best_any), zone_z(best_any))) { best_any = zone; }
    let owner = u32(hd(${u(H.zones)} + zone * 2u));
    if (owner != side + 1u && (best < 0 || d < dist(x, z, zone_x(u32(best)), zone_z(u32(best))))) { best = i32(zone); }
  }
  if (best < 0) { return best_any; }
  return u32(best);
}
fn seats_taken(t: u32) -> u32 {
  var taken = 0u;
  for (var i = 0u; i < N; i++) { if (alive(i) && un(i, ${u(U.aboard)}) == f32(t)) { taken++; } }
  return taken;
}
fn free_transport(i: u32, reach: f32) -> i32 {
  var best = -1;
  var best_d = reach;
  for (var o = 0u; o < N; o++) {
    if (mach(o, ${u(M.seats)}) <= 0.0 || o == i || side_of(o) != side_of(i) || !on_field(o)) { continue; }
    let d = dist(ux(i), uz(i), ux(o), uz(o));
    if (d <= best_d && f32(seats_taken(o)) < mach(o, ${u(M.seats)})) { best = i32(o); best_d = d; }
  }
  return best;
}
fn slope_factor(grade: f32) -> f32 { return max(0.3, 1.0 - 1.5 * max(0.0, grade)); }
fn move_unit(i: u32) {
  let holds = un(i, ${u(U.actHold)}) > 0.0;
  var mx = select(un(i, ${u(U.actMx)}), 0.0, holds);
  var mz = select(un(i, ${u(U.actMz)}), 0.0, holds);
  let l = length(vec2f(mx, mz));
  if (l > 1.0) { mx /= l; mz /= l; }
  set_un(i, ${u(U.mx)}, mx);
  set_un(i, ${u(U.mz)}, mz);
  var reach = mach(i, ${u(M.speed)}) * DT;
  if (!is_air(i) && (mx != 0.0 || mz != 0.0)) { reach *= slope_factor(slope(ux(i), uz(i), mx * reach, mz * reach)); }
  let nx = clamp(ux(i) + mx * reach, 1.0, FIELD - 1.0);
  let nz = clamp(uz(i) + mz * reach, 1.0, FIELD - 1.0);
  let fx = ux(i);
  let fz = uz(i);
  let radius = mach(i, ${u(M.radius)});
  if (is_air(i) || !inside_building(nx, nz, radius)) { set_un(i, ${u(U.x)}, nx); set_un(i, ${u(U.z)}, nz); }
  else if (!inside_building(nx, fz, radius)) { set_un(i, ${u(U.x)}, nx); }
  else if (!inside_building(fx, nz, radius)) { set_un(i, ${u(U.z)}, nz); }
  let moved = dist(fx, fz, ux(i), uz(i));
  set_un(i, ${u(U.moved)}, moved);
  if (moved > 0.05) { set_un(i, ${u(U.heading)}, atan2(ux(i) - fx, uz(i) - fz)); }
}
fn shove(i: u32, dx: f32, dz: f32) {
  let x = clamp(ux(i) + dx, 1.0, FIELD - 1.0);
  let z = clamp(uz(i) + dz, 1.0, FIELD - 1.0);
  if (!is_air(i) && inside_building(x, z, mach(i, ${u(M.radius)}))) { return; }
  set_un(i, ${u(U.x)}, x);
  set_un(i, ${u(U.z)}, z);
}
fn separate() {
  for (var a = 0u; a < N; a++) {
    if (!on_field(a)) { continue; }
    for (var b = a + 1u; b < N; b++) {
      if (!on_field(b) || is_air(a) != is_air(b)) { continue; }
      let room = mach(a, ${u(M.spacing)}) + mach(b, ${u(M.spacing)});
      var dx = ux(b) - ux(a);
      var dz = uz(b) - uz(a);
      let d = length(vec2f(dx, dz));
      if (d >= room) { continue; }
      if (d < 1e-6) {
        let angle = f32((a * 7u + b * 13u) % 36u) * PI / 18.0;
        dx = cos(angle);
        dz = sin(angle);
      } else { dx /= d; dz /= d; }
      let half = (room - d) / 2.0;
      shove(a, -dx * half, -dz * half);
      shove(b, dx * half, dz * half);
    }
  }
}
fn ride_all() {
  for (var i = 0u; i < N; i++) {
    if (!alive(i) || mach(i, ${u(M.rides)}) < 0.5) { continue; }
    let ride = un(i, ${u(U.actRide)});
    let aboard = un(i, ${u(U.aboard)});
    if (aboard >= 0.0) {
      let t = u32(aboard);
      if (!alive(t) || ride <= 0.0) {
        set_un(i, ${u(U.aboard)}, -1.0);
        let back = un(t, ${u(U.heading)}) + PI;
        let ox = ux(t) + sin(back) * 8.0 + select(-4.0, 4.0, (u32(un(i, ${u(U.slot)})) % 2u) == 1u);
        let oz = uz(t) + cos(back) * 8.0;
        if (!inside_building(ox, oz, mach(i, ${u(M.radius)}))) { set_un(i, ${u(U.x)}, ox); set_un(i, ${u(U.z)}, oz); }
      }
      continue;
    }
    if (ride > 0.0) {
      let t = free_transport(i, BOARD_REACH);
      if (t >= 0) { set_un(i, ${u(U.aboard)}, f32(t)); }
    }
  }
}

// —— sight ——
fn line_of_sight(s: u32, t: u32) -> u32 {
  let y0 = altitude(s) + mach(s, ${u(M.eye)});
  let ground = altitude(t);
  let tall = mach(t, ${u(M.height)});
  if (sight_blocked(ux(s), uz(s), y0, ux(t), uz(t), ground + tall)) { return 0u; }
  if (is_air(t)) { return 2u; }
  return select(2u, 1u, sight_blocked(ux(s), uz(s), y0, ux(t), uz(t), ground + tall * 0.4));
}
fn sight_reach(s: u32, t: u32) -> f32 {
  var signature = mach(t, ${u(M.signature)});
  if (in_cover(t)) { signature *= COVER; }
  if (un(t, ${u(U.sinceFired)}) < 10.0) { signature = max(signature, 1.0); }
  return mach(s, ${u(M.sight)}) * signature;
}

// —— fire ——
fn facing(t: u32, x: f32, z: f32) -> u32 {
  let towards = atan2(x - ux(t), z - uz(t));
  var off = abs(towards - un(t, ${u(U.heading)})) % (2.0 * PI);
  if (off > PI) { off = 2.0 * PI - off; }
  if (off < PI / 4.0) { return 0u; }
  if (off > 3.0 * PI / 4.0) { return 2u; }
  return 1u;
}
fn armour_met(t: u32, w: u32, x: f32, z: f32) -> f32 {
  var face: f32;
  if (wp(w, ${u(W.topAttack)}) > 0.5 || wp(w, ${u(W.indirect)}) > 0.5) { face = mach(t, ${u(M.top)}); }
  else { face = mach(t, ${u(M.front)} + facing(t, x, z)); }
  return face * select(1.0, mach(t, ${u(M.heat)}), wp(w, ${u(W.class)}) == 1.0);
}
fn hit_damage(w: u32, armour: f32) -> f32 {
  let damage = wp(w, ${u(W.damage)});
  let pen = wp(w, ${u(W.pen)});
  if (armour <= 0.0) { return damage; }
  if (pen >= armour) { return damage * (0.75 + 0.5 * rnd()); }
  if (wp(w, ${u(W.class)}) == 3.0) { return 0.0; }
  return damage * 0.05 * min(1.0, pen / armour);
}
fn hit_chance(s: u32, t: u32, w: u32, d: f32, view: u32) -> f32 {
  var p = wp(w, ${u(W.accuracy)}) * pow(0.5, d / wp(w, ${u(W.halfRange)}));
  if (wp(w, ${u(W.guidance)}) == 0.0) {
    if (un(s, ${u(U.moved)}) > 0.5) { p *= select(0.3, 0.8, mach(s, ${u(M.stabilized)}) > 0.5); }
    if (un(t, ${u(U.moved)}) > 0.5) { p *= 0.8; }
    if (view == 1u) { p *= 0.5; }
    if (kind_of(t) == INFANTRY) { p *= 0.7; }
    if (is_air(t)) { p *= 0.5; }
  }
  if (in_cover(t)) { p *= COVER; }
  return p;
}
fn can_engage(s: u32, t: u32, w: u32) -> bool {
  if (side_of(t) == side_of(s) || !on_field(t)) { return false; }
  if (is_air(t)) { if (wp(w, ${u(W.air)}) < 0.5) { return false; } }
  else { if (wp(w, ${u(W.ground)}) < 0.5) { return false; } }
  if (wp(w, ${u(W.guidance)}) != 0.0 && kind_of(t) == INFANTRY) { return false; }
  let d = dist(ux(s), uz(s), ux(t), uz(t));
  if (d > wp(w, ${u(W.range)}) || d < wp(w, ${u(W.minRange)})) { return false; }
  if (wp(w, ${u(W.indirect)}) > 0.5) { return sees(side_of(s), t); }
  return view_of(s, t) > 0u;
}
fn expected(s: u32, t: u32, w: u32) -> f32 {
  let d = dist(ux(s), uz(s), ux(t), uz(t));
  let armour = armour_met(t, w, ux(s), uz(s));
  let pen = wp(w, ${u(W.pen)});
  var damage = wp(w, ${u(W.damage)});
  if (armour > 0.0 && pen < armour) { damage = select(damage * 0.05, 0.0, wp(w, ${u(W.class)}) == 3.0); }
  var p = 0.3;
  if (wp(w, ${u(W.indirect)}) < 0.5) { p = hit_chance(s, t, w, d, view_of(s, t)); }
  return p * min(damage, un(t, ${u(U.hp)}));
}
fn best_target(s: u32, w: u32) -> i32 {
  var best = -1;
  var best_value = 0.0;
  for (var t = 0u; t < N; t++) {
    if (!can_engage(s, t, w)) { continue; }
    let value = expected(s, t, w);
    if (value > best_value) { best = i32(t); best_value = value; }
  }
  return best;
}
fn pick_target(s: u32) -> i32 {
  if (!on_field(s)) { return -1; }
  for (var k = 0u; k < weapons_of(s); k++) {
    if (un(s, ${u(U.ammo)} + k) <= 0.0) { continue; }
    let t = best_target(s, weapon_of(s, k));
    if (t >= 0) { return t; }
  }
  return -1;
}
fn wound(s: u32, t: u32, dealt: f32) {
  if (dealt <= 0.0) { return; }
  atomicAdd(&marks[K + DAMAGE_AT + t], u32(round(dealt * DAMAGE_SCALE)));
  if (side_of(t) == side_of(s)) {
    set_un(s, ${u(U.reward)}, un(s, ${u(U.reward)}) - reward_weight(0u) * dealt / 100.0);
  } else {
    set_un(s, ${u(U.reward)}, un(s, ${u(U.reward)}) + reward_weight(0u) * offence(s) * min(dealt, un(t, ${u(U.hp)})) / 100.0);
    set_hits(s, t, hits(s, t) + dealt);
  }
}
fn blast(s: u32, w: u32, x: f32, z: f32, scale: f32) {
  let splash = wp(w, ${u(W.splash)});
  for (var o = 0u; o < N; o++) {
    if (!on_field(o) || is_air(o)) { continue; }
    let d = dist(x, z, ux(o), uz(o));
    if (d >= splash) { continue; }
    let near = 1.0 - d / splash;
    let roof = mach(o, ${u(M.top)});
    var through = 1.0;
    if (roof > 0.0) { through = select(0.03, 0.8, wp(w, ${u(W.pen)}) * select(1.0, 3.0, d < 4.0) >= roof); }
    wound(s, o, wp(w, ${u(W.damage)}) * scale * near * through * select(1.0, COVER, in_cover(o)));
  }
}
/** a shot of ME's weapon k lands: at (x, z) for a shell, on its target for the rest */
fn land(k: u32, aimed: i32, x: f32, z: f32, from_x: f32, from_z: f32) {
  let w = weapon_of(ME, k);
  if (wp(w, ${u(W.indirect)}) > 0.5) { blast(ME, w, x, z, 1.0); return; }
  if (aimed < 0) { return; }
  let t = u32(aimed);
  let guided = wp(w, ${u(W.guidance)}) != 1.0 || (alive(ME) && view_of(ME, t) > 0u);
  if (!on_field(t) || !guided) { return; }
  let d = dist(from_x, from_z, ux(t), uz(t));
  let p = hit_chance(ME, t, w, d, max(1u, view_of(ME, t)));
  if (rnd() < p) {
    wound(ME, t, hit_damage(w, armour_met(t, w, from_x, from_z)));
    if (wp(w, ${u(W.splash)}) > 0.0) { blast(ME, w, ux(t), uz(t), 0.3); }
  }
}
fn shell_flight(d: f32) -> f32 { return 10.0 + d / 150.0; }
fn fire_unit() {
  set_un(ME, ${u(U.sinceFired)}, un(ME, ${u(U.sinceFired)}) + DT);
  for (var k = 0u; k < 3u; k++) { set_un(ME, ${u(U.reload)} + k, max(0.0, un(ME, ${u(U.reload)} + k) - DT)); }
  if (!on_field(ME)) { return; }
  for (var k = 0u; k < weapons_of(ME); k++) {
    let w = weapon_of(ME, k);
    if (un(ME, ${u(U.reload)} + k) > 0.0 || un(ME, ${u(U.ammo)} + k) <= 0.0) { continue; }
    if (wp(w, ${u(W.indirect)}) > 0.5 && un(ME, ${u(U.moved)}) > 0.5) { continue; }
    let aimed = best_target(ME, w);
    if (aimed < 0) { continue; }
    let t = u32(aimed);
    set_un(ME, ${u(U.reload)} + k, wp(w, ${u(W.reload)}));
    set_un(ME, ${u(U.ammo)} + k, un(ME, ${u(U.ammo)} + k) - 1.0);
    set_un(ME, ${u(U.sinceFired)}, 0.0);
    let d = dist(ux(ME), uz(ME), ux(t), uz(t));
    var x = ux(t);
    var z = uz(t);
    var flight_time = select(0.0, d / wp(w, ${u(W.speed)}), wp(w, ${u(W.speed)}) > 0.0);
    if (wp(w, ${u(W.indirect)}) > 0.5) {
      let scatter = 10.0 + d * 0.012;
      x += gaussian() * scatter;
      z += gaussian() * scatter;
      flight_time = shell_flight(d);
    }
    if (flight_time < DT) { land(k, aimed, x, z, ux(ME), uz(ME)); continue; }
    for (var slot = 0u; slot < FLIGHTS; slot++) {
      if (flight(ME, slot, ${u(F.active)}) > 0.5) { continue; }
      set_flight(ME, slot, ${u(F.active)}, 1.0);
      set_flight(ME, slot, ${u(F.weapon)}, f32(k));
      set_flight(ME, slot, ${u(F.target)}, select(f32(t), -1.0, wp(w, ${u(W.indirect)}) > 0.5));
      set_flight(ME, slot, ${u(F.x)}, x);
      set_flight(ME, slot, ${u(F.z)}, z);
      set_flight(ME, slot, ${u(F.fromX)}, ux(ME));
      set_flight(ME, slot, ${u(F.fromZ)}, uz(ME));
      set_flight(ME, slot, ${u(F.launched)}, hd(${u(H.time)}));
      set_flight(ME, slot, ${u(F.arrives)}, hd(${u(H.time)}) + flight_time);
      break;
    }
  }
}
fn land_arrivals() {
  for (var slot = 0u; slot < FLIGHTS; slot++) {
    if (flight(ME, slot, ${u(F.active)}) < 0.5 || flight(ME, slot, ${u(F.arrives)}) > hd(${u(H.time)}) + 1e-4) { continue; }
    set_flight(ME, slot, ${u(F.active)}, 0.0);
    land(u32(flight(ME, slot, ${u(F.weapon)})), i32(flight(ME, slot, ${u(F.target)})), flight(ME, slot, ${u(F.x)}), flight(ME, slot, ${u(F.z)}), flight(ME, slot, ${u(F.fromX)}), flight(ME, slot, ${u(F.fromZ)}));
  }
}

// —— the networks ——
fn forward(params: u32, hidden: u32, input: ptr<function, array<f32, 48>>, inputs: u32, out: ptr<function, array<f32, 48>>, outputs: u32) {
  var h: array<f32, ${MAX_HIDDEN}>;
  for (var j = 0u; j < hidden; j++) {
    var sum = 0.0;
    let row = params + j * inputs;
    for (var i = 0u; i < inputs; i++) { sum += data[row + i] * (*input)[i]; }
    h[j] = tanh(sum);
  }
  let base = params + inputs * hidden;
  for (var o = 0u; o < outputs; o++) {
    let row = base + o * (hidden + 1u);
    var sum = data[row + hidden];
    for (var j = 0u; j < hidden; j++) { sum += data[row + j] * h[j]; }
    (*out)[o] = tanh(sum);
  }
}
fn nearest_seen_enemy(i: u32) -> i32 {
  var best = -1;
  var best_d = BIG;
  for (var o = 0u; o < N; o++) {
    if (side_of(o) == side_of(i) || !on_field(o) || !sees(side_of(i), o)) { continue; }
    let d = dist(ux(o), uz(o), ux(i), uz(i));
    if (d < best_d) { best = i32(o); best_d = d; }
  }
  return best;
}
/** where a side's networks start: blue's; red's copy of them under self-play (#474) */
fn side_params(side: u32) -> u32 { return u32(hd(select(${u(H.rivals)}, ${u(H.params)}, side == 0u))); }
/** red plays networks (self-play), not its rules */
fn red_by_networks() -> bool { return hd(${u(H.rivals)}) >= 0.0; }
fn unit_params(i: u32) -> u32 {
  let unit = INPUTS * run.hidden + (run.hidden + 1u) * OUTPUTS;
  return side_params(side_of(i)) + u32(un(i, ${u(U.slot)})) * unit;
}
/** a unit's network decides (brain.ts): blue's, or red's under self-play, which sees the field mirrored front to back */
fn decide_net(i: u32) {
  var input: array<f32, 48>;
  var out: array<f32, 48>;
  let hp_max = mach(i, ${u(M.hp)});
  input[0] = 1.0;
  input[1] = un(i, ${u(U.hp)}) / hp_max;
  input[2] = select(0.0, 1.0, un(i, ${u(U.aboard)}) >= 0.0);
  input[3] = hd(${u(H.time)}) / hd(${u(H.duration)});
  input[4] = select(0.0, un(i, ${u(U.reload)}) / wp(weapon_of(i, 0u), ${u(W.reload)}), weapons_of(i) > 0u);
  let way = way_to_goal(i);
  input[5] = way.x;
  let ahead = select(-1.0, 1.0, side_of(i) == 0u);
  input[6] = ahead * way.y;
  input[7] = min(way.z / 1000.0, 2.0);
  input[8] = order_stance(i);
  var nearest = -1;
  var enemy_d = BIG;
  var near = 0.0;
  var close = 0.0;
  for (var o = 0u; o < N; o++) {
    if (o == i || !on_field(o)) { continue; }
    let enemy = side_of(o) != side_of(i);
    if (enemy && !sees(side_of(i), o)) { continue; }
    let d = dist(ux(o), uz(o), ux(i), uz(i));
    if (enemy) {
      if (d < 600.0) { near += 1.0; }
      if (d < enemy_d) { nearest = i32(o); enemy_d = d; }
    } else if (d < 60.0) { close += 1.0; }
  }
  if (nearest >= 0) {
    let e = u32(nearest);
    input[9] = (ux(e) - ux(i)) / 1000.0;
    input[10] = ahead * (uz(e) - uz(i)) / 1000.0;
    input[11] = min(enemy_d / 1000.0, 2.0);
    input[12] = select(0.0, 1.0, is_air(e));
  } else { input[9] = 0.0; input[10] = 0.0; input[11] = 2.0; input[12] = 0.0; }
  input[13] = near / 10.0;
  input[14] = close / 5.0;
  var carrier = -1;
  if (mach(i, ${u(M.rides)}) > 0.5) { carrier = free_transport(i, FIELD); }
  if (carrier >= 0) {
    let c = u32(carrier);
    input[15] = (ux(c) - ux(i)) / 1000.0;
    input[16] = ahead * (uz(c) - uz(i)) / 1000.0;
    input[17] = min(dist(ux(c), uz(c), ux(i), uz(i)) / 1000.0, 2.0);
  } else { input[15] = 0.0; input[16] = 0.0; input[17] = 2.0; }
  input[18] = sight_count(i) / 5.0;
  input[19] = select(0.0, 1.0, pick_target(i) >= 0);
  let here = altitude(i);
  input[20] = here / 50.0;
  input[21] = 0.0;
  input[22] = 0.0;
  input[23] = 0.0;
  if (nearest >= 0) {
    let e = u32(nearest);
    input[21] = (altitude(e) - here) / 50.0;
    input[22] = select(0.0, 1.0, view_of(e, i) == 1u);
    let front = mach(e, ${u(M.front)});
    for (var k = 0u; k < weapons_of(i); k++) {
      let w = weapon_of(i, k);
      if (un(i, ${u(U.ammo)} + k) > 0.0 && wp(w, ${u(W.pen)}) >= front * select(1.0, mach(e, ${u(M.heat)}), wp(w, ${u(W.class)}) == 1.0)) { input[23] = 1.0; }
    }
  }
  var missiles = 0.0;
  var carried = 0.0;
  for (var k = 0u; k < weapons_of(i); k++) {
    let w = weapon_of(i, k);
    if (wp(w, ${u(W.guidance)}) == 0.0 || wp(w, ${u(W.ammo)}) >= BIG * 0.5) { continue; }
    missiles += un(i, ${u(U.ammo)} + k);
    carried += wp(w, ${u(W.ammo)});
  }
  input[24] = select(0.0, missiles / carried, carried > 0.0);
  forward(unit_params(i), run.hidden, &input, INPUTS, &out, OUTPUTS);
  // go along its way, engage towards (or away from) the nearest enemy its side sees
  var mx = out[0] * way.x;
  var mz = out[0] * way.y;
  let enemy = nearest_seen_enemy(i);
  if (enemy >= 0) {
    let e = u32(enemy);
    let d = dist(ux(e), uz(e), ux(i), uz(i));
    if (d > 1e-6) { mx += out[1] * (ux(e) - ux(i)) / d; mz += out[1] * (uz(e) - uz(i)) / d; }
  }
  set_un(i, ${u(U.actMx)}, mx);
  set_un(i, ${u(U.actMz)}, mz);
  set_un(i, ${u(U.actRide)}, out[2]);
  set_un(i, ${u(U.actHold)}, out[3]);
}
/** how many enemies i sees itself (world.sight) */
fn sight_count(i: u32) -> f32 {
  var count = 0u;
  for (var t = 0u; t < N; t++) { count += (mk(VIEW_AT + i * MAX_UNITS + t) >> 2u) & 1u; }
  return f32(count);
}
fn set_action(i: u32, mx: f32, mz: f32, ride: f32) {
  set_un(i, ${u(U.actMx)}, mx);
  set_un(i, ${u(U.actMz)}, mz);
  set_un(i, ${u(U.actRide)}, ride);
  set_un(i, ${u(U.actHold)}, 0.0);
}
fn toward_zone(i: u32, zone: u32, ride: f32) { let way = way_for(i, zone); set_action(i, way.x, way.y, ride); }
fn decide_red(i: u32) {
  let zone = target_zone(side_of(i), ux(i), uz(i));
  let to_zone = dist(zone_x(zone), zone_z(zone), ux(i), uz(i));
  let inside = to_zone < zone_r(zone) * 0.5;
  let kind = kind_of(i);
  // whatever rides (#473) boards at the start and gets off at the zone; whatever carries waits for it to get on
  if (mach(i, ${u(M.rides)}) > 0.5) {
    if (un(i, ${u(U.aboard)}) >= 0.0) { set_action(i, 0.0, 0.0, select(1.0, -1.0, to_zone < zone_r(zone))); return; }
    if (hd(${u(H.time)}) < 3.0 && free_transport(i, BOARD_REACH) >= 0) { set_action(i, 0.0, 0.0, 1.0); return; }
  }
  if (mach(i, ${u(M.seats)}) > 0.0 && hd(${u(H.time)}) < 3.0) { set_action(i, 0.0, 0.0, 0.0); return; }
  if (kind == INFANTRY) {
    if (inside) { set_action(i, 0.0, 0.0, 0.0); } else { toward_zone(i, zone, -1.0); }
    return;
  }
  if (kind == HELICOPTER) {
    if (pick_target(i) >= 0) { set_action(i, 0.0, 0.0, 0.0); return; }
    let enemy = nearest_seen_enemy(i);
    if (enemy >= 0) {
      let e = u32(enemy);
      if (is_air(e) || dist(ux(e), uz(e), ux(i), uz(i)) < 1500.0) {
        let way = straight(ux(i), uz(i), ux(e), uz(e));
        set_action(i, way.x, way.y, 0.0);
        return;
      }
    }
    if (inside) { set_action(i, 0.0, 0.0, 0.0); } else { toward_zone(i, zone, 0.0); }
    return;
  }
  if (kind == ARTILLERY) {
    if (pick_target(i) >= 0 || to_zone < 900.0) { set_action(i, 0.0, 0.0, 0.0); } else { toward_zone(i, zone, 0.0); }
    return;
  }
  if (inside) { set_action(i, 0.0, 0.0, 0.0); } else { toward_zone(i, zone, 0.0); }
}
/** a side's commander (commander.ts): the battle as that side sees it, its orders, what it buys (blue's; red's under self-play) */
fn command(side: u32) {
  var input: array<f32, 48>;
  var out: array<f32, 48>;
  let enemy = 1u - side;
  let sign = select(-1.0, 1.0, side == 0u);
  var cx = 0.0;
  var cz = 0.0;
  var standing = 0.0;
  for (var i = 0u; i < N; i++) { if (side_of(i) == side && on_field(i)) { cx += ux(i); cz += uz(i); standing += 1.0; } }
  cx /= max(1.0, standing);
  cz /= max(1.0, standing);
  input[0] = 1.0;
  input[1] = hd(${u(H.time)}) / hd(${u(H.duration)});
  for (var z = 0u; z < 3u; z++) {
    let owner = u32(hd(${u(H.zones)} + z * 2u));
    input[2u + z * 5u] = select(select(-1.0, 1.0, owner == side + 1u), 0.0, owner == 0u);
    input[3u + z * 5u] = hd(${u(H.zones)} + z * 2u + 1u) * sign;
    var ours = 0.0;
    var near = 0.0;
    for (var i = 0u; i < N; i++) {
      if (!on_field(i)) { continue; }
      let d = dist(ux(i), uz(i), zone_x(z), zone_z(z));
      if (side_of(i) == side && mach(i, ${u(M.captures)}) > 0.5 && d <= zone_r(z)) { ours += 1.0; }
      if (side_of(i) == enemy && sees(side, i) && d <= zone_r(z) + 250.0) { near += 1.0; }
    }
    input[4u + z * 5u] = ours / 5.0;
    input[5u + z * 5u] = near / 5.0;
    input[6u + z * 5u] = select(2.0, dist(zone_x(z), zone_z(z), cx, cz) / 1000.0, standing > 0.0);
  }
  var seen_total = 0.0;
  var theirs = 0.0;
  var destroyed = 0.0;
  var hp = 0.0;
  var full = 0.0;
  for (var k = 0u; k < KINDS; k++) {
    var all = 0.0;
    var left = 0.0;
    var seen = 0.0;
    for (var i = 0u; i < N; i++) {
      if (u32(kind_of(i)) != k || is_reserve(i)) { continue; }
      if (side_of(i) == side) { all += 1.0; if (alive(i)) { left += 1.0; } }
      else if (on_field(i) && sees(side, i)) { seen += 1.0; }
    }
    input[17u + k] = select(0.0, left / all, all > 0.0);
    input[22u + k] = seen / 5.0;
    seen_total += seen;
  }
  for (var i = 0u; i < N; i++) {
    if (is_reserve(i)) { continue; }
    if (side_of(i) == enemy) { theirs += 1.0; if (!alive(i)) { destroyed += 1.0; } }
    else { hp += max(0.0, un(i, ${u(U.hp)})); full += mach(i, ${u(M.hp)}); }
  }
  input[27] = seen_total / 10.0;
  input[28] = select(0.0, destroyed / theirs, theirs > 0.0);
  input[29] = select(0.0, hp / full, full > 0.0);
  // the economy: credits, income, the army's worth, the cap, the enemy it knows of
  let value = fielded_value(side);
  input[30] = credits(side) / 1000.0;
  input[31] = select(0.0, income_per_minute(value, fielded_value(enemy)) / CREDITS_PER_MINUTE, economy_on());
  input[32] = value / 2500.0;
  input[33] = fielded_count(side) / MAX_FIELDED;
  var known_value = 0.0;
  for (var k = 0u; k < KINDS; k++) {
    var count = 0.0;
    for (var i = 0u; i < N; i++) {
      if (side_of(i) != enemy || !alive(i) || mk(KNOWN_AT + side * MAX_UNITS + i) != 1u || u32(kind_of(i)) != k) { continue; }
      count += 1.0;
      known_value += mach(i, ${u(M.cost)});
    }
    input[34u + k] = count / 5.0;
  }
  input[39] = known_value / 2500.0;
  // its network: after its side's roster's and reinforcements' (blue's, or red's copy of them under self-play)
  let unit_size = INPUTS * run.hidden + (run.hidden + 1u) * OUTPUTS;
  let params = side_params(side) + (u32(hd(${u(H.rosterBlue)} + side)) + KINDS) * unit_size;
  forward(params, run.hidden, &input, C_INPUTS, &out, C_OUTPUTS);
  for (var k = 0u; k < KINDS; k++) {
    var zone = 0u;
    for (var z = 1u; z < 3u; z++) { if (out[k * 4u + z] > out[k * 4u + zone]) { zone = z; } }
    set_hd(${u(H.orders)} + side * 10u + k * 2u, f32(zone));
    set_hd(${u(H.orders)} + side * 10u + k * 2u + 1u, out[k * 4u + 3u]);
  }
  // what it buys: the kind it scores highest among those it can buy, when it spends (purchaseOf)
  if (economy_on() && out[KINDS * 4u + KINDS] > 0.0) {
    var best = -1;
    var best_score = -1e30;
    for (var k = 0u; k < KINDS; k++) {
      if (!can_buy(side, k)) { continue; }
      if (out[KINDS * 4u + k] > best_score) { best = i32(k); best_score = out[KINDS * 4u + k]; }
    }
    if (best >= 0) { buy(side, u32(best)); }
  }
}

// —— the economy (economy.ts, sim.ts) ——
fn economy_on() -> bool { return hd(${u(H.economy)}) > 0.5; }
fn credits(side: u32) -> f32 { return hd(${u(H.creditsBlue)} + side); }
fn set_credits(side: u32, value: f32) { set_hd(${u(H.creditsBlue)} + side, value); }
fn fielded_value(side: u32) -> f32 {
  var value = 0.0;
  for (var i = 0u; i < N; i++) { if (side_of(i) == side && alive(i)) { value += mach(i, ${u(M.cost)}); } }
  return value;
}
fn fielded_count(side: u32) -> f32 {
  var count = 0.0;
  for (var i = 0u; i < N; i++) { if (side_of(i) == side && alive(i)) { count += 1.0; } }
  return count;
}
fn upkeep_factor(fielded: f32) -> f32 {
  if (fielded <= TAPER_FROM) { return 1.0; }
  if (fielded >= TAPER_TO) { return TAPER_FLOOR; }
  return 1.0 - (1.0 - TAPER_FLOOR) * ((fielded - TAPER_FROM) / (TAPER_TO - TAPER_FROM));
}
fn catch_up_bonus(own: f32, enemy: f32) -> f32 {
  if (enemy <= 0.0) { return 0.0; }
  let ratio = own / enemy;
  if (ratio >= CATCH_BELOW) { return 0.0; }
  if (ratio <= CATCH_FULL) { return CATCH_BONUS; }
  return CATCH_BONUS * ((CATCH_BELOW - ratio) / (CATCH_BELOW - CATCH_FULL));
}
fn income_per_minute(own: f32, enemy: f32) -> f32 { return CREDITS_PER_MINUTE * upkeep_factor(own) * (1.0 + catch_up_bonus(own, enemy)); }
fn machine_cost(side: u32, kind: u32) -> f32 { return data[(side * KINDS + kind) * M_STRIDE + ${u(M.cost)}]; }
fn first_reserve(side: u32) -> i32 {
  for (var i = 0u; i < N; i++) { if (side_of(i) == side && is_reserve(i)) { return i32(i); } }
  return -1;
}
fn can_buy(side: u32, kind: u32) -> bool {
  if (!economy_on() || first_reserve(side) < 0 || fielded_count(side) >= MAX_FIELDED) { return false; }
  return credits(side) >= machine_cost(side, kind);
}
fn can_buy_any(side: u32) -> bool {
  for (var k = 0u; k < KINDS; k++) { if (can_buy(side, k)) { return true; } }
  return false;
}
/** a reinforcement takes the field at its side's edge, on its kind's row (sim.ts' buy) */
fn buy(side: u32, kind: u32) {
  if (!can_buy(side, kind)) { return; }
  let i = u32(first_reserve(side));
  let machine = side * KINDS + kind;
  let already = hd(${u(H.boughtBlue)} + side);
  var x = FIELD / 2.0 + (f32(u32(already) % 9u) - 4.0) * 45.0;
  var z = select(FIELD - START_Z[kind], START_Z[kind], side == 0u);
  let radius = data[machine * M_STRIDE + ${u(M.radius)}];
  for (var tries = 0u; tries < 20u && inside_building(x, z, radius); tries++) {
    x += 15.0;
    z += select(5.0, -5.0, side == 0u);
  }
  set_un(i, ${u(U.kind)}, f32(kind));
  set_un(i, ${u(U.machine)}, f32(machine));
  set_un(i, ${u(U.slot)}, hd(${u(H.rosterBlue)} + side) + f32(kind));
  set_un(i, ${u(U.x)}, x);
  set_un(i, ${u(U.z)}, z);
  set_un(i, ${u(U.px)}, x);
  set_un(i, ${u(U.pz)}, z);
  set_un(i, ${u(U.heading)}, select(PI, 0.0, side == 0u));
  set_un(i, ${u(U.hp)}, data[machine * M_STRIDE + ${u(M.hp)}]);
  for (var w = 0u; w < 3u; w++) {
    set_un(i, ${u(U.reload)} + w, 0.0);
    var ammo = 0.0;
    if (w < u32(data[machine * M_STRIDE + ${u(M.weapons)}])) { ammo = wp(u32(data[machine * M_STRIDE + ${u(M.weapon0)} + w]), ${u(W.ammo)}); }
    set_un(i, ${u(U.ammo)} + w, ammo);
  }
  set_un(i, ${u(U.aboard)}, -1.0);
  set_un(i, ${u(U.alive)}, 1.0);
  set_un(i, ${u(U.mx)}, 0.0);
  set_un(i, ${u(U.mz)}, 0.0);
  set_un(i, ${u(U.moved)}, 0.0);
  set_un(i, ${u(U.sinceFired)}, 1e9);
  set_un(i, ${u(U.reserve)}, 0.0);
  set_credits(side, credits(side) - machine_cost(side, kind));
  set_hd(${u(H.boughtBlue)} + side, already + 1.0);
}
/** what East buys: an answer to the enemy it knows of that's worth the most (commander.ts' scriptedPurchase) */
fn scripted_purchase(side: u32) {
  if (!economy_on()) { return; }
  let enemy = 1u - side;
  var threat = -1;
  var worth = 0.0;
  for (var k = 0u; k < KINDS; k++) {
    var count = 0.0;
    for (var i = 0u; i < N; i++) {
      if (side_of(i) != enemy || !alive(i) || mk(KNOWN_AT + side * MAX_UNITS + i) != 1u || u32(kind_of(i)) != k) { continue; }
      count += 1.0;
    }
    let value = count * machine_cost(enemy, k);
    if (value > worth) { threat = i32(k); worth = value; }
  }
  // tank → tank, transport → tank, infantry → transport, helicopter → infantry, artillery → helicopter
  let answers = array<u32, 5>(${KINDS.map((kind) => u(KINDS.indexOf(SCRIPTED_ANSWER[kind]))).join(", ")});
  var kind = ${u(KINDS.indexOf("tank"))};
  if (threat >= 0) { kind = answers[u32(threat)]; }
  if (can_buy(side, kind)) { buy(side, kind); }
}

// —— a step's ordered parts (one thread) ——
fn lose(i: u32) {
  set_un(i, ${u(U.alive)}, 0.0);
  set_un(i, ${u(U.reward)}, un(i, ${u(U.reward)}) + reward_weight(2u) * caution(i));
  let side = side_of(i);
  set_hd(${u(H.commanderBlue)} + side, hd(${u(H.commanderBlue)} + side) + reward_weight(8u));
  set_hd(${u(H.commanderBlue)} + 1u - side, hd(${u(H.commanderBlue)} + 1u - side) + reward_weight(7u));
  // a kill pays its side
  if (economy_on()) { set_credits(1u - side, credits(1u - side) + mach(i, ${u(M.cost)}) * KILL_SHARE); }
}
fn deaths() {
  for (var i = 0u; i < N; i++) {
    let damage = f32(mk(DAMAGE_AT + i)) / DAMAGE_SCALE;
    set_mk(DAMAGE_AT + i, 0u);
    if (!alive(i) || damage == 0.0) { continue; }
    set_un(i, ${u(U.hp)}, un(i, ${u(U.hp)}) - damage);
    if (un(i, ${u(U.hp)}) > 0.0) { continue; }
    var total = 0.0;
    for (var s = 0u; s < N; s++) { total += hits(s, i); }
    for (var s = 0u; s < N; s++) {
      let dealt = hits(s, i);
      if (dealt > 0.0) { set_un(s, ${u(U.reward)}, un(s, ${u(U.reward)}) + reward_weight(1u) * offence(s) * dealt / max(1e-9, total)); }
    }
    lose(i);
    if (mach(i, ${u(M.seats)}) <= 0.0) { continue; }
    for (var p = 0u; p < N; p++) {
      if (!alive(p) || un(p, ${u(U.aboard)}) != f32(i)) { continue; }
      set_un(p, ${u(U.aboard)}, -1.0);
      set_un(p, ${u(U.hp)}, un(p, ${u(U.hp)}) - mach(p, ${u(M.hp)}) / 2.0);
      if (un(p, ${u(U.hp)}) <= 0.0) { lose(p); }
    }
  }
  // the zones
  for (var z = 0u; z < 3u; z++) {
    var blue = 0u;
    var red = 0u;
    for (var i = 0u; i < N; i++) {
      if (!on_field(i) || mach(i, ${u(M.captures)}) < 0.5 || dist(ux(i), uz(i), zone_x(z), zone_z(z)) > zone_r(z)) { continue; }
      if (side_of(i) == 0u) { blue++; } else { red++; }
    }
    let at = ${u(H.zones)} + z * 2u;
    if ((blue > 0u) != (red > 0u)) {
      let progress = clamp(hd(at + 1u) + select(-1.0, 1.0, blue > 0u) * DT / CAPTURE_S, -1.0, 1.0);
      set_hd(at + 1u, progress);
      let owner = u32(hd(at));
      if (progress >= 1.0) { set_hd(at, 1.0); }
      else if (progress <= -1.0) { set_hd(at, 2.0); }
      else if ((owner == 1u && progress <= 0.0) || (owner == 2u && progress >= 0.0)) { set_hd(at, 0.0); }
    }
    let owner = u32(hd(at));
    if (owner > 0u) {
      set_hd(${u(H.scoreBlue)} + owner - 1u, hd(${u(H.scoreBlue)} + owner - 1u) + DT);
      set_hd(${u(H.commanderBlue)} + owner - 1u, hd(${u(H.commanderBlue)} + owner - 1u) + reward_weight(9u) * DT);
    }
  }
  // the income: Armata's, tapering with the army fielded, more for the side behind
  if (economy_on()) {
    let blue_value = fielded_value(0u);
    let red_value = fielded_value(1u);
    set_credits(0u, credits(0u) + income_per_minute(blue_value, red_value) / 60.0 * DT);
    set_credits(1u, credits(1u) + income_per_minute(red_value, blue_value) / 60.0 * DT);
  }
}

/** what each side sees of ME: its own side always, the other's only without fog (updateSight's start) */
fn reset_seen() {
  let fog = hd(${u(H.fog)}) > 0.5;
  set_mk(SEEN_AT + ME, select(0u, 1u, !fog || side_of(ME) == 0u));
  set_mk(SEEN_AT + MAX_UNITS + ME, select(0u, 1u, !fog || side_of(ME) == 1u));
}
/** what ME sees: the view of each enemy (0, 1, 2), 4 added when it counts as seen, and its side sees those */
fn look() {
  let fog = hd(${u(H.fog)}) > 0.5;
  for (var t = 0u; t < N; t++) {
    var view = 0u;
    var counted = false;
    if (side_of(t) != side_of(ME) && on_field(t) && on_field(ME)) {
      let d = dist(ux(ME), uz(ME), ux(t), uz(t));
      let reach = sight_reach(ME, t);
      if (!fog || d <= reach) {
        view = line_of_sight(ME, t);
        counted = view > 0u && !(fog && view == 1u && d > reach * 0.6);
      }
    }
    set_mk(VIEW_AT + ME * MAX_UNITS + t, view | select(0u, 4u, counted));
    if (counted) {
      atomicStore(&marks[K + SEEN_AT + side_of(ME) * MAX_UNITS + t], 1u);
      atomicStore(&marks[K + KNOWN_AT + side_of(ME) * MAX_UNITS + t], 1u);
    }
  }
}

@compute @workgroup_size(${MAX_UNITS})
fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) local: u32) {
  if (group.x >= run.battles) { return; }
  B = group.x * STATE_STRIDE;
  K = group.x * MARKS_STRIDE;
  ME = local;
  MAPB = run.maps + u32(state[B + ${u(H.map)}]) * MAP_STRIDE;
  N = u32(state[B + ${u(H.units)}]);
  let mine = ME < N;
  // a battle that starts: what everyone sees before the first orders (createWorld's updateSight)
  let starting = hd(${u(H.time)}) == 0.0;
  if (starting && mine) { reset_seen(); }
  storageBarrier();
  if (starting && mine) { look(); }
  storageBarrier();
  for (var step = 0u; step < run.steps; step++) {
    let running = hd(${u(H.over)}) < 0.5;
    // the commander's orders (before the step, on the step's time: commandsNow)
    if (running && ME == 0u && (u32(round(hd(${u(H.time)}) / DT)) % COMMAND_STEPS) == 0u) {
      // blue's commander orders (and buys); red's too under self-play, else red buys what answers what it knows of blue
      if (hd(${u(H.commander)}) > 0.5) { command(0u); }
      if (red_by_networks()) { if (hd(${u(H.commander)}) > 0.5) { command(1u); } }
      else { scripted_purchase(1u); }
    }
    storageBarrier();
    // each unit decides
    if (running && mine && alive(ME)) {
      if (side_of(ME) == 0u || red_by_networks()) { decide_net(ME); } else { decide_red(ME); }
    }
    storageBarrier();
    // the step: its time, the way left before moving
    if (running && mine) {
      var before = 0.0;
      if (alive(ME) && reward_weight(3u) != 0.0) { before = way_to_goal(ME).z; }
      set_un(ME, ${u(U.before)}, before);
      set_un(ME, ${u(U.px)}, ux(ME));
      set_un(ME, ${u(U.pz)}, uz(ME));
      set_un(ME, ${u(U.moved)}, 0.0);
    }
    storageBarrier();
    if (running && ME == 0u) { set_hd(${u(H.time)}, hd(${u(H.time)}) + DT); }
    if (running && mine && on_field(ME)) { move_unit(ME); }
    storageBarrier();
    if (running && ME == 0u) {
      ride_all();
      separate();
      for (var i = 0u; i < N; i++) {
        if (!alive(i) || un(i, ${u(U.aboard)}) < 0.0) { continue; }
        let t = u32(un(i, ${u(U.aboard)}));
        set_un(i, ${u(U.x)}, ux(t));
        set_un(i, ${u(U.z)}, uz(t));
      }
    }
    storageBarrier();
    // sight: what each side sees, then what each unit sees
    if (running && mine) { reset_seen(); }
    storageBarrier();
    if (running && mine) { look(); }
    storageBarrier();
    // what was in the air and arrives now, then what fires now
    if (running && mine) { land_arrivals(); }
    storageBarrier();
    if (running && mine) { fire_unit(); }
    storageBarrier();
    if (running && ME == 0u) { deaths(); }
    storageBarrier();
    // the rewards
    if (running && mine) {
      for (var t = 0u; t < N; t++) { set_hits(ME, t, 0.0); }
      if (alive(ME)) {
        if (reward_weight(3u) != 0.0) { set_un(ME, ${u(U.reward)}, un(ME, ${u(U.reward)}) + reward_weight(3u) * (un(ME, ${u(U.before)}) - way_to_goal(ME).z)); }
        if (on_field(ME)) {
          let enemies = sight_count(ME);
          if (enemies == 1.0) { set_un(ME, ${u(U.reward)}, un(ME, ${u(U.reward)}) + reward_weight(4u) * DT); }
          else if (enemies > 1.0) { set_un(ME, ${u(U.reward)}, un(ME, ${u(U.reward)}) + reward_weight(5u) * (enemies - 1.0) * DT); }
          if (kind_of(ME) == ARTILLERY && reward_weight(6u) != 0.0 && un(ME, ${u(U.moved)}) <= 0.5 && pick_target(ME) >= 0) {
            set_un(ME, ${u(U.reward)}, un(ME, ${u(U.reward)}) + reward_weight(6u) * DT);
          }
        }
      }
    }
    storageBarrier();
    if (running && ME == 0u) {
      var blue_left = false;
      for (var i = 0u; i < N; i++) { if (side_of(i) == 0u && alive(i)) { blue_left = true; } }
      // (nothing left on the field, but it can still buy)
      if (!blue_left && economy_on() && can_buy_any(0u)) { blue_left = true; }
      if (hd(${u(H.time)}) >= hd(${u(H.duration)}) - 1e-6 || !blue_left) { set_hd(${u(H.over)}, 1.0); }
    }
    storageBarrier();
  }
}
`;
}
