import { describe, expect, it } from "vitest";
import type { CommanderOrder, Point } from "@/schemas/armata/orders";
import type { BattleContext, OwnSummary, Situation, UnitInfo } from "@/lib/armata/situation";
import { distance } from "@/lib/armata/situation";
import { emptyMemory } from "@/lib/armata/commanders/types";
import { SCRIPTED_REPLY, ScriptedCommander, TacticianCommander, carrierOf, classOf, slotAt } from "@/lib/armata/commanders/tactician";

// a catalogue shaped like the game's (2026-12-07): what matters is roles, seats, reach, hull, cost
const unit = (name: string, category: string, cost: number, roles: string[], more: Partial<UnitInfo> = {}): UnitInfo => ({
  name,
  category,
  roles,
  cost,
  maxHp: 100,
  squadSize: null,
  seats: null,
  sightM: null,
  rangeM: 650,
  minRangeM: 0,
  indirect: false,
  deploys: false,
  ...more,
});
const UNITS: Record<string, UnitInfo> = {
  m1e3: unit("M1E3 Abrams", "veh", 500, ["mbt"], { maxHp: 200, rangeM: 750 }),
  hmmwv: unit("M1151 HMMWV", "veh", 90, ["light_vehicle"], { maxHp: 45, seats: 3, rangeM: 500 }),
  shorad: unit("Stryker M-SHORAD", "sup", 170, ["air_defense"], { maxHp: 120, rangeM: 1000 }),
  apache: unit("AH-64E Apache", "hel", 410, ["helicopter"], { maxHp: 150 }),
  bradley: unit("M2A4 Bradley", "veh", 220, ["light_vehicle"], { maxHp: 90, seats: 8, rangeM: 900 }),
  stryker: unit("Stryker ICV", "veh", 140, ["light_vehicle"], { maxHp: 70, seats: 8, rangeM: 500 }),
  lavat: unit("LAV-AT", "veh", 180, ["light_vehicle"], { maxHp: 70, rangeM: 900 }),
  marines: unit("Marine Squad", "inf", 110, ["infantry"], { maxHp: null, squadSize: 8, rangeM: null }),
  tow: unit("TOW Team", "inf", 130, ["at"], { maxHp: null, squadSize: 3, rangeM: null }),
  uh60: unit("UH-60M Black Hawk", "hel", 190, ["helicopter"], { maxHp: 90, seats: 8, rangeM: 300 }),
  himars: unit("HIMARS GMLRS", "sup", 320, ["artillery"], { rangeM: 2000, indirect: true, deploys: true }),
  hemtt: unit("M977 HEMTT", "sup", 150, ["logistics"], { rangeM: null, deploys: true }),
  f35: unit("F-35B", "air", 480, ["recon"], { maxHp: 120, rangeM: 900 }),
  // theirs
  t14: unit("T-14 Armata", "veh", 480, ["mbt"], { maxHp: 200, rangeM: 750 }),
  ka52: unit("Ka-52M", "hel", 410, ["helicopter"], { maxHp: 150 }),
  pantsir: unit("Pantsir-SM", "sup", 230, ["air_defense"], { maxHp: 120, rangeM: 1500, deploys: true }),
  btr: unit("BTR-82A", "veh", 130, ["light_vehicle"], { maxHp: 70, seats: 8 }),
  tigr: unit("Tigr-M", "rec", 90, ["recon"], { maxHp: 45, seats: 3, rangeM: 500 }),
};
const SHOP = ["m1e3", "hmmwv", "shorad", "apache", "bradley", "stryker", "lavat", "marines", "tow", "uh60", "himars", "hemtt", "f35"];

const context: BattleContext = {
  me: { index: 0, id: "blue-1", side: "blue", faction: "us" },
  enemySide: "red",
  players: [],
  tickHz: 30,
  mapSize: [1800, 1800],
  home: [1000, 1790],
  enemyHome: [1000, 10],
  objectives: [],
  shop: SHOP.map((key) => ({ key, name: UNITS[key]!.name, category: UNITS[key]!.category, cost: UNITS[key]!.cost!, roles: UNITS[key]!.roles, seats: UNITS[key]!.seats })),
  units: UNITS,
  rules: { ordersPerS: 30, noteMaxBytes: null, captureS: 20, maxUnits: 30, preparationS: 60, creditsPerMinute: 200 },
};

const OBJECTIVES: Point[] = [
  [1000, 1300],
  [400, 900],
  [1600, 900],
];

function situation(patch: Partial<Situation> = {}, credits = 0): Situation {
  return {
    tick: 3000,
    timeS: 100,
    phase: "active",
    preparationRemainingS: null,
    scores: { us: 0, them: 0 },
    result: null,
    wallet: { credits, incomePerMinute: 200, units: patch.own?.length ?? 0, cap: 30, pending: [] },
    offered: null,
    objectives: OBJECTIVES.map((at, index) => ({
      id: `o${index}`,
      at,
      owner: null,
      capturing: null,
      progress: 0,
      contested: false,
      fromHome: Math.round(distance(at, context.home)),
    })),
    own: [],
    enemies: [],
    contacts: [],
    notes: [],
    ...patch,
  };
}

const own = (id: number, kind: string, at: Point, more: Partial<OwnSummary> = {}): OwnSummary => ({
  id,
  kind,
  name: UNITS[kind]!.name,
  category: UNITS[kind]!.category,
  at,
  health: 100,
  state: "idle",
  ...more,
});
const enemy = (id: number, kind: string, at: Point) => ({ id, kind, name: UNITS[kind]!.name, category: UNITS[kind]!.category, cost: UNITS[kind]!.cost, at });

const purchases = (orders: CommanderOrder[]) => orders.flatMap((order) => (order.kind === "confirm_purchase" ? [order] : []));
const goals = (orders: CommanderOrder[]) => {
  const out = new Map<number, Point>();
  for (const order of orders) if (order.kind === "attack_move" || order.kind === "move") for (const id of order.units) out.set(id, order.goal);
  return out;
};

describe("tactician: what a unit is for", () => {
  it("tells the classes apart from the catalogue alone", () => {
    const of = (key: string) => classOf(UNITS[key]);
    expect([of("m1e3"), of("t14"), of("hmmwv"), of("tigr"), of("shorad"), of("pantsir")]).toEqual(["tank", "tank", "runner", "runner", "aa", "shield"]);
    expect([of("apache"), of("uh60"), of("bradley"), of("stryker"), of("lavat")]).toEqual(["attack_heli", "lift", "ifv", "apc", "hunter"]);
    expect([of("marines"), of("tow"), of("himars"), of("hemtt"), of("f35")]).toEqual(["rifles", "at_team", "arty", "supply", "jet"]);
  });

  it("reads which carrier a squad rides", () => {
    expect(carrierOf(own(1, "marines", [0, 0], { inside: "inside carrier 12" }))).toBe(12);
    expect(carrierOf(own(1, "marines", [0, 0], { inside: "entering building 147" }))).toBeNull();
    expect(carrierOf(own(1, "marines", [0, 0]))).toBeNull();
  });
});

describe("tactician: spacing", () => {
  it("gives each unit at an objective a spot of its own, 24 m or more apart, inside the 50 m circle", () => {
    const spots = Array.from({ length: 13 }, (_, slot) => slotAt([500, 500], slot, 0.3));
    for (const spot of spots) expect(distance(spot, [500, 500])).toBeLessThanOrEqual(45);
    for (let a = 0; a < spots.length; a++) for (let b = a + 1; b < spots.length; b++) expect(distance(spots[a]!, spots[b]!)).toBeGreaterThanOrEqual(23);
  });
});

describe("tactician: buying", () => {
  it("opens with the two best tanks, sent where they are most wanted, and moves nothing in preparation", () => {
    const decision = new TacticianCommander().play(context, situation({ phase: "preparation", preparationRemainingS: 50, own: [own(1, "hmmwv", [1000, 1700])] }, 1000));
    expect(purchases(decision.orders).map((order) => order.variant)).toEqual(["m1e3", "m1e3"]);
    expect(purchases(decision.orders)[0]!.destination).toEqual(OBJECTIVES[0]);
    expect(decision.orders.some((order) => order.kind === "attack_move" || order.kind === "move")).toBe(false);
    expect(decision.explanation).toContain("Buying M1E3 Abrams, M1E3 Abrams");
  });

  it("puts infantry aboard: an IFV is bought with a squad riding in it, an anti-tank team once armour is seen", () => {
    const tactics = { opening: [], mix: { tank: 0, runner: 0, aa: 0, attack_heli: 0, ifv: 1, hunter: 0 } };
    const quiet = new TacticianCommander(tactics).play(context, situation({}, 700));
    expect(purchases(quiet.orders)[0]).toMatchObject({ variant: "marines", carrier: "bradley" });
    const armour = new TacticianCommander({ ...tactics, adapt: 0 }).play(context, situation({ enemies: [enemy(90, "t14", [1000, 900])] }, 700));
    expect(purchases(armour.orders)[0]).toMatchObject({ variant: "tow", carrier: "bradley" });
  });

  it("buys against what is seen: air defence against their helicopters, no helicopters into their air defence", () => {
    const base = { opening: [], mix: { tank: 1, runner: 0, aa: 0, attack_heli: 1, ifv: 0, hunter: 0 } };
    const helicopters = [enemy(90, "ka52", [1000, 900]), enemy(91, "ka52", [1000, 950])];
    const againstAir = purchases(new TacticianCommander(base).play(context, situation({ enemies: helicopters }, 3000)).orders);
    expect(againstAir.filter((order) => order.variant === "shorad").length).toBeGreaterThanOrEqual(2);
    const shielded = [enemy(92, "pantsir", [1000, 700]), enemy(93, "pantsir", [1100, 700])];
    const againstAirDefence = purchases(new TacticianCommander(base).play(context, situation({ enemies: shielded }, 3000)).orders);
    expect(againstAirDefence.some((order) => order.variant === "apache")).toBe(false);
    expect(againstAirDefence.some((order) => order.variant === "m1e3")).toBe(true);
  });

  it("flies a squad to the farthest objective we don't hold, lands it there, and sends the empty helicopter home", () => {
    const commander = new TacticianCommander({ opening: ["squad@lift"], mix: { tank: 0, runner: 0, aa: 0, attack_heli: 0, ifv: 0, hunter: 0 } });
    const bought = purchases(commander.play(context, situation({}, 400)).orders);
    expect(bought).toEqual([{ kind: "confirm_purchase", variant: "marines", carrier: "uh60", destination: OBJECTIVES[1] }]);
    const flying = [own(5, "uh60", [700, 1300]), own(6, "marines", [700, 1300], { inside: "inside carrier 5" })];
    expect(commander.play(context, situation({ own: flying })).orders).toContainEqual({ kind: "move", units: [5], goal: OBJECTIVES[1] });
    const landed = [own(5, "uh60", [420, 920]), own(6, "marines", [420, 920], { inside: "inside carrier 5" })];
    expect(commander.play(context, situation({ own: landed })).orders).toContainEqual({ kind: "unload", units: [5], goal: OBJECTIVES[1] });
    const empty = [own(5, "uh60", [420, 920]), own(6, "marines", [410, 905])];
    expect(commander.play(context, situation({ own: empty })).orders).toContainEqual({ kind: "refund", units: [5] });
  });
  it("keeps anti-tank teams on an objective of ours, so the enemy can't win by holding them all", () => {
    const commander = new TacticianCommander({ opening: [], anchor: 2 });
    const held = situation().objectives.map((objective, index) => (index === 1 ? { ...objective, owner: "us" as const } : objective));
    const bought = purchases(commander.play(context, situation({ objectives: held }, 300)).orders);
    expect(bought.map((order) => order.variant)).toEqual(["tow", "tow"]);
    expect(bought[0]!.destination).toEqual(OBJECTIVES[1]);
    const teams = [own(1, "tow", [1000, 1700]), own(2, "tow", [1000, 1700]), own(3, "m1e3", [1000, 1700])];
    const sent = goals(commander.play(context, situation({ objectives: held, own: teams })).orders);
    expect(distance(sent.get(1)!, OBJECTIVES[1]!)).toBeLessThanOrEqual(50);
    expect(distance(sent.get(2)!, OBJECTIVES[1]!)).toBeLessThanOrEqual(50);
    // the tank covers an objective we don't hold
    expect(distance(sent.get(3)!, OBJECTIVES[1]!)).toBeGreaterThan(50);
  });
});

describe("tactician: the army", () => {
  const army = [
    own(1, "m1e3", [1000, 1700]),
    own(2, "m1e3", [1010, 1700]),
    own(3, "hmmwv", [990, 1700]),
    own(4, "hmmwv", [980, 1700]),
    own(5, "m1e3", [1020, 1700]),
  ];

  it("covers every objective we don't hold, then weights the rest by the enemies about, each on a spot of its own", () => {
    const decision = new TacticianCommander({ spread: true }).play(context, situation({ own: army, enemies: [enemy(90, "t14", [1600, 700])] }));
    const sent = goals(decision.orders);
    expect(sent.size).toBe(5);
    const at = OBJECTIVES.map((objective) => [...sent.values()].filter((goal) => distance(goal, objective) <= 50).length);
    expect(at.every((count) => count >= 1)).toBe(true);
    // the objective with the T-14 about gets the extra ones
    expect(at[2]).toBeGreaterThan(at[1]!);
    const spots = [...sent.values()];
    for (let a = 0; a < spots.length; a++) for (let b = a + 1; b < spots.length; b++) expect(distance(spots[a]!, spots[b]!)).toBeGreaterThan(20);
  });

  it("doesn't repeat an order a unit is carrying out", () => {
    const commander = new TacticianCommander();
    commander.play(context, situation({ own: army }));
    const moving = army.map((unit) => ({ ...unit, state: "moving", order: "attack_move → [1000, 1300]" }));
    expect(goals(commander.play(context, situation({ own: moving, tick: 3600, timeS: 120 })).orders).size).toBe(0);
  });

  it("unloads an IFV's squad once at its objective", () => {
    const commander = new TacticianCommander({ focus: false });
    const riding = [own(7, "bradley", [1000, 1700]), own(8, "marines", [1000, 1700], { inside: "inside carrier 7" })];
    commander.play(context, situation({ own: riding }));
    const arrived = [own(7, "bradley", [1010, 1320], { state: "moving" }), own(8, "marines", [1010, 1320], { inside: "inside carrier 7" })];
    const decision = commander.play(context, situation({ own: arrived }));
    expect(decision.orders).toContainEqual({ kind: "unload", units: [7], goal: OBJECTIVES[0] });
  });

  it("focuses fire on the most dangerous enemy in reach, and lets it fire rather than send it on", () => {
    const commander = new TacticianCommander({ focus: true });
    const tanks = [own(1, "m1e3", [1000, 1310]), own(2, "m1e3", [1020, 1310])];
    const enemies = [enemy(90, "btr", [1000, 1000]), enemy(91, "t14", [1050, 900])];
    const first = commander.play(context, situation({ own: tanks, enemies }));
    expect(first.orders).toContainEqual({ kind: "attack", units: [1], target: { kind: "identified", id: 91 } });
    const second = commander.play(context, situation({ own: tanks.map((tank) => ({ ...tank, state: "engaging" })), enemies }));
    expect(second.orders.filter((order) => order.kind === "attack" || order.kind === "attack_move")).toEqual([]);
  });

  it("pops smoke when a vehicle is hit with enemies about", () => {
    const commander = new TacticianCommander({ smoke: true });
    const tank = own(1, "m1e3", [1000, 1310], { smoke: 2 });
    const enemies = [enemy(91, "t14", [1050, 700])];
    commander.play(context, situation({ own: [tank], enemies }));
    const hit = commander.play(context, situation({ own: [{ ...tank, health: 70 }], enemies }));
    expect(hit.orders).toContainEqual({ kind: "pop_smoke", units: [1] });
  });

  it("keeps helicopters short of an objective where their air defence is seen", () => {
    const decision = new TacticianCommander({ open: 0 }).play(
      context,
      situation({
        objectives: situation().objectives.map((objective, index) => ({ ...objective, owner: index === 0 ? null : ("us" as const) })),
        own: [own(1, "apache", [1000, 1700])],
        enemies: [enemy(92, "pantsir", [1000, 900])],
      }),
    );
    const goal = goals(decision.orders).get(1)!;
    expect(distance(goal, OBJECTIVES[0]!)).toBeGreaterThan(400);
  });
});

describe("scripted commander", () => {
  it("does nothing once the battle is decided", async () => {
    const decided = situation({ result: "won", own: [own(1, "m1e3", [1000, 1700])] }, 1000);
    expect((await new ScriptedCommander().decide({ context, situation: decided, memory: emptyMemory(), instructions: [] })).orders).toEqual([]);
  });

  it("answers a new instruction that it can't read them, and stays quiet otherwise", async () => {
    const commander = new ScriptedCommander();
    const ask = (fresh: boolean) => commander.decide({ context, situation: situation(), memory: emptyMemory(), instructions: [{ id: 1, text: "Focus red-2", fresh }] });
    expect((await ask(true)).reply).toBe(SCRIPTED_REPLY);
    expect((await ask(false)).reply).toBe("");
  });
});
