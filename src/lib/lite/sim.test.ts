import { describe, expect, it } from "vitest";
import { BUILDINGS, heightAt, HEIGHT_CELL, HEIGHT_POINTS, insideBuilding, lineBlocked, makeMap, sightBlocked, ZONES, type LiteMap } from "./map";
import { createNav } from "./nav";
import { createWorld, DEFAULT_REWARDS, DT, result, shellFlight, statsOf, step, viewOf, wayToGoal, type Action, type Unit, type World } from "./sim";
import { ARMY, CAPTURE_S, type Roster } from "./units";

const NONE: Roster = { infantry: 0, tank: 0, helicopter: 0, transport: 0, artillery: 0 };
const roster = (partial: Partial<Roster>): Roster => ({ ...NONE, ...partial });
const hold: Action = { mx: 0, mz: 0, ride: 0, hold: 1 };
const QUIET = { ...DEFAULT_REWARDS, follow: 0, seeOne: 0, seeMany: 0, steady: 0 };

/** A world with only the given units, a flat field without buildings, one zone (buildings and hills added by each test). */
function bare(blue: Partial<Roster>, red: Partial<Roster> | null = null): World {
  const world = createWorld({ mapSeed: 1, duration: 1200, blue: roster(blue), red: red ? roster(red) : null, rewards: DEFAULT_REWARDS });
  setMap(world, { ...world.map, buildings: [], heights: new Float32Array(0) });
  world.zones = [{ x: 1000, z: 1500, r: 60, owner: null, progress: 0 }];
  return world;
}

function setMap(world: World, map: LiteMap) {
  world.map = map;
  world.nav = createNav(map);
  world.ways.fill(null);
}

function place(unit: Unit, x: number, z: number, heading = unit.heading) {
  unit.x = unit.px = x;
  unit.z = unit.pz = z;
  unit.heading = heading;
}

/** It doesn't fire. */
const silence = (unit: Unit) => unit.reloads.fill(1e9);

function run(world: World, seconds: number, act: (unit: Unit) => Action = () => hold) {
  for (let t = 0; t < seconds - 1e-9; t += DT) step(world, world.units.map(act));
}

/** A height map from a function of (x, z). */
function heights(of: (x: number, z: number) => number): Float32Array {
  const out = new Float32Array(HEIGHT_POINTS * HEIGHT_POINTS);
  for (let j = 0; j < HEIGHT_POINTS; j += 1) for (let i = 0; i < HEIGHT_POINTS; i += 1) out[j * HEIGHT_POINTS + i] = of(i * HEIGHT_CELL, j * HEIGHT_CELL);
  return out;
}

describe("lite map", () => {
  it("is the same map for the same seed: hills, 10 blocks on the ground, 3 zones clear of them", () => {
    const map = makeMap(7);
    expect(makeMap(7)).toEqual(map);
    expect(map.buildings).toHaveLength(BUILDINGS);
    expect(map.zones).toHaveLength(ZONES);
    for (const zone of map.zones) expect(insideBuilding(map, zone.x, zone.z, zone.r - 1)).toBe(false);
    const highest = Math.max(...map.heights);
    expect(Math.min(...map.heights)).toBe(0);
    expect(highest).toBeGreaterThan(30);
    expect(highest).toBeLessThan(250);
    for (const block of map.buildings) expect(block.base).toBeLessThanOrEqual(heightAt(map, (block.x0 + block.x1) / 2, (block.z0 + block.z1) / 2) + 1e-6);
  });

  it("tells a line through a building from one beside it, and one over its roof from one into a hill", () => {
    const flat: LiteMap = { seed: 0, zones: [], buildings: [{ x0: 100, z0: 100, x1: 200, z1: 200, height: 10, base: 0 }], heights: new Float32Array(0) };
    expect(lineBlocked(flat, 0, 150, 300, 150)).toBe(true);
    expect(lineBlocked(flat, 0, 250, 300, 250)).toBe(false);
    expect(sightBlocked(flat, 0, 150, 2, 300, 150, 2)).toBe(true);
    // from a hill top 40 m up: over the roof
    expect(sightBlocked(flat, 0, 150, 40, 300, 150, 40)).toBe(false);
    const hill: LiteMap = { ...flat, buildings: [], heights: heights((x) => (Math.abs(x - 500) < 100 ? 30 : 0)) };
    expect(sightBlocked(hill, 300, 150, 2, 700, 150, 2)).toBe(true);
    expect(sightBlocked(hill, 300, 150, 50, 700, 150, 50)).toBe(false);
  });
});

describe("lite battle", () => {
  it("starts West in the south and East in the north, one unit per roster entry, each its own army's machine", () => {
    const world = createWorld({ mapSeed: 3, duration: 60, blue: roster({ infantry: 2, tank: 1 }), red: roster({ tank: 2 }), rewards: DEFAULT_REWARDS });
    expect(world.units.map((unit) => `${unit.side}:${unit.kind}:${unit.slot}`)).toEqual(["blue:infantry:0", "blue:infantry:1", "blue:tank:2", "red:tank:0", "red:tank:1"]);
    expect(world.units.filter((unit) => unit.side === "blue").every((unit) => unit.z < 400)).toBe(true);
    expect(world.units.filter((unit) => unit.side === "red").every((unit) => unit.z > 1600)).toBe(true);
    expect(statsOf(world.units[2]!).name).toMatch(/M1A2/);
    expect(statsOf(world.units[3]!).name).toMatch(/T-90M/);
    expect(world.units[3]!.ammo).toEqual(ARMY.red.tank.weapons.map((weapon) => weapon.ammo));
  });

  it("stops a tank at a wall and lets a helicopter fly over it", () => {
    const world = bare({ tank: 1, helicopter: 1 });
    setMap(world, { ...world.map, buildings: [{ x0: 800, z0: 400, x1: 1200, z1: 500, height: 10, base: 0 }] });
    place(world.units[0]!, 950, 300);
    place(world.units[1]!, 1050, 300);
    run(world, 20, () => ({ mx: 0, mz: 1, ride: 0 }));
    expect(world.units[0]!.z).toBeLessThan(400 - statsOf(world.units[0]!).radius + 0.01);
    expect(world.units[1]!.z).toBeGreaterThan(600);
  });

  it("slows a tank up a slope, not down it", () => {
    const world = bare({ tank: 1 });
    setMap(world, { ...world.map, heights: heights((_, z) => z * 0.25) });
    const tank = world.units[0]!;
    place(tank, 1000, 500);
    run(world, 10, () => ({ mx: 0, mz: 1, ride: 0 }));
    const up = tank.z - 500;
    place(tank, 1000, 1500);
    run(world, 10, () => ({ mx: 0, mz: -1, ride: 0 }));
    const down = 1500 - tank.z;
    expect(up).toBeLessThan(down * 0.7);
    expect(down).toBeCloseTo(statsOf(tank).speed * 10, 0);
  });

  it("puts a squad in its IFV, carries it (paid for following its order), and lets it off", () => {
    const world = bare({ infantry: 1, transport: 1 });
    const [squad, ifv] = world.units as [Unit, Unit];
    place(squad, 1000, 205);
    place(ifv, 1000, 190);
    step(world, [{ mx: 0, mz: 0, ride: 1 }, hold]);
    expect(squad.aboard).toBe(ifv.id);
    run(world, 10, (unit) => (unit.kind === "transport" ? { mx: 0, mz: 1, ride: 0 } : { mx: 0, mz: 0, ride: 1 }));
    expect(ifv.z).toBeGreaterThan(290);
    expect(squad.z).toBe(ifv.z);
    expect(squad.reward).toBeGreaterThan(DEFAULT_REWARDS.follow * 90);
    step(world, [{ mx: 0, mz: 0, ride: -1 }, hold]);
    expect(squad.aboard).toBe(-1);
    expect(Math.hypot(squad.x - ifv.x, squad.z - ifv.z)).toBeGreaterThan(5);
  });

  it("turns a zone after CAPTURE_S seconds alone in it, and counts the time held (the commander's reward)", () => {
    const world = bare({ tank: 1 });
    place(world.units[0]!, 1000, 1500);
    run(world, CAPTURE_S - 1);
    expect(world.zones[0]!.owner).toBeNull();
    run(world, 1);
    expect(world.zones[0]!.owner).toBe("blue");
    run(world, 10);
    expect(result(world).score.blue).toBeGreaterThanOrEqual(10);
    expect(result(world).score.blue).toBeLessThanOrEqual(10.5);
    expect(world.commanderReward.blue).toBeCloseTo(DEFAULT_REWARDS.teamZone * result(world).score.blue, 5);
  });

  it("doesn't turn a contested zone, and helicopters don't take zones", () => {
    const world = bare({ tank: 1, helicopter: 1 }, { tank: 1 });
    place(world.units[0]!, 980, 1500);
    place(world.units[1]!, 1000, 1460);
    place(world.units[2]!, 1020, 1500);
    world.units.forEach(silence);
    run(world, 20);
    expect(world.zones[0]!.progress).toBe(0);
    world.units[0]!.alive = false;
    run(world, CAPTURE_S + 1);
    expect(world.zones[0]!.owner).toBe("red");
  });

  it("puts a dart through a T-90M's side but not its front", () => {
    const world = bare({ tank: 1 }, { tank: 1 });
    const [abrams, t90] = world.units as [Unit, Unit];
    world.random = () => 0;
    world.fog = false;
    silence(t90);
    // the dart alone (#668: Armata's M1A2 SEP v3 also has an HE shell and an HMG)
    const dartOnly = () => {
      abrams.reloads.fill(1e9);
      abrams.reloads[0] = 0;
    };
    dartOnly();
    place(abrams, 1000, 900);
    place(t90, 1000, 1500, Math.PI); // facing it, 600 m off (Armata's AP reaches 750)
    // a dart flies 600 m in 1.5 s
    run(world, 2);
    expect(world.shots.filter((shot) => shot.shooter === abrams.id && shot.hit)).toHaveLength(1);
    // Armata's figures: 325 mm against a front of 350, a side of 115
    const front = ARMY.red.tank.hp - t90.hp;
    expect(front).toBeGreaterThan(0);
    expect(front).toBeLessThan(5);
    t90.hp = ARMY.red.tank.hp;
    dartOnly();
    t90.heading = Math.PI / 2; // its side to it
    run(world, 2);
    expect(t90.hp).toBeCloseTo(ARMY.red.tank.hp - ARMY.blue.tank.weapons[0]!.damage * 0.75, 5);
  });

  it("flies a Javelin for its time and strikes the roof: a T-90M from the front, through", () => {
    const world = bare({ infantry: 1 }, { tank: 1 });
    const [squad, t90] = world.units as [Unit, Unit];
    world.random = () => 0.5;
    silence(t90);
    place(squad, 1000, 1000);
    place(t90, 1000, 1800, Math.PI); // 800 m: in the Javelin's 900, out of the rifles' 300
    world.fog = false;
    step(world, world.units.map(() => hold));
    expect(world.flights).toHaveLength(1);
    expect(squad.ammo[1]).toBe(2);
    silence(squad); // one missile (Armata's Javelin reloads in 4 s, it flies 16)
    const flight = 800 / ARMY.blue.infantry.weapons[1]!.speed;
    run(world, flight - 1);
    expect(t90.hp).toBe(ARMY.red.tank.hp);
    run(world, 2);
    // the roof (40) gives way to its 200 mm: all of its damage, and its blast's (#668: one Javelin doesn't kill a T-90M)
    expect(t90.hp).toBeLessThan(ARMY.red.tank.hp - ARMY.blue.infantry.weapons[1]!.damage);
    expect(world.flights).toHaveLength(0);
  });

  it("loses a wire-guided missile when its shooter dies on the way", () => {
    const fire = (shooterDies: boolean) => {
      const world = bare({ transport: 1 }, { tank: 1 });
      const [bradley, t90] = world.units as [Unit, Unit];
      world.random = () => 0.5;
      world.fog = false;
      silence(t90);
      // 850 m: in the TOW's 900, out of the autocannon's 650
      place(bradley, 1000, 1000);
      place(t90, 1000, 1850, Math.PI / 2);
      step(world, world.units.map(() => hold));
      expect(world.flights.map((flight) => flight.weapon)).toEqual([1]); // the TOW
      if (shooterDies) bradley.alive = false;
      run(world, 850 / ARMY.blue.transport.weapons[1]!.speed + 1);
      return ARMY.red.tank.hp - t90.hp;
    };
    expect(fire(false)).toBeGreaterThan(50);
    expect(fire(true)).toBe(0);
  });

  it("fires a howitzer only standing still, its shell landing half a minute later where it was aimed", () => {
    const shoot = (dodge: boolean) => {
      // #668: Armata's shell (12 mm) barely scratches a tank's roof; a BMP-3's (20) gives way when it lands close
      const world = bare({ artillery: 1 }, { transport: 1 });
      const [gun, bmp] = world.units as [Unit, Unit];
      world.fog = false;
      world.random = () => 0.75; // no scatter
      silence(bmp);
      place(gun, 1000, 100);
      place(bmp, 1000, 1300); // 1.2 km: in Armata's 1.3
      step(world, [{ mx: 1, mz: 0, ride: 0 }, hold]);
      expect(world.flights).toHaveLength(0);
      step(world, world.units.map(() => hold));
      expect(world.flights).toHaveLength(1);
      if (dodge) place(bmp, 1100, 1300);
      run(world, shellFlight(1200) + 1);
      return ARMY.red.transport.hp - bmp.hp;
    };
    expect(shoot(false)).toBeGreaterThan(50);
    expect(shoot(true)).toBe(0);
  });

  it("sees a hull behind a crest as hull down (a turret only), and nothing behind a hill", () => {
    const world = bare({ tank: 1 }, { tank: 1 });
    const [abrams, t90] = world.units as [Unit, Unit];
    world.fog = false;
    world.units.forEach(silence);
    place(abrams, 1000, 500);
    place(t90, 1000, 1100);
    setMap(world, { ...world.map, heights: heights((_, z) => (z >= 1025 && z <= 1075 ? 1.5 : 0)) });
    step(world, world.units.map(() => hold));
    expect(viewOf(world, abrams, t90)).toBe(1);
    setMap(world, { ...world.map, heights: heights((_, z) => (z >= 900 && z <= 950 ? 40 : 0)) });
    world.fog = true;
    step(world, world.units.map(() => hold));
    expect(viewOf(world, abrams, t90)).toBe(0);
    expect(world.seen.blue[t90.id]).toBe(0);
  });

  it("shares a kill between those who hit it, pays attack orders more for it, and tells both commanders", () => {
    const world = bare({ tank: 2 }, { transport: 1 });
    const [tankA, tankB, bmp] = world.units as [Unit, Unit, Unit];
    world.fog = false;
    world.random = () => 0;
    world.rewards = { ...QUIET, damage: 0, kill: 10 };
    // 510 m: in the guns' reach (700, 750), out of the HMGs' (500); two volleys kill it
    place(tankA, 900, 1000);
    place(tankB, 1100, 1000);
    place(bmp, 1000, 1500, Math.PI);
    silence(bmp);
    world.orders.blue[1] = { zone: 0, stance: 1 }; // tanks: attack
    run(world, 6);
    expect(bmp.alive).toBe(false);
    // half the kill each, ×1.5 on attack
    expect(tankA.reward).toBeCloseTo(7.5, 5);
    expect(tankB.reward).toBeCloseTo(7.5, 5);
    expect(world.commanderReward.blue).toBe(DEFAULT_REWARDS.teamKill);
    expect(world.commanderReward.red).toBe(DEFAULT_REWARDS.teamLoss);
    // by slot: the roster's units, the reinforcements' networks (none bought), the commander
    expect(result(world).rewards).toEqual([tankA.reward, tankB.reward, 0, 0, 0, 0, 0, world.commanderReward.blue]);
  });

  it("costs a unit on survival orders more to die, and spends no missile on infantry", () => {
    const world = bare({ infantry: 1 }, { transport: 1 });
    const [squad, bmp] = world.units as [Unit, Unit];
    world.rewards = QUIET;
    world.fog = false;
    world.random = () => 0;
    world.orders.blue[0] = { zone: 0, stance: -1 };
    squad.hp = 0.5;
    silence(squad);
    place(squad, 1000, 1000);
    place(bmp, 1000, 1300);
    run(world, 1); // its shells and rounds take a few steps to cover 300 m
    expect(squad.alive).toBe(false);
    expect(squad.reward).toBeCloseTo(DEFAULT_REWARDS.death * 1.5, 5);
    // the BMP-3's Bastion (its second weapon) kept
    expect(ARMY.red.transport.weapons[1]!.guidance).toBe("saclos");
    expect(bmp.ammo[1]).toBe(ARMY.red.transport.weapons[1]!.ammo);
  });

  it("counts the enemies each unit sees itself, pays for seeing one and charges for each one more", () => {
    const world = bare({ tank: 1 }, { infantry: 2 });
    world.rewards = { ...QUIET, damage: 0, seeOne: 2, seeMany: -3 };
    const [tank, near, far] = world.units as [Unit, Unit, Unit];
    world.units.forEach(silence);
    place(tank, 1000, 500);
    place(near, 1000, 580);
    place(far, 1000, 700); // 200 m: a squad is made out within 350 × 0.3 (#668: Armata's tank sight)
    run(world, 1);
    expect(world.sight[tank.id]).toBe(1);
    expect(tank.reward).toBeCloseTo(2, 5);
    place(far, 1050, 580);
    run(world, 1);
    expect(world.sight[tank.id]).toBe(2);
    expect(tank.reward).toBeCloseTo(2 - 3, 5);
  });

  it("keeps units of a layer apart: two helicopters in one spot, never into a wall", () => {
    const world = bare({ helicopter: 2, tank: 1 }, { tank: 1 });
    const [tank, heliA, heliB, enemy] = world.units as [Unit, Unit, Unit, Unit];
    setMap(world, { ...world.map, buildings: [{ x0: 600, z0: 400, x1: 800, z1: 600, height: 10, base: 0 }] });
    world.units.forEach(silence);
    place(heliA, 500, 500);
    place(heliB, 500, 500);
    place(tank, 805, 500);
    place(enemy, 810, 500);
    step(world, world.units.map(() => hold));
    const apart = (one: Unit, other: Unit) => Math.hypot(one.x - other.x, one.z - other.z);
    expect(apart(heliA, heliB)).toBeCloseTo(2 * statsOf(heliA).spacing, 5);
    run(world, 3);
    expect(tank.x).toBeGreaterThanOrEqual(800 + statsOf(tank).radius);
    expect(apart(tank, enemy)).toBeGreaterThanOrEqual(statsOf(tank).spacing + statsOf(enemy).spacing - 0.01);
  });

  it("pays a howitzer for standing still with a target its side sees in range", () => {
    const world = bare({ artillery: 1, helicopter: 1 }, { tank: 1 });
    world.rewards = { ...QUIET, damage: 0, steady: 3 };
    const [helicopter, gun, enemy] = world.units as [Unit, Unit, Unit];
    world.units.forEach(silence);
    place(gun, 200, 200);
    place(enemy, 200, 1400); // in range (1.3 km), out of the gun's own sight
    helicopter.alive = false; // nobody of blue's sees it
    run(world, 1);
    expect(gun.reward).toBe(0);
    helicopter.alive = true;
    place(helicopter, 300, 1000);
    run(world, 1);
    expect(gun.reward).toBeCloseTo(3, 5);
    const before = gun.reward;
    run(world, 1, (unit) => (unit === gun ? { mx: 1, mz: 0, ride: 0 } : hold));
    expect(gun.reward).toBe(before);
  });

  it("walks a unit round a block to its zone on the computed way, and pays it for each metre on it", () => {
    const world = bare({ tank: 1 });
    const [tank] = world.units as [Unit];
    setMap(world, { ...world.map, buildings: [{ x0: 700, z0: 900, x1: 1300, z1: 1000, height: 10, base: 0 }] });
    place(tank, 1000, 600);
    const way = wayToGoal(world, tank);
    expect(way.distance).toBeGreaterThan(950);
    expect(Math.abs(way.dx)).toBeGreaterThan(0.3);
    run(world, 150, (unit) => {
      const next = wayToGoal(world, unit);
      return { mx: next.dx, mz: next.dz, ride: 0 };
    });
    expect(Math.hypot(tank.x - 1000, tank.z - 1500)).toBeLessThan(60);
    expect(tank.reward).toBeGreaterThan(DEFAULT_REWARDS.follow * 800);
  });

  it("plays the same battle twice from the same seeds", () => {
    const play = () => {
      const world = createWorld({ mapSeed: 4, duration: 60, blue: roster({ tank: 2, artillery: 1, infantry: 2 }), red: roster({ tank: 2, artillery: 1, transport: 1 }), rewards: DEFAULT_REWARDS });
      run(world, 60, (unit) => ({ mx: unit.side === "blue" ? 0.3 : -0.3, mz: unit.side === "blue" ? 1 : -1, ride: 0 }));
      return result(world);
    };
    expect(play()).toEqual(play());
  });
});
