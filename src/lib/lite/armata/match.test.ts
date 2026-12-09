import { describe, expect, it } from "vitest";
import { paramCount } from "../brain";
import { DEFAULT_REWARDS } from "../defaults";
import { KINDS, type UnitKind } from "../units";
import { ARMATA_COMMANDER_NET, purchaseOf, ZONES } from "./commander-net";
import { FakeArmata, fakeContext } from "./fake-armata.test-helper";
import { place, sideFrame, strengthOf, turn } from "./frame";
import { kindOfInfo, kindOfKey, variantsOf } from "./kinds";
import { playArmataMatch } from "./match";
import { ARMATA_UNIT_NET, COVER_OUT, intentOf } from "./unit-net";

const HIDDEN = 4;

/** A network that says only its output biases: `biases[o]` (tanh'd), whatever it sees. */
function biased(shape: { inputs: number; outputs: number }, biases: Record<number, number>): Float32Array {
  const params = new Float32Array(paramCount(HIDDEN, shape));
  const base = shape.inputs * HIDDEN;
  for (const [output, bias] of Object.entries(biases)) params[base + Number(output) * (HIDDEN + 1) + HIDDEN] = bias;
  return params;
}

/** Units that go where they're sent; a commander that sends every kind to `zone` and buys `kind` whenever it can. */
function brains(buy: UnitKind, zone: number): Float32Array[] {
  const unit = biased(ARMATA_UNIT_NET, { 0: 1 });
  const commander: Record<number, number> = {};
  KINDS.forEach((_, k) => (commander[k * (ZONES + 1) + zone] = 1));
  const buyBase = KINDS.length * (ZONES + 1);
  commander[buyBase + KINDS.indexOf(buy)] = 1;
  commander[buyBase + KINDS.length] = 1;
  return [...KINDS.map(() => unit), biased(ARMATA_COMMANDER_NET, commander)];
}

describe("lite on Armata (#733)", () => {
  it("counts any of Armata's units as one of lite's kinds, and buys the faction's own machine of each", () => {
    expect(kindOfInfo({ category: "veh", roles: ["mbt"], seats: null })).toBe("tank");
    expect(kindOfInfo({ category: "veh", roles: ["light_vehicle"], seats: 8 })).toBe("transport");
    expect(kindOfInfo({ category: "sup", roles: ["artillery"], seats: null })).toBe("artillery");
    expect(kindOfInfo({ category: "sup", roles: ["air_defense"], seats: null })).toBe("transport");
    expect(kindOfInfo({ category: "air", roles: ["recon"], seats: null })).toBe("helicopter");
    expect(kindOfInfo({ category: "rec", roles: ["recon"], seats: null })).toBe("infantry");
    expect(kindOfKey(fakeContext().units, "us_m1_abrams_sep_v3_trophy")).toBe("tank");
    expect(variantsOf("eastern").tank).toBe("eastern_t_90_t_90m_proryv");
    expect(variantsOf(null).transport).toBe("us_m2_bradley_ifv_m2a4");
  });

  it("turns the field so each side looks at it from its own entry", () => {
    const blue = sideFrame(fakeContext(0));
    // blue enters at the bottom (y 1490), red at the top: blue's ahead is up the map, its right is +x
    expect(turn(blue, 0, -1000)).toEqual([0, 1]);
    expect(turn(blue, 1000, 0)).toEqual([1, 0]);
    const red = sideFrame({ home: [1000, 10], enemyHome: [1000, 1490], mapSize: [2000, 1500] });
    const [across, ahead] = turn(red, 0, 1000);
    expect(across).toBeCloseTo(0);
    expect(ahead).toBeCloseTo(1);
    expect(place(red, [0, 10])[0]).toBeCloseTo(1);
  });

  it("reads a squad's strength from its soldiers and a vehicle's from its hull", () => {
    expect(strengthOf({ hp: 0, memberHp: [100, 50, 0, 0] }, { maxHp: null, squadSize: 8 })).toBeCloseTo(150 / 800);
    expect(strengthOf({ hp: 45, memberHp: [] }, { maxHp: 90, squadSize: null })).toBeCloseTo(0.5);
  });

  it("buys the army its scores ask for, the kind furthest below its share first, and saves when spend says so", () => {
    const out = new Array<number>(ARMATA_COMMANDER_NET.outputs).fill(0);
    const buyBase = KINDS.length * (ZONES + 1);
    out[buyBase + KINDS.length] = 0.5;
    // equal scores: a fifth each; with two squads and a tank, the next is one of the kinds it has none of
    const pick = purchaseOf(out, () => true, [2, 1, 0, 0, 0]);
    expect(["helicopter", "transport", "artillery"]).toContain(pick);
    // tanks wanted most: a tank, unless none can be bought now
    out[buyBase + 1] = 1;
    expect(purchaseOf(out, () => true, [0, 0, 0, 0, 0])).toBe("tank");
    expect(purchaseOf(out, (kind) => kind !== "tank", [0, 0, 0, 0, 0])).not.toBe("tank");
    out[buyBase + KINDS.length] = -0.1;
    expect(purchaseOf(out, () => true, [0, 0, 0, 0, 0])).toBeNull();
  });

  it("picks the largest of go, engage, hold and back", () => {
    expect(intentOf([0.1, 0.5, -1, 0.2, 1, 1])).toBe("engage");
    expect(intentOf([0, 0, 0, 0.01, 0, 0])).toBe("back");
  });

  it("buys, says ready, sends its units to the zone, and is paid for what they destroy", async () => {
    const game = new FakeArmata();
    // the crossroads is the right-hand zone as blue faces red (hill, bridge, crossroads: left to right)
    const result = await playArmataMatch({ game, blue: { context: fakeContext(), player: "blue-1", brains: brains("infantry", 2) }, red: null, hidden: HIDDEN, rewards: DEFAULT_REWARDS, duration: 120 });

    const first = game.sent.flatMap((step) => step.orders.map((each) => each.order.kind));
    expect(first).toContain("confirm_purchase");
    expect(first).toContain("ready");
    // what the game refused is counted (here: purchases it couldn't afford, if any)
    expect(result.refused).toBeGreaterThanOrEqual(0);
    // never more than Armata takes a second (a look a second)
    for (const step of game.sent) expect(step.orders.length).toBeLessThanOrEqual(8);
    const moves = game.sent.flatMap((step) => step.orders).filter((each) => each.order.kind === "move");
    expect(moves.length).toBeGreaterThan(0);
    for (const each of moves) expect(Math.hypot((each.order.goal as number[])[0]! - 888, (each.order.goal as number[])[1]! - 900)).toBeLessThanOrEqual(50);

    expect(result.bought.infantry).toBeGreaterThan(0);
    // squads come aboard a Bradley (Armata sells none on foot), and get off at the zone: nothing refused
    const squads = game.sent.flatMap((step) => step.orders.map((each) => each.order)).filter((order) => order.kind === "confirm_purchase" && order.variant === "rifle_squad");
    expect(squads.length).toBeGreaterThan(0);
    for (const order of squads) expect(order.carrier).toBe("us_m2_bradley_ifv_m2a4");
    expect(game.sent.flatMap((step) => step.orders).some((each) => each.order.kind === "unload")).toBe(true);
    expect(result.refused).toBe(0);
    // what it bought is what it fielded (each squad with its Bradley)
    expect(result.start).toEqual({ blue: Object.values(result.bought).reduce((sum, count) => sum + count, 0), red: 1 });
    expect(result.bought.transport).toBeGreaterThanOrEqual(result.bought.infantry);
    expect(result.alive.red).toBe(0);
    expect(result.time).toBeGreaterThanOrEqual(119);
    const infantry = result.rewards[KINDS.indexOf("infantry")]!;
    // the kill (10) and the squad's whole strength in damage (10), and metres walked towards the zone
    expect(infantry).toBeGreaterThan(DEFAULT_REWARDS.kill + DEFAULT_REWARDS.damage * 0.99);
    // a kind it never bought earned nothing
    KINDS.forEach((kind, k) => {
      if (result.bought[kind] === 0) expect(result.rewards[k]).toBe(0);
    });
    expect(result.rewards[KINDS.length]).toBeGreaterThanOrEqual(DEFAULT_REWARDS.teamKill);
  });

  it("buys from the match's own shop when it narrows it: a squad with its carrier, another tank than its own", async () => {
    const game = new FakeArmata();
    game.offered = [
      { kind: "rifle_squad", carrier: "us_m2_bradley_ifv_m2a4" },
      { kind: "us_m1_abrams_sep_v2", carrier: null },
    ];
    const result = await playArmataMatch({ game, blue: { context: fakeContext(), player: "blue-1", brains: brains("infantry", 2) }, red: null, hidden: HIDDEN, rewards: DEFAULT_REWARDS, duration: 30 });
    const purchases = game.sent.flatMap((step) => step.orders.map((each) => each.order)).filter((order) => order.kind === "confirm_purchase");
    expect(purchases.length).toBeGreaterThan(0);
    for (const order of purchases) expect([`rifle_squad+us_m2_bradley_ifv_m2a4`, "us_m1_abrams_sep_v2+null"]).toContain(`${String(order.variant)}+${String(order.carrier)}`);
    // nothing refused; a squad and its Bradley both count as bought
    expect(result.refused).toBe(0);
    expect(result.bought.infantry).toBeGreaterThan(0);
    expect(result.bought.transport).toBeGreaterThanOrEqual(result.bought.infantry);
  });

  it("takes cover when its network asks: a squad the nearest house, and is paid for every second in it with an enemy near", async () => {
    // an enemy squad 550 m beyond the crossroads: seen, out of reach (400 m here), a threat (within 800 m)
    const game = new FakeArmata([{ kind: "eastern_rifle_squad", at: [888, 350] }]);
    // units that ask for cover (and would otherwise go to their zone)
    const nets = brains("infantry", 2);
    const coverSeeking = biased(ARMATA_UNIT_NET, { 0: 1, [COVER_OUT]: 1 });
    nets[0] = coverSeeking;
    // a house by the crossroads, where the Bradleys let their squads off
    const cover = { buildings: [[880, 960]] as [number, number][], forests: [] };
    const result = await playArmataMatch({ game, blue: { context: fakeContext(), player: "blue-1", brains: nets }, red: null, hidden: HIDDEN, rewards: { ...DEFAULT_REWARDS, follow: 0, loiter: 0, support: 0 }, duration: 120, cover });
    const orders = game.sent.flatMap((step) => step.orders.map((each) => each.order));
    expect(orders.find((order) => order.kind === "occupy_building")).toMatchObject({ building: 0 });
    // the squads' pay: only the seconds in the house here (nothing in reach to fight, following not paid)
    expect(result.rewards[KINDS.indexOf("infantry")]).toBeGreaterThan(DEFAULT_REWARDS.cover * 5);
    // no cover on the map: nothing asked of it
    const bare = new FakeArmata([]);
    await playArmataMatch({ game: bare, blue: { context: fakeContext(), player: "blue-1", brains: nets }, red: null, hidden: HIDDEN, rewards: DEFAULT_REWARDS, duration: 20 });
    expect(bare.sent.flatMap((step) => step.orders).some((each) => each.order.kind === "occupy_building")).toBe(false);
  });

  it("pays the commander for zones taken, not for quiet ones held, and units beyond a quiet zone's garrison loiter", async () => {
    // nobody to fight: West walks into the crossroads and takes it
    const play = (rewards: typeof DEFAULT_REWARDS) =>
      playArmataMatch({ game: new FakeArmata([]), blue: { context: fakeContext(), player: "blue-1", brains: brains("infantry", 2) }, red: null, hidden: HIDDEN, rewards, duration: 150 });
    const quiet = { ...DEFAULT_REWARDS, follow: 0, cover: 0, support: 0, teamKill: 0, teamLoss: 0 };
    const taken = await play({ ...quiet, loiter: 0, teamZone: 100 });
    // the zone taken, once (holding a quiet zone pays nothing, however high its weight)
    expect(taken.zones.blue).toBe(1);
    expect(taken.rewards[KINDS.length]).toBe(DEFAULT_REWARDS.capture);
    // the squads and Bradleys standing there beyond the first two pay for it
    const loitering = await play({ ...quiet, loiter: -1 });
    const units = (result: typeof taken) => result.rewards.slice(0, KINDS.length).reduce((sum, value) => sum + value, 0);
    expect(units(taken)).toBe(0);
    expect(units(loitering)).toBeLessThan(0);
  });

  it("pays units for supporting a friend in contact, and double for hurting an enemy that fires at ours", async () => {
    const play = (rewards: typeof DEFAULT_REWARDS) =>
      playArmataMatch({ game: new FakeArmata(), blue: { context: fakeContext(), player: "blue-1", brains: brains("infantry", 2) }, red: null, hidden: HIDDEN, rewards, duration: 120 });
    const plain = { ...DEFAULT_REWARDS, follow: 0, loiter: 0, cover: 0 };
    const without = await play({ ...plain, support: 0 });
    const supported = await play({ ...plain, support: 1 });
    const infantry = KINDS.indexOf("infantry");
    expect(supported.rewards[infantry]!).toBeGreaterThan(without.rewards[infantry]!);
  });

  it("plays both sides of a duel with networks, each from its own entry", async () => {
    const game = new FakeArmata([]);
    const red = fakeContext(1);
    expect(red.me.side).toBe("red");
    const result = await playArmataMatch({
      game,
      blue: { context: fakeContext(), player: "blue-1", brains: brains("infantry", 1) },
      red: { context: red, player: "red-1", brains: brains("infantry", 1) },
      hidden: HIDDEN,
      rewards: DEFAULT_REWARDS,
      duration: 20,
    });
    const redOrders = game.sent.flatMap((step) => step.orders).filter((each) => each.side === "red");
    expect(redOrders.some((each) => each.order.kind === "confirm_purchase" && each.order.variant === "eastern_rifle_squad")).toBe(true);
    expect(result.rewards).toHaveLength(KINDS.length + 1);
  });
});
