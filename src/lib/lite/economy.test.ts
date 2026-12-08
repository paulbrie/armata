import { describe, expect, it } from "vitest";
import { BUY_OUTPUTS, COMMANDER_NET, purchaseOf, scriptedPurchase } from "./commander";
import { catchUpBonus, ECONOMY, incomePerMinute, STARTING_CREDITS, upkeepFactor } from "./economy";
import { buy, canBuy, createWorld, DEFAULT_REWARDS, DT, fieldedValue, knownEnemies, result, step, updateSight, type Action, type Unit, type World } from "./sim";
import { ARMY, KINDS, type Roster } from "./units";

const NONE: Roster = { infantry: 0, tank: 0, helicopter: 0, transport: 0, artillery: 0 };
const roster = (partial: Partial<Roster>): Roster => ({ ...NONE, ...partial });
const hold: Action = { mx: 0, mz: 0, ride: 0, hold: 1 };

function world(blue: Partial<Roster>, red: Partial<Roster> | null = { tank: 1 }): World {
  return createWorld({ mapSeed: 1, duration: 600, blue: roster(blue), red: red ? roster(red) : null, rewards: DEFAULT_REWARDS, economy: true, fog: false });
}

function run(w: World, seconds: number) {
  for (let t = 0; t < seconds - 1e-9; t += DT) step(w, w.units.map(() => hold));
}

describe("lite economy (Armata's skirmish rules)", () => {
  it("tapers the income with the army fielded, and adds to the side behind", () => {
    expect(upkeepFactor(2000)).toBe(1);
    expect(upkeepFactor(5000)).toBeCloseTo(0.65, 5);
    expect(upkeepFactor(9000)).toBe(ECONOMY.upkeep.floor);
    expect(catchUpBonus(1000, 1000)).toBe(0);
    expect(catchUpBonus(200, 1000)).toBe(ECONOMY.catchUp.bonus);
    expect(catchUpBonus(460, 1000)).toBeCloseTo(0.5 * ((0.67 - 0.46) / (0.67 - 0.25)), 5);
    expect(incomePerMinute(1000, 1000)).toBe(200);
  });

  it("starts each side with 5 minutes' credits, pays 200 a minute, keeps reinforcements off the field", () => {
    const w = world({ tank: 1 });
    expect(w.credits).toEqual({ blue: STARTING_CREDITS, red: STARTING_CREDITS });
    const reserves = w.units.filter((unit) => unit.reserve);
    expect(reserves.length).toBe(24);
    expect(reserves.every((unit) => !unit.alive)).toBe(true);
    for (const unit of w.units.filter((each) => !each.reserve)) unit.reloads.fill(1e9);
    run(w, 30);
    expect(w.credits.blue).toBeCloseTo(STARTING_CREDITS + 100, 5);
  });

  it("buys a unit: its price off the credits, on the field at its edge, its network the reinforcements' of its kind", () => {
    const w = world({ infantry: 2 });
    expect(buy(w, "blue", "tank")).toBe(true);
    expect(w.credits.blue).toBe(STARTING_CREDITS - ARMY.blue.tank.cost);
    const tank = w.units.find((unit) => unit.side === "blue" && unit.kind === "tank" && !unit.reserve)!;
    expect(tank).toMatchObject({ alive: true, hp: ARMY.blue.tank.hp, slot: 2 + KINDS.indexOf("tank") });
    expect(tank.z).toBeLessThan(400);
    expect(fieldedValue(w, "blue")).toBe(2 * ARMY.blue.infantry.cost + ARMY.blue.tank.cost);
    // too poor for a second (580 left < 420? no: 580 ≥ 420, then 160)
    expect(buy(w, "blue", "tank")).toBe(true);
    expect(canBuy(w, "blue", "tank")).toBe(false);
    expect(w.bought.map((each) => each.kind)).toEqual(["tank", "tank"]);
    // the battle's rewards: both bought tanks' in their network's slot
    const bought = w.units.filter((unit) => unit.side === "blue" && unit.kind === "tank");
    bought[0]!.reward = 3;
    bought[1]!.reward = 4;
    expect(result(w).rewards[2 + KINDS.indexOf("tank")]).toBe(7);
  });

  it("pays a kill a quarter of the unit's price to the killer's side", () => {
    const w = world({ tank: 1 }, { transport: 1 });
    const [, bmp] = w.units.filter((unit) => !unit.reserve) as [Unit, Unit];
    w.random = () => 0;
    bmp.hp = 1;
    bmp.reloads.fill(1e9);
    bmp.x = 1000;
    bmp.z = 380; // close: no hill between
    const before = w.credits.blue;
    run(w, 2);
    expect(bmp.alive).toBe(false);
    expect(w.credits.blue - before).toBeGreaterThanOrEqual(ARMY.red.transport.cost * ECONOMY.killShare);
  });

  it("remembers the enemies its side has seen, and East buys what answers the worth most", () => {
    const w = createWorld({ mapSeed: 1, duration: 600, blue: roster({ helicopter: 1 }), red: roster({ infantry: 1 }), rewards: DEFAULT_REWARDS, economy: true, fog: true });
    const heli = w.units.find((unit) => unit.side === "blue" && unit.kind === "helicopter")!;
    expect(knownEnemies(w, "red").byKind[KINDS.indexOf("helicopter")]).toBe(0);
    expect(scriptedPurchase(w, "red")).toBe("tank"); // nothing known: tanks
    // it flies over red's squad: seen, then gone out of sight, still known
    const squad = w.units.find((unit) => unit.side === "red" && !unit.reserve)!;
    heli.x = squad.x;
    heli.z = squad.z - 200;
    updateSight(w);
    heli.x = 100;
    heli.z = 100;
    updateSight(w);
    expect(knownEnemies(w, "red").byKind[KINDS.indexOf("helicopter")]).toBe(1);
    expect(scriptedPurchase(w, "red")).toBe("infantry"); // Igla against helicopters
  });

  it("lets the commander buy the kind it scores highest among those it can afford, when it spends", () => {
    const w = world({ infantry: 1 });
    const out = new Array<number>(COMMANDER_NET.outputs).fill(0);
    out[BUY_OUTPUTS + KINDS.indexOf("helicopter")] = 0.9;
    out[BUY_OUTPUTS + KINDS.indexOf("tank")] = 0.5;
    out[BUY_OUTPUTS + KINDS.length] = -0.3;
    expect(purchaseOf(w, "blue", out)).toBeNull(); // it saves
    out[BUY_OUTPUTS + KINDS.length] = 0.3;
    expect(purchaseOf(w, "blue", out)).toBe("helicopter");
    w.credits.blue = 415;
    expect(purchaseOf(w, "blue", out)).toBe("helicopter");
    w.credits.blue = 400; // not enough for a helicopter (410) or a tank (420): the best it can afford
    expect(purchaseOf(w, "blue", out)).not.toBe("helicopter");
    expect(purchaseOf(w, "blue", out)).not.toBe("tank");
  });
});
