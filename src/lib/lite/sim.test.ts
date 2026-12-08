import { describe, expect, it } from "vitest";
import { BUILDINGS, insideBuilding, lineBlocked, makeMap, ZONES } from "./map";
import { createNav } from "./nav";
import { createWorld, DEFAULT_REWARDS, DT, result, step, wayToGoal, type Action, type Unit, type World } from "./sim";
import { CAPTURE_S, STATS, type Roster } from "./units";

const NONE: Roster = { infantry: 0, tank: 0, helicopter: 0, transport: 0, artillery: 0 };
const roster = (partial: Partial<Roster>): Roster => ({ ...NONE, ...partial });
const hold: Action = { mx: 0, mz: 0, ride: 0 };

/** A world with only the given units and an empty field (buildings added by each test). */
function bare(blue: Partial<Roster>, red: Partial<Roster> | null = null): World {
  const world = createWorld({ mapSeed: 1, duration: 600, blue: roster(blue), red: red ? roster(red) : null, rewards: DEFAULT_REWARDS });
  world.map = { ...world.map, buildings: [] };
  world.nav = createNav(world.map);
  world.zones = [{ x: 100, z: 150, r: 12, owner: null, progress: 0 }];
  return world;
}

function place(unit: Unit, x: number, z: number) {
  unit.x = unit.px = x;
  unit.z = unit.pz = z;
}

function run(world: World, seconds: number, act: (unit: Unit) => Action = () => hold) {
  for (let t = 0; t < seconds - 1e-9; t += DT) step(world, world.units.map(act));
}

describe("lite map", () => {
  it("is the same map for the same seed: 10 buildings, 3 zones, no building on a zone", () => {
    const map = makeMap(7);
    expect(makeMap(7)).toEqual(map);
    expect(map.buildings).toHaveLength(BUILDINGS);
    expect(map.zones).toHaveLength(ZONES);
    for (const zone of map.zones) expect(insideBuilding(map, zone.x, zone.z, zone.r - 1)).toBe(false);
  });

  it("tells a line through a building from one beside it", () => {
    const map = { seed: 0, zones: [], buildings: [{ x0: 10, z0: 10, x1: 20, z1: 20, height: 5 }] };
    expect(lineBlocked(map, 0, 15, 30, 15)).toBe(true);
    expect(lineBlocked(map, 0, 25, 30, 25)).toBe(false);
    expect(lineBlocked(map, 15, 0, 15, 5)).toBe(false);
  });
});

describe("lite battle", () => {
  it("starts blue in the south and red in the north, one unit per roster entry", () => {
    const world = createWorld({ mapSeed: 3, duration: 60, blue: roster({ infantry: 2, tank: 1 }), red: roster({ tank: 2 }), rewards: DEFAULT_REWARDS });
    expect(world.units.map((unit) => `${unit.side}:${unit.kind}:${unit.slot}`)).toEqual(["blue:infantry:0", "blue:infantry:1", "blue:tank:2", "red:tank:0", "red:tank:1"]);
    expect(world.units.filter((unit) => unit.side === "blue").every((unit) => unit.z < 40)).toBe(true);
    expect(world.units.filter((unit) => unit.side === "red").every((unit) => unit.z > 160)).toBe(true);
  });

  it("stops a tank at a wall and lets a helicopter fly over it", () => {
    const world = bare({ tank: 1, helicopter: 1 });
    world.map.buildings = [{ x0: 80, z0: 40, x1: 120, z1: 50, height: 10 }];
    place(world.units[0]!, 95, 30);
    place(world.units[1]!, 105, 30);
    run(world, 10, () => ({ mx: 0, mz: 1, ride: 0 }));
    expect(world.units[0]!.z).toBeLessThan(40 - STATS.tank.radius + 0.01);
    expect(world.units[1]!.z).toBeGreaterThan(60);
  });

  it("puts infantry on a transport near it, carries it, and lets it off", () => {
    const world = bare({ infantry: 1, transport: 1 });
    const [soldier, transport] = world.units as [Unit, Unit];
    place(soldier, 100, 23);
    place(transport, 100, 20);
    step(world, [{ mx: 0, mz: 0, ride: 1 }, hold]);
    expect(soldier.aboard).toBe(transport.id);
    run(world, 5, (unit) => (unit.kind === "transport" ? { mx: 0, mz: 1, ride: 0 } : { mx: 0, mz: 0, ride: 1 }));
    expect(transport.z).toBeCloseTo(70, 0);
    expect(soldier.z).toBe(transport.z);
    // carried 50 m closer to where its order sends it (the one zone): paid for following it
    expect(soldier.reward).toBeGreaterThan(DEFAULT_REWARDS.follow * 45);
    step(world, [{ mx: 0, mz: 0, ride: -1 }, hold]);
    expect(soldier.aboard).toBe(-1);
  });

  it("turns a zone after CAPTURE_S seconds alone in it, and counts the time held (the commander's reward)", () => {
    const world = bare({ tank: 1 });
    place(world.units[0]!, 100, 150);
    run(world, CAPTURE_S - 1);
    expect(world.zones[0]!.owner).toBeNull();
    run(world, 1);
    expect(world.zones[0]!.owner).toBe("blue");
    run(world, 10);
    expect(result(world).score.blue).toBeCloseTo(10, 0);
    expect(world.commanderReward.blue).toBeCloseTo(DEFAULT_REWARDS.teamZone * result(world).score.blue, 5);
  });

  it("doesn't turn a contested zone, and helicopters don't take zones", () => {
    const world = bare({ tank: 1, helicopter: 1 }, { tank: 1 });
    place(world.units[0]!, 95, 150);
    place(world.units[1]!, 100, 140);
    place(world.units[2]!, 105, 150);
    // the tanks would shoot each other: only stand there
    for (const unit of world.units) unit.reload = 1e9;
    run(world, 20);
    expect(world.zones[0]!.progress).toBe(0);
    world.units[0]!.alive = false;
    run(world, CAPTURE_S + 1);
    expect(world.zones[0]!.owner).toBe("red");
  });

  it("fires artillery only standing still, and its shells hurt friends near the target too", () => {
    const world = bare({ artillery: 1, infantry: 2 }, { infantry: 1 });
    // a roster lists infantry before artillery
    const [friendA, friendB, gun, enemy] = world.units as [Unit, Unit, Unit, Unit];
    place(gun, 100, 20);
    place(enemy, 100, 100);
    place(friendA, 101, 101);
    place(friendB, 30, 30);
    for (const unit of [friendA, friendB, enemy]) unit.reload = 1e9;
    step(world, world.units.map((unit) => (unit === gun ? { mx: 1, mz: 0, ride: 0 } : hold)));
    expect(world.shots).toHaveLength(0);
    step(world, world.units.map(() => hold));
    expect(world.shots).toHaveLength(1);
    expect(world.shots[0]!.splash).toBe(STATS.artillery.splash);
    // scatter is seeded: run enough shells that both the enemy and the friend beside it are hit
    run(world, 60);
    expect(enemy.hp).toBeLessThan(STATS.infantry.hp);
    expect(friendA.hp).toBeLessThan(STATS.infantry.hp);
    expect(friendB.hp).toBe(STATS.infantry.hp);
  });

  it("hurts the passengers of a transport that's destroyed and puts them on the ground", () => {
    const world = bare({ infantry: 1, transport: 1 }, { tank: 1 });
    const [soldier, transport, tank] = world.units as [Unit, Unit, Unit];
    place(soldier, 100, 23);
    place(transport, 100, 20);
    place(tank, 100, 60);
    tank.reload = 1e9;
    step(world, [{ mx: 0, mz: 0, ride: 1 }, hold, hold]);
    expect(soldier.aboard).toBe(transport.id);
    transport.hp = 1;
    tank.reload = 0;
    step(world, [{ mx: 0, mz: 0, ride: 1 }, hold, hold]);
    expect(transport.alive).toBe(false);
    expect(soldier.aboard).toBe(-1);
    expect(soldier.hp).toBe(STATS.infantry.hp / 2);
  });

  it("plays the same battle twice from the same seeds", () => {
    const play = () => {
      const world = createWorld({ mapSeed: 4, duration: 30, blue: roster({ tank: 2, artillery: 1 }), red: roster({ tank: 2, artillery: 1 }), rewards: DEFAULT_REWARDS });
      run(world, 30, (unit) => ({ mx: unit.side === "blue" ? 0.3 : -0.3, mz: unit.side === "blue" ? 1 : -1, ride: 0 }));
      return result(world);
    };
    expect(play()).toEqual(play());
  });

  it("hides under fog of war what no unit of a side sees, and fires only at what it sees", () => {
    const world = bare({ tank: 1, helicopter: 1 }, { tank: 1 });
    const [tank, helicopter, enemy] = world.units as [Unit, Unit, Unit];
    world.map.buildings = [{ x0: 90, z0: 60, x1: 110, z1: 70, height: 10 }];
    place(tank, 100, 40);
    place(enemy, 100, 85);
    // the helicopter far away: nobody of blue's sees past the building
    place(helicopter, 10, 10);
    step(world, world.units.map(() => hold));
    expect(world.seen.blue[enemy.id]).toBe(0);
    expect(world.seen.red[tank.id]).toBe(0);
    expect(world.shots).toHaveLength(0);
    // a helicopter over the building sees it (and is seen): now the tank... still can't shoot through the wall
    place(helicopter, 100, 60);
    step(world, world.units.map(() => hold));
    expect(world.seen.blue[enemy.id]).toBe(1);
    expect(world.shots.filter((shot) => shot.shooter === tank.id)).toHaveLength(0);
    // without fog, everyone sees everything
    world.fog = false;
    place(helicopter, 10, 10);
    step(world, world.units.map(() => hold));
    expect(world.seen.blue[enemy.id]).toBe(1);
  });

  it("sees infantry next to a building only close, and artillery fires only on what its side sees", () => {
    const world = bare({ artillery: 1, tank: 1 }, { infantry: 1 });
    const [tank, gun, soldier] = world.units as [Unit, Unit, Unit];
    world.map.buildings = [{ x0: 120, z0: 100, x1: 130, z1: 110, height: 6 }];
    place(gun, 100, 20);
    place(soldier, 118, 105); // in cover
    place(tank, 118, 70); // 35 m away: within a tank's sight, not within 20
    for (const unit of [tank, soldier]) unit.reload = 1e9;
    step(world, world.units.map(() => hold));
    expect(world.seen.blue[soldier.id]).toBe(0);
    expect(world.shots).toHaveLength(0);
    place(tank, 118, 90); // 15 m: seen, and the artillery 85 m away fires on it
    step(world, world.units.map(() => hold));
    expect(world.seen.blue[soldier.id]).toBe(1);
    expect(world.shots.filter((shot) => shot.shooter === gun.id)).toHaveLength(1);
  });

  it("counts the enemies each unit sees itself, pays for seeing one and charges for each one more", () => {
    const rewards = { ...DEFAULT_REWARDS, follow: 0, damage: 0, seeOne: 2, seeMany: -3 };
    const world = createWorld({ mapSeed: 1, duration: 600, blue: roster({ tank: 1 }), red: roster({ infantry: 2 }), rewards });
    world.map = { ...world.map, buildings: [] };
    const [tank, near, far] = world.units as [Unit, Unit, Unit];
    for (const unit of world.units) unit.reload = 1e9;
    place(tank, 100, 100);
    place(near, 100, 130);
    place(far, 100, 190); // 90 m: out of a tank's 50 m sight
    run(world, 1);
    expect(world.sight[tank.id]).toBe(1);
    expect(tank.reward).toBeCloseTo(2, 5);
    place(far, 110, 130);
    run(world, 1);
    expect(world.sight[tank.id]).toBe(2);
    expect(tank.reward).toBeCloseTo(2 - 3, 5);
  });

  it("keeps units of a layer apart: two helicopters in one spot, two tanks nose to nose, never into a wall", () => {
    const world = bare({ helicopter: 2, tank: 1 }, { tank: 1 });
    // a roster lists tanks before helicopters
    const [tank, heliA, heliB, enemy] = world.units as [Unit, Unit, Unit, Unit];
    world.map.buildings = [{ x0: 60, z0: 40, x1: 80, z1: 60, height: 10 }];
    for (const unit of world.units) unit.reload = 1e9;
    place(heliA, 50, 50);
    place(heliB, 50, 50);
    place(tank, 85, 50); // against the building's east wall
    place(enemy, 88, 50);
    step(world, world.units.map(() => hold));
    const apart = (one: Unit, other: Unit) => Math.hypot(one.x - other.x, one.z - other.z);
    expect(apart(heliA, heliB)).toBeCloseTo(2 * STATS.helicopter.spacing, 5);
    // the tank can't go into the wall: it stays, the enemy takes the whole push next steps
    run(world, 2);
    expect(tank.x).toBeGreaterThanOrEqual(80 + STATS.tank.radius);
    expect(apart(tank, enemy)).toBeGreaterThanOrEqual(2 * STATS.tank.spacing - 0.01);
    // a helicopter over a tank: different layers, both stay
    place(heliA, 120, 120);
    place(enemy, 120, 120);
    step(world, world.units.map(() => hold));
    expect(apart(heliA, enemy)).toBe(0);
  });

  it("pays artillery for standing still with a target its side sees in range, up to 160 m", () => {
    const rewards = { ...DEFAULT_REWARDS, follow: 0, damage: 0, seeOne: 0, seeMany: 0, steady: 3 };
    const world = createWorld({ mapSeed: 1, duration: 600, blue: roster({ artillery: 1, helicopter: 1 }), red: roster({ tank: 1 }), rewards });
    world.map = { ...world.map, buildings: [] };
    // a roster lists helicopters before artillery
    const [helicopter, gun, enemy] = world.units as [Unit, Unit, Unit];
    enemy.reload = 1e9;
    place(gun, 20, 20);
    place(enemy, 20, 170); // 150 m: in range, out of the gun's sight
    place(helicopter, 190, 190); // too far to see it
    run(world, 1);
    expect(gun.reward).toBe(0);
    expect(world.shots).toHaveLength(0);
    place(helicopter, 40, 160); // now blue sees it: the gun, still, is paid and fires
    run(world, 1);
    expect(gun.reward).toBeCloseTo(3, 5);
    expect(world.shots.length + gun.reload).toBeGreaterThan(0);
    // moving, it isn't paid (and doesn't fire)
    const before = gun.reward;
    run(world, 1, (unit) => (unit === gun ? { mx: 1, mz: 0, ride: 0 } : hold));
    expect(gun.reward).toBe(before);
  });

  it("holds still when told to, whatever the move says, and fires though a friend pushes it", () => {
    const world = bare({ artillery: 1, infantry: 1 }, { tank: 1 });
    // a roster lists infantry before artillery
    const [soldier, gun, enemy] = world.units as [Unit, Unit, Unit];
    enemy.reload = 1e9;
    soldier.reload = 1e9;
    place(gun, 100, 20);
    place(soldier, 101, 20); // closer than their spacings: they're pushed apart this step
    place(enemy, 100, 150);
    world.fog = false;
    step(world, [hold, { mx: 1, mz: 0, ride: 0, hold: 1 }, hold]);
    expect(gun.moved).toBe(0);
    expect(world.shots.filter((shot) => shot.shooter === gun.id)).toHaveLength(1);
  });

  it("shares a kill between those who hit it, pays attack orders more for it, and tells both commanders", () => {
    const world = bare({ tank: 2 }, { infantry: 1 });
    const [tankA, tankB, enemy] = world.units as [Unit, Unit, Unit];
    world.fog = false;
    world.rewards = { ...DEFAULT_REWARDS, damage: 0, follow: 0, seeOne: 0, seeMany: 0, kill: 10 };
    place(tankA, 90, 100);
    place(tankB, 110, 100);
    place(enemy, 100, 130);
    enemy.reload = 1e9;
    enemy.hp = 40; // two tank shells (30 each) finish it together
    world.orders.blue[1] = { zone: 0, stance: 1 }; // tanks: attack
    step(world, world.units.map(() => hold));
    expect(enemy.alive).toBe(false);
    // half the kill each, ×1.5 on attack
    expect(tankA.reward).toBeCloseTo(7.5, 5);
    expect(tankB.reward).toBeCloseTo(7.5, 5);
    expect(world.commanderReward.blue).toBe(DEFAULT_REWARDS.teamKill);
    expect(world.commanderReward.red).toBe(DEFAULT_REWARDS.teamLoss);
    expect(result(world).rewards).toEqual([tankA.reward, tankB.reward, world.commanderReward.blue]);
  });

  it("costs a unit on survival orders more to die", () => {
    const world = bare({ infantry: 2 }, { tank: 1 });
    const [a, b] = world.units as [Unit, Unit];
    world.rewards = { ...DEFAULT_REWARDS, follow: 0, seeOne: 0, seeMany: 0 };
    world.orders.blue[0] = { zone: 0, stance: -1 };
    a.hp = 0.5;
    a.reload = 1e9;
    b.hp = 0.5;
    place(a, 100, 100);
    place(b, 150, 150);
    world.fog = false;
    // the tank fires on the nearest: a, then b
    place(world.units[2]!, 100, 120);
    step(world, world.units.map(() => hold));
    expect(a.alive).toBe(false);
    expect(a.reward).toBeCloseTo(DEFAULT_REWARDS.death * 1.5, 5);
  });

  it("walks a unit round a building to its zone on the computed way, and pays it for each metre on it", () => {
    const world = bare({ tank: 1 });
    const [tank] = world.units as [Unit];
    world.map.buildings = [{ x0: 70, z0: 90, x1: 130, z1: 100, height: 10 }];
    world.nav = createNav(world.map);
    place(tank, 100, 60);
    const way = wayToGoal(world, tank);
    // the wall is between: the way bends round it, longer than the straight 90 m
    expect(way.distance).toBeGreaterThan(95);
    expect(Math.abs(way.dx)).toBeGreaterThan(0.3);
    run(world, 40, (unit) => {
      const next = wayToGoal(world, unit);
      return { mx: next.dx, mz: next.dz, ride: 0 };
    });
    expect(Math.hypot(tank.x - 100, tank.z - 150)).toBeLessThan(12);
    expect(tank.reward).toBeGreaterThan(DEFAULT_REWARDS.follow * 80);
  });
});
