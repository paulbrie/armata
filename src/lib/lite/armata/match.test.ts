import { describe, expect, it } from "vitest";
import { paramCount } from "../brain";
import { DEFAULT_REWARDS } from "../defaults";
import { ARMATA_KINDS as KINDS, type ArmataKind as UnitKind } from "./kinds";
import { ARMATA_COMMANDER_NET, COMMANDER_FEATURES, COUNTER_OUT, purchaseOf, RESELL_OUT, SPEND_OUT, ZONES } from "./commander-net";
import { ARMATA_LAYOUT } from "./trainer";
import { FakeArmata, fakeContext } from "./fake-armata.test-helper";
import { place, sideFrame, strengthOf, turn } from "./frame";
import { engineFaction, kindOfInfo, kindOfKey, networkArmy, squadCarrierOf, threatOf, variantsOf } from "./kinds";
import { RuleExpert } from "./rules";
import { playArmataMatch } from "./match";
import { AIM_OUT, ARMATA_UNIT_NET, COVER_OUT, intentOf, UNIT_FEATURES, UNIT_OUTPUTS } from "./unit-net";

const HIDDEN = 4;

/** A network that says only its output biases: `biases[o]` (tanh'd), whatever it sees. */
function biased(shape: { inputs: number; outputs: number }, biases: Record<number, number>, hidden = HIDDEN): Float32Array {
  const params = new Float32Array(paramCount(hidden, shape));
  const base = shape.inputs * hidden;
  for (const [output, bias] of Object.entries(biases)) params[base + Number(output) * (hidden + 1) + hidden] = bias;
  return params;
}

/** Units that go where they're sent; a commander that sends every kind to `zone` and buys `kind` whenever it can. */
function brains(buy: UnitKind, zone: number, hidden = HIDDEN): Float32Array[] {
  const unit = biased(ARMATA_UNIT_NET, { 0: 1 }, hidden);
  const commander: Record<number, number> = {};
  KINDS.forEach((_, k) => (commander[k * (ZONES + 1) + zone] = 1));
  const buyBase = KINDS.length * (ZONES + 1);
  commander[buyBase + KINDS.indexOf(buy)] = 1;
  commander[buyBase + KINDS.length] = 1;
  return [...KINDS.map(() => unit), biased(ARMATA_COMMANDER_NET, commander, hidden)];
}

describe("lite on Armata (#733)", () => {
  it("feeds the next unit decision and commander from neural pilots only", async () => {
    for (const links of ["specialists", "off"] as const) {
      const nets = brains("infantry", 2);
      const pilot = nets[0]!;
      for (const name of ["help", "AA cover"] as const)
        pilot[ARMATA_UNIT_NET.inputs * HIDDEN + UNIT_OUTPUTS.indexOf(name) * (HIDDEN + 1) + HIDDEN] = 1;
      let help = 0;
      let aa = 0;
      await playArmataMatch({
        game: new FakeArmata(),
        blue: { context: fakeContext(), player: "blue-1", brains: nets, links, filterRequests: false },
        red: null, hidden: HIDDEN, rewards: DEFAULT_REWARDS, duration: 120,
        onLook: ({ seats }) => {
          for (const decision of seats.blue.decisions.values()) help = Math.max(help, decision.input[UNIT_FEATURES.indexOf("request: help")]!);
          aa = Math.max(aa, seats.blue.commanderInput.at(-2)!);
        },
      });
      expect(help).toBeCloseTo(links === "off" ? 0 : Math.tanh(1));
      expect(aa).toBeCloseTo(help);
    }
  });

  it("counts any of Armata's units as one of lite's kinds, and buys the faction's own machine of each", () => {
    expect(kindOfInfo({ category: "veh", roles: ["mbt"], seats: null })).toBe("tank");
    expect(kindOfInfo({ category: "veh", roles: ["light_vehicle"], seats: 8 })).toBe("transport");
    expect(kindOfInfo({ category: "sup", roles: ["artillery"], seats: null })).toBe("artillery");
    expect(kindOfInfo({ category: "sup", roles: ["air_defense"], seats: null })).toBe("airDefense");
    expect(kindOfInfo({ category: "inf", roles: ["air_defense"], seats: null })).toBe("airDefense");
    expect(kindOfInfo({ category: "sup", roles: ["logistics"], seats: null })).toBe("supply");
    expect(kindOfInfo({ category: "air", roles: ["recon"], seats: null })).toBe("aircraft");
    expect(kindOfInfo({ category: "rec", roles: ["recon"], seats: null })).toBe("infantry");
    expect(kindOfKey(fakeContext().units, "us_m1_abrams_sep_v3_trophy")).toBe("tank");
    expect(variantsOf("eastern").tank).toBe("eastern_t_90_t_90m_proryv");
    expect(variantsOf(null).transport).toBe("us_m2_bradley_ifv_m2a4");
  });

  it("buys Russia's and China's machines, and says Eastern to the networks and Russia to the engine (#967)", () => {
    // armata.game's api 3 build: Eastern's units became Russia's, the same machines renamed
    for (const kind of KINDS) expect(variantsOf("russia")[kind]).toBe(variantsOf("eastern")[kind].replace(/^eastern_/, "russia_"));
    expect(squadCarrierOf("russia")).toBe("russia_bmp_ifv_family_bmp_3");
    // China's own roster, its squads Russia's rifle squads aboard its wheeled IFV
    expect(variantsOf("china").infantry).toBe("russia_rifle_squad");
    expect(variantsOf("china").tank).toBe("china_type_99_ztz_99a");
    expect(squadCarrierOf("china")).toBe("china_zbl_08_wheeled_ifv");
    for (const army of ["us", "europe", "eastern"]) expect(networkArmy(engineFaction(army))).toBe(army);
    expect(engineFaction("eastern")).toBe("russia");
    expect(networkArmy("china")).toBe("china");
    expect(networkArmy(null)).toBeNull();
  });

  it("gives a seat playing Russia the networks' Eastern army input (#967)", async () => {
    const context = fakeContext();
    const russian = { ...context, me: { ...context.me, faction: "russia" } };
    let input: number[] = [];
    await playArmataMatch({
      game: new FakeArmata(),
      blue: { context: russian, player: "blue-1", brains: brains("infantry", 2) },
      red: null, hidden: HIDDEN, rewards: DEFAULT_REWARDS, duration: 30,
      onLook: ({ seats }) => {
        input = Array.from(seats.blue.commanderInput);
      },
    });
    const army = (name: string) => input[COMMANDER_FEATURES.indexOf(`army: ${name}`)];
    expect([army("us"), army("europe"), army("eastern")]).toEqual([0, 0, 1]);
  });

  it("turns the field so each side looks at it from its own entry", () => {
    const blue = sideFrame(fakeContext(0));
    // blue enters at the bottom (y 1490), red at the top: blue's ahead is up the map, its across is +x (its left: Armata's y points north, so y 1490 is the top on armata.game)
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
    const pick = purchaseOf(out, () => true, [2, 1, 0, 0, 0, 0, 0]);
    expect(["helicopter", "transport", "artillery", "airDefense", "supply"]).toContain(pick?.kind);
    // tanks wanted most: a tank, unless none can be bought now
    out[buyBase + 1] = 1;
    expect(purchaseOf(out, () => true, [0, 0, 0, 0, 0, 0, 0])).toEqual({ kind: "tank", counters: null });
    expect(purchaseOf(out, (kind) => kind !== "tank", [0, 0, 0, 0, 0, 0, 0])?.kind).not.toBe("tank");
    out[buyBase + KINDS.length] = -0.1;
    expect(purchaseOf(out, () => true, [0, 0, 0, 0, 0, 0, 0])).toBeNull();
  });

  it("starts a fresh commander leaning to spend (not to resell), a fresh unit leaning to go", () => {
    const commander = ARMATA_LAYOUT.fresh("commander", HIDDEN, () => 0.5);
    const bias = (output: number) => commander[ARMATA_COMMANDER_NET.inputs * HIDDEN + output * (HIDDEN + 1) + HIDDEN]!;
    expect(bias(SPEND_OUT)).toBeCloseTo(0.3);
    expect(Math.abs(bias(RESELL_OUT))).toBeLessThan(0.3);
    const unit = ARMATA_LAYOUT.fresh("reserve", HIDDEN, () => 0.5);
    expect(unit[ARMATA_UNIT_NET.inputs * HIDDEN + HIDDEN]).toBeCloseTo(0.55);
  });

  it("spends credits past SPEND_ANYWAY whatever its spend output says, and saves below them as it says", () => {
    const out = new Array<number>(ARMATA_COMMANDER_NET.outputs).fill(0);
    out[SPEND_OUT] = -0.8;
    expect(purchaseOf(out, () => true, [0, 0, 0, 0, 0, 0, 0])).toBeNull();
    expect(purchaseOf(out, () => true, [0, 0, 0, 0, 0, 0, 0], {}, true)).not.toBeNull();
  });

  it("picks the largest of go, engage, hold and back", () => {
    expect(intentOf([0.1, 0.5, -1, 0.2, 1, 1])).toBe("engage");
    expect(intentOf([0, 0, 0, 0.01, 0, 0])).toBe("back");
  });

  it("buys, says ready, sends its units to the zone, and is paid for what they destroy", async () => {
    const game = new FakeArmata();
    // the crossroads is the left-hand zone as blue faces red (hill, bridge, crossroads: in the zones' order, right to left)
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

  it("keeps a drill's count of a kind its network never buys (#930), bought first, and then buys as it chooses", async () => {
    // (credits for the drill's tanks and more: the fake pays no income)
    const game = Object.assign(new FakeArmata(), { credits: 4000 });
    const result = await playArmataMatch({
      game,
      blue: { context: fakeContext(), player: "blue-1", brains: brains("infantry", 2), drill: { tank: 2 } },
      red: null,
      hidden: HIDDEN,
      rewards: DEFAULT_REWARDS,
      duration: 120,
    });
    const purchases = game.sent.flatMap((step) => step.orders.map((each) => each.order)).filter((order) => order.kind === "confirm_purchase");
    expect(purchases.slice(0, 2).map((order) => kindOfKey(fakeContext().units, String(order.variant)))).toEqual(["tank", "tank"]);
    expect(result.bought.tank).toBeGreaterThanOrEqual(2);
    expect(result.bought.infantry).toBeGreaterThan(0);
    // without one: no tank
    const free = await playArmataMatch({ game: Object.assign(new FakeArmata(), { credits: 4000 }), blue: { context: fakeContext(), player: "blue-1", brains: brains("infantry", 2) }, red: null, hidden: HIDDEN, rewards: DEFAULT_REWARDS, duration: 120 });
    expect(free.bought.tank).toBe(0);
  });

  it("plays past its length when told to stop later (#945: the home page's battle), its networks reading the time as its end", async () => {
    const longest = async (stopAfterS?: number) => {
      let fightingS = 0;
      await playArmataMatch({ game: new FakeArmata(), blue: { context: fakeContext(), player: "blue-1", brains: brains("infantry", 2) }, red: null, hidden: HIDDEN, rewards: DEFAULT_REWARDS, duration: 30, ...(stopAfterS ? { stopAfterS } : {}), onLook: (look) => (fightingS = Math.max(fightingS, look.fightingS)) });
      return fightingS;
    };
    expect(await longest()).toBeLessThan(40);
    expect(await longest(90)).toBeGreaterThanOrEqual(85);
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
    const quiet = { ...DEFAULT_REWARDS, follow: 0, cover: 0, support: 0, take: 0, teamKill: 0, teamLoss: 0 };
    const taken = await play({ ...quiet, loiter: 0, teamZone: 100 });
    // the zone taken, once (holding a quiet zone pays nothing, however high its weight)
    expect(taken.zones.blue).toBe(1);
    expect(taken.rewards[KINDS.length]).toBe(DEFAULT_REWARDS.capture);
    // the squads and Bradleys standing there beyond the first two pay for it
    const loitering = await play({ ...quiet, loiter: -1 });
    const units = (result: typeof taken) => result.rewards.slice(0, KINDS.length).reduce((sum, value) => sum + value, 0);
    expect(units(taken)).toBe(0);
    expect(units(loitering)).toBeLessThan(0);
    // standing in the zone while it isn't ours yet (taking it) pays
    const taking = await play({ ...quiet, loiter: 0, take: 1 });
    expect(units(taking)).toBeGreaterThan(0);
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

  it("counters what it has identified when its network says so (air defence against a helicopter), and pays the counter more for hurting it", async () => {
    // an enemy helicopter at the crossroads, where West sends everything
    const nets = brains("tank", 2);
    nets[KINDS.length]![ARMATA_COMMANDER_NET.inputs * HIDDEN + COUNTER_OUT * (HIDDEN + 1) + HIDDEN] = 1;
    const play = (counter: number) => {
      // a tough one: it lasts until the air defence comes
      const game = new FakeArmata([{ kind: "eastern_ka_52_alligator_ka_52m", at: [888, 900], hp: 20_000 }]);
      return playArmataMatch({ game, blue: { context: fakeContext(), player: "blue-1", brains: nets }, red: null, hidden: HIDDEN, rewards: { ...DEFAULT_REWARDS, counter }, duration: 150 }).then((result) => ({ game, result }));
    };
    const { game, result } = await play(10);
    const purchases = game.sent.flatMap((step) => step.orders.map((each) => each.order)).filter((order) => order.kind === "confirm_purchase");
    // first the mix it wants (tanks: nothing identified yet), then the answer to the helicopter once it's seen
    expect(purchases[0]!.variant).toBe("us_m1_abrams_sep_v3_trophy");
    expect(purchases.some((order) => order.variant === "us_stryker_m_shorad_gun_and_missile_air_defense_vehicle")).toBe(true);
    expect(result.bought.airDefense).toBeGreaterThan(0);
    const air = KINDS.indexOf("airDefense");
    const { result: plain } = await play(0);
    expect(result.rewards[air]!).toBeGreaterThan(plain.rewards[air]!);
  });

  it("resells its least useful unit when its network says so: one standing beyond a quiet zone's garrison", async () => {
    const nets = brains("infantry", 2);
    nets[KINDS.length]![ARMATA_COMMANDER_NET.inputs * HIDDEN + RESELL_OUT * (HIDDEN + 1) + HIDDEN] = 1;
    const game = new FakeArmata([]);
    const result = await playArmataMatch({ game, blue: { context: fakeContext(), player: "blue-1", brains: nets }, red: null, hidden: HIDDEN, rewards: DEFAULT_REWARDS, duration: 150 });
    const refunds = game.sent.flatMap((step) => step.orders.map((each) => each.order)).filter((order) => order.kind === "refund");
    expect(refunds.length).toBeGreaterThan(0);
    // at most one every 30 s
    expect(refunds.length).toBeLessThanOrEqual(Math.ceil(150 / 30));
    expect(game.refunded.length).toBe(refunds.length);
    expect(result.refused).toBe(0);
    // a unit resold drives home: nothing more is asked of it
    const refundedAt = new Map(game.sent.flatMap((step) => step.orders.filter((each) => each.order.kind === "refund").map((each) => [(each.order.units as number[])[0]!, step.tick] as const)));
    for (const step of game.sent) {
      for (const each of step.orders) {
        if (each.order.kind === "refund") continue;
        for (const id of (each.order.units as number[] | undefined) ?? []) {
          const at = refundedAt.get(id);
          expect(at === undefined || step.tick <= at).toBe(true);
        }
      }
    }
  });

  it("sends a unit back to be recycled when a rule built by hand says so (#945), and asks nothing more of it", async () => {
    const recycleInfantry = new RuleExpert({ name: "Recycle", kinds: ["infantry"], rules: [{ when: [{ input: "battleTime", op: ">", value: 30 }], then: "recycle" }], otherwise: "go" });
    const game = new FakeArmata([]);
    const result = await playArmataMatch({ game, blue: { context: fakeContext(), player: "blue-1", brains: brains("infantry", 1), experts: [recycleInfantry] }, red: null, hidden: HIDDEN, rewards: DEFAULT_REWARDS, duration: 150 });
    const refunds = game.sent.flatMap((step) => step.orders.map((each) => ({ tick: step.tick, order: each.order }))).filter((each) => each.order.kind === "refund");
    expect(refunds.length).toBeGreaterThan(0);
    expect(game.refunded.length).toBe(refunds.flatMap((each) => each.order.units as number[]).length);
    expect(result.refused).toBe(0);
    const refundedAt = new Map(refunds.flatMap((each) => (each.order.units as number[]).map((id) => [id, each.tick] as const)));
    for (const step of game.sent)
      for (const each of step.orders) {
        if (each.order.kind === "refund") continue;
        for (const id of (each.order.units as number[] | undefined) ?? []) {
          const at = refundedAt.get(id);
          expect(at === undefined || step.tick <= at).toBe(true);
        }
      }
  });

  it("plays a unit by its network when its rule set's rows don't hold and its otherwise is its network (#945)", async () => {
    const never = new RuleExpert({ name: "Never", kinds: ["infantry"], rules: [{ when: [{ input: "life", op: "<", value: 0 }], then: "recycle" }], otherwise: "network" });
    const sentOf = async (experts: RuleExpert[]) => {
      const game = new FakeArmata([]);
      await playArmataMatch({ game, blue: { context: fakeContext(), player: "blue-1", brains: brains("infantry", 1), experts }, red: null, hidden: HIDDEN, rewards: DEFAULT_REWARDS, duration: 90 });
      return JSON.stringify(game.sent.map((step) => step.orders.map((each) => each.order)));
    };
    expect(await sentOf([never])).toBe(await sentOf([]));
  });

  it("pays a supply truck for what it gives back to the friends it reaches, and sends it to them", async () => {
    // tanks that take the field hurt, and a supply truck whose network drives it to them ("engage") and sets it up
    const nets = brains("tank", 2);
    const commander = nets[KINDS.length]!;
    const buy = (kind: (typeof KINDS)[number], value: number) => (commander[ARMATA_COMMANDER_NET.inputs * HIDDEN + (KINDS.length * (ZONES + 1) + KINDS.indexOf(kind)) * (HIDDEN + 1) + HIDDEN] = value);
    buy("tank", 1);
    buy("supply", 1);
    nets[KINDS.indexOf("supply")] = biased(ARMATA_UNIT_NET, { 1: 1 });
    const game = new FakeArmata([]);
    game.spawnStrength = 0.5;
    const result = await playArmataMatch({ game, blue: { context: fakeContext(), player: "blue-1", brains: nets }, red: null, hidden: HIDDEN, rewards: { ...DEFAULT_REWARDS, loiter: 0 }, duration: 150 });
    expect(result.bought.supply).toBeGreaterThan(0);
    expect(result.rewards[KINDS.indexOf("supply")]!).toBeGreaterThan(0);
  });

  it("buys even when its network won't spend, and pays the commander for the score margin it gains or loses", async () => {
    // a commander whose spend says save: its 1,000 credits are spent anyway; its units take the crossroads
    const nets = brains("infantry", 2);
    nets[KINDS.length]![ARMATA_COMMANDER_NET.inputs * HIDDEN + SPEND_OUT * (HIDDEN + 1) + HIDDEN] = -1;
    const game = new FakeArmata([]);
    game.scoring = true;
    const result = await playArmataMatch({ game, blue: { context: fakeContext(), player: "blue-1", brains: nets }, red: null, hidden: HIDDEN, rewards: { ...DEFAULT_REWARDS, capture: 0, teamZone: 0, score: 1, win: 0, teamWin: 0 }, duration: 150 });
    expect(Object.values(result.bought).reduce((sum, count) => sum + count, 0)).toBeGreaterThan(0);
    expect(result.score.blue).toBeGreaterThan(0);
    // judged as Armata judges it: the score when it was cut (#770: and it says it was cut)
    expect(result.outcome).toBe("won");
    expect(result.decided).toBe(false);
    // Armata ending it before the length: its own result, decided
    const ended = await playArmataMatch({
      game: Object.assign(new FakeArmata([]), { endsAtTick: 600 }),
      blue: { context: fakeContext(), player: "blue-1", brains: nets },
      red: null,
      hidden: HIDDEN,
      rewards: DEFAULT_REWARDS,
      duration: 1800,
    });
    expect(ended).toMatchObject({ outcome: "won", decided: true });
    expect(ended.time).toBeLessThan(1800);
    // the match won pays the commander and each kind that fought
    const paid = await playArmataMatch({
      game: Object.assign(new FakeArmata([]), { scoring: true }),
      blue: { context: fakeContext(), player: "blue-1", brains: nets },
      red: null,
      hidden: HIDDEN,
      rewards: { ...DEFAULT_REWARDS, capture: 0, teamZone: 0, score: 1, win: 100, teamWin: 20 },
      duration: 150,
    });
    expect(paid.rewards[KINDS.length]! - (paid.score.blue - paid.score.red)).toBeCloseTo(100, 0);
    // the commander's pay: the margin it gained (no kills, no losses, no captures paid here)
    expect(result.rewards[KINDS.length]).toBeCloseTo(result.score.blue - result.score.red, 0);
  });

  it("sends helicopters to watch over their zone from behind it, not onto it (they can't take it)", async () => {
    const game = new FakeArmata([]);
    await playArmataMatch({ game, blue: { context: fakeContext(), player: "blue-1", brains: brains("helicopter", 2) }, red: null, hidden: HIDDEN, rewards: DEFAULT_REWARDS, duration: 60 });
    const helicopters = new Set(game.units.filter((unit) => unit.kind === "ah_64e_guardian").map((unit) => unit.id));
    const moves = game.sent.flatMap((step) => step.orders.map((each) => each.order)).filter((order) => order.kind === "move" && (order.units as number[]).some((id) => helicopters.has(id)));
    expect(moves.length).toBeGreaterThan(0);
    // the crossroads (888, 900); West's entry is south of it (y 1490): about 400 m south
    for (const order of moves) {
      const [x, y] = order.goal as [number, number];
      expect(Math.hypot(x - 888, y - 900)).toBeGreaterThan(300);
      expect(y).toBeGreaterThan(900);
    }
  });

  it("counts kills and losses from the views when the match report never comes (a battle cut before its end)", async () => {
    const game = new FakeArmata();
    game.report = false;
    const result = await playArmataMatch({ game, blue: { context: fakeContext(), player: "blue-1", brains: brains("infantry", 2) }, red: null, hidden: HIDDEN, rewards: DEFAULT_REWARDS, duration: 120 });
    expect(result.alive.red).toBe(0);
    // the kill paid to the squads that shot it, and to the commander (by the squad's price: 90 of 200)
    expect(result.rewards[KINDS.indexOf("infantry")]).toBeGreaterThan(DEFAULT_REWARDS.kill + DEFAULT_REWARDS.damage * 0.99);
    expect(result.rewards[KINDS.length]).toBeGreaterThanOrEqual(DEFAULT_REWARDS.teamKill * (90 / 200));
  });

  it.each([
    { what: "a jet that leaves out of fuel", key: "eastern_mig_29_fulcrum_mig_29smt", price: 300 },
    // #769: Armata's AI sends ground units home for a refund (withdrawing, then gone): not ours to count either
    { what: "an IFV sent home for a refund", key: "eastern_bmp_ifv_family_bmp_3", price: 200 },
  ])("counts $what (withdrawing) as neither a kill nor a loss, one gone without it as a kill", async ({ key, price }) => {
    const commanderReward = async (withdraw: boolean) => {
      const game = new FakeArmata([{ kind: key, at: [100, 100] }]);
      game.report = false;
      game.departures.push({ id: game.units[0]!.id, withdrawS: 70, goneS: 75, withdraw });
      const result = await playArmataMatch({ game, blue: { context: fakeContext(), player: "blue-1", brains: brains("infantry", 2) }, red: null, hidden: HIDDEN, rewards: DEFAULT_REWARDS, duration: 120 });
      return result.rewards[KINDS.length]!;
    };
    const left = await commanderReward(true);
    const shotDown = await commanderReward(false);
    // a kill pays the commander its price / 200 of "Enemy destroyed"
    expect(shotDown - left).toBeCloseTo(DEFAULT_REWARDS.teamKill * (price / 200), 5);
  });

  it.each([
    { what: "an enemy tank", key: "us_m1_abrams_sep_v3_trophy", price: 480, armour: true },
    { what: "an enemy IFV", key: "eastern_bmp_ifv_family_bmp_3", price: 200, armour: false },
  ])("pays the commander Armour destroyed for $what only when it's armour, by its price", async ({ key, price, armour }) => {
    const commanderReward = async (armourKill: number) => {
      const game = new FakeArmata([{ kind: key, at: [100, 100] }]);
      game.report = false;
      game.departures.push({ id: game.units[0]!.id, withdrawS: 70, goneS: 75, withdraw: false });
      const result = await playArmataMatch({ game, blue: { context: fakeContext(), player: "blue-1", brains: brains("infantry", 2) }, red: null, hidden: HIDDEN, rewards: { ...DEFAULT_REWARDS, armourKill }, duration: 120 });
      return result.rewards[KINDS.length]!;
    };
    const without = await commanderReward(0);
    const paid = await commanderReward(50);
    expect(paid - without).toBeCloseTo(armour ? 50 * (price / 200) : 0, 5);
  });

  it("counts any of Armata's jets as the aircraft kind, and West buys the F-16C for it", () => {
    const context = fakeContext();
    expect(kindOfKey(context.units, "eastern_mig_29_fulcrum_mig_29smt")).toBe("aircraft");
    expect(threatOf(context.units, "eastern_mig_29_fulcrum_mig_29smt")).toBe("aircraft");
    expect(variantsOf("us").aircraft).toBe("f_16c_block_50");
  });

  it("keeps engaging units on a leash: an enemy far from their spot and out of reach isn't chased", async () => {
    // units that always engage, sent to the crossroads (888, 900); an enemy 700 m east of it, seen on the way
    const nets = brains("infantry", 2);
    for (let k = 0; k < KINDS.length; k += 1) nets[k] = biased(ARMATA_UNIT_NET, { 1: 1 });
    const game = new FakeArmata([{ kind: "eastern_rifle_squad", at: [1590, 900], hp: 20_000 }]);
    await playArmataMatch({ game, blue: { context: fakeContext(), player: "blue-1", brains: nets }, red: null, hidden: HIDDEN, rewards: DEFAULT_REWARDS, duration: 90 });
    const orders = game.sent.flatMap((step) => step.orders.map((each) => each.order));
    expect(orders.some((order) => order.kind === "attack")).toBe(false);
    expect(orders.some((order) => order.kind === "attack_move")).toBe(true);
  });

  it("fires a howitzer when its network says engage, at the enemy its aim outputs weigh highest (#945)", async () => {
    // howitzers coming in at (1000, 1490); a lone BMP-3 390 m north of them, two together 713 m north-east (all in
    // reach and identified from where they arrive: the fake takes no attack order, so they stay there)
    const red = (): { kind: string; at: [number, number]; hp: number }[] => [
      { kind: "eastern_bmp_ifv_family_bmp_3", at: [1000, 1100], hp: 20_000 },
      { kind: "eastern_bmp_ifv_family_bmp_3", at: [1400, 900], hp: 20_000 },
      { kind: "eastern_bmp_ifv_family_bmp_3", at: [1420, 910], hp: 20_000 },
    ];
    const attacks = async (unitNet: Float32Array) => {
      const nets = brains("artillery", 2);
      nets[KINDS.indexOf("artillery")] = unitNet;
      const game = new FakeArmata(red());
      await playArmataMatch({ game, blue: { context: fakeContext(), player: "blue-1", brains: nets }, red: null, hidden: HIDDEN, rewards: DEFAULT_REWARDS, duration: 120 });
      return game.sent.flatMap((step) => step.orders.map((each) => each.order)).flatMap((order) => (order.kind === "attack" ? [(order.target as { id: number }).id] : []));
    };
    // engage, weighing groups: the two together (the nearer of them)
    expect(new Set(await attacks(biased(ARMATA_UNIT_NET, { 1: 1, [AIM_OUT + 1]: 1 })))).toEqual(new Set([2]));
    // engage, its aim outputs at 0 (a network from before #945): the nearest
    expect(new Set(await attacks(biased(ARMATA_UNIT_NET, { 1: 1 })))).toEqual(new Set([1]));
    // hold: it sets up and fires at nothing (Armata's howitzers fire only at a target they're given)
    expect(await attacks(biased(ARMATA_UNIT_NET, { 2: 1 }))).toEqual([]);
  });

  it("keeps a garrison of two at a threatened zone of ours when its kind is sent elsewhere", async () => {
    // four squads of ours at the crossroads (888, 900), which is ours; an enemy 550 m north of it (a threat, out of reach)
    const game = new FakeArmata([{ kind: "eastern_rifle_squad", at: [888, 350], hp: 20_000 }]);
    for (const at of [
      [888, 900],
      [900, 905],
      [880, 930],
      [870, 960],
    ] as [number, number][])
      game.spawn("blue", 0, "rifle_squad", at);
    // the commander sends every kind to the hill (the right zone, the first), and buys nothing
    const nets = brains("infantry", 0);
    nets[KINDS.length]![ARMATA_COMMANDER_NET.inputs * HIDDEN + SPEND_OUT * (HIDDEN + 1) + HIDDEN] = -1;
    game.credits = 0;
    await playArmataMatch({ game, blue: { context: fakeContext(), player: "blue-1", brains: nets }, red: null, hidden: HIDDEN, rewards: DEFAULT_REWARDS, duration: 30 });
    const goals = new Map<number, [number, number]>();
    for (const step of game.sent) for (const each of step.orders) if (each.order.kind === "move" || each.order.kind === "attack_move") for (const id of each.order.units as number[]) goals.set(id, each.order.goal as [number, number]);
    const atCrossroads = [...goals.values()].filter(([x, y]) => Math.hypot(x - 888, y - 900) <= 60).length;
    const toHill = [...goals.values()].filter(([x, y]) => Math.hypot(x - 160, y - 220) <= 60).length;
    expect(atCrossroads).toBe(2);
    expect(toHill).toBe(2);
  });

  it.each([undefined, 8])("plays both sides of a duel from their own entry with East's width %s", async (hidden) => {
    const game = new FakeArmata([]);
    const red = fakeContext(1);
    expect(red.me.side).toBe("red");
    const result = await playArmataMatch({
      game,
      blue: { context: fakeContext(), player: "blue-1", brains: brains("infantry", 1) },
      red: { context: red, player: "red-1", brains: brains("helicopter", 1, hidden), hidden },
      hidden: HIDDEN,
      rewards: DEFAULT_REWARDS,
      duration: 20,
    });
    const firstRedPurchase = game.sent.flatMap((step) => step.orders).find((each) => each.side === "red" && each.order.kind === "confirm_purchase");
    expect(firstRedPurchase?.order.variant).toBe("eastern_ka_52_alligator_ka_52m");
    expect(result.rewards).toHaveLength(KINDS.length + 1);
  });
});
