import { describe, expect, it } from "vitest";
import { DEFAULT_REWARDS } from "../defaults";
import { ARMATA_KINDS as KINDS, type ArmataKind } from "./kinds";
import { ARMATA_COMMANDER_NET, COMMANDER_FEATURES, COUNTER_OUT, kindOrdersOf, purchaseOf, RESELL_OUT, SPEND_OUT, ZONES } from "./commander-net";
import { FakeArmata, fakeContext } from "./fake-armata.test-helper";
import { playArmataMatch } from "./match";
import { BATTERY, COLUMN, DoctrineScript, doctrineWith, PHALANX, pricesOf, SENTINEL, SentinelScript, SCRIPTS, scriptOf } from "./script";
import { LITE_SCRIPTS } from "./script-names";
import { ARMATA_UNIT_NET, FAR_KM, intentOf, RIDE_OUT, UNIT_FEATURES, UNIT_OUTPUTS } from "./unit-net";

const PRICES = Object.fromEntries(KINDS.map((kind) => [kind, Infinity])) as Record<ArmataKind, number>;
Object.assign(PRICES, { tank: 350, infantry: 290, transport: 200, airDefense: 230, supply: 150 });

/** The commander's inputs: zones (owner, taking, enemies near, ahead), credits, and anything else by name. */
function commanderInput(zones: { owner?: number; taking?: number; enemies?: number; ahead: number }[], named: Partial<Record<(typeof COMMANDER_FEATURES)[number], number>> = {}) {
  const input = new Float32Array(ARMATA_COMMANDER_NET.inputs);
  const at = (name: (typeof COMMANDER_FEATURES)[number]) => COMMANDER_FEATURES.indexOf(name);
  zones.forEach((zone, z) => {
    const base = at("zone 1") + z * 8;
    input[base] = 1;
    input[base + 1] = zone.owner ?? 0;
    input[base + 2] = zone.taking ?? 0;
    input[base + 5] = (zone.enemies ?? 0) / 5;
    input[base + 7] = zone.ahead;
  });
  for (const [name, value] of Object.entries(named)) input[at(name as (typeof COMMANDER_FEATURES)[number])] = value!;
  return input;
}

function unitInput(named: Partial<Record<(typeof UNIT_FEATURES)[number], number>>) {
  const input = new Float32Array(ARMATA_UNIT_NET.inputs);
  input[UNIT_FEATURES.indexOf("enemy distance")] = FAR_KM;
  input[UNIT_FEATURES.indexOf("supply distance")] = FAR_KM;
  input[UNIT_FEATURES.indexOf("hurt friend distance")] = FAR_KM;
  input[UNIT_FEATURES.indexOf("seat distance")] = FAR_KM;
  for (const [name, value] of Object.entries(named)) input[UNIT_FEATURES.indexOf(name as (typeof UNIT_FEATURES)[number])] = value!;
  return input;
}

const zoneOf = (out: Float32Array, kind: ArmataKind) => kindOrdersOf(out, ZONES)[KINDS.indexOf(kind)]!.zone;

describe("the Sentinel, a scripted side (#772)", () => {
  it("prices each kind as its faction buys it: a squad with its carrier, a kind not sold at Infinity", () => {
    const prices = pricesOf(fakeContext(1));
    expect(prices.infantry).toBe(90 + 200);
    expect(prices.transport).toBe(200);
    expect(prices.tank).toBe(Infinity);
  });

  it("saves for the tank it wants, then buys it; never resells", () => {
    const script = new SentinelScript(PRICES);
    const out = new Float32Array(ARMATA_COMMANDER_NET.outputs);
    const zones = [{ ahead: 0.6 }, { ahead: 0.4 }, { ahead: 0.7 }];
    script.commander(commanderInput(zones, { credits: 0.3 }), out);
    expect(out[SPEND_OUT]).toBe(-1);
    expect(out[RESELL_OUT]).toBe(-1);
    script.commander(commanderInput(zones, { credits: 0.36 }), out);
    expect(out[SPEND_OUT]).toBe(1);
    expect(purchaseOf(out, (kind) => kind === "tank" || kind === "supply", KINDS.map(() => 0))).toEqual({ kind: "tank", counters: null });
  });

  it("buys air defence against what flies, about one per aircraft and four at most, then its mix again", () => {
    const script = new SentinelScript(PRICES);
    const out = new Float32Array(ARMATA_COMMANDER_NET.outputs);
    const zones = [{ ahead: 0.6 }, { ahead: 0.4 }, { ahead: 0.7 }];
    const buys = (named: Parameters<typeof commanderInput>[1]) => {
      script.commander(commanderInput(zones, { credits: 0.5, ...named }), out);
      expect(out[COUNTER_OUT]).toBe(-1);
      return out[SPEND_OUT]! > 0 ? purchaseOf(out, () => true, KINDS.map(() => 0))?.kind : null;
    };
    expect(buys({ "theirs: helicopter worth": 0.41 })).toBe("airDefense");
    expect(buys({ "theirs: helicopter worth": 0.41, "ours: airDefense": 0.4 })).toBe("tank");
    expect(buys({ "theirs: aircraft worth": 3, "ours: airDefense": 0.6 })).toBe("airDefense");
    expect(buys({ "theirs: aircraft worth": 3, "ours: airDefense": 0.8 })).toBe("tank");
    // the wanted kind not offered to the seat after all: the mix's next, never artillery, helicopters or jets
    script.commander(commanderInput(zones, { credits: 0.7, "theirs: helicopter worth": 0.41 }), out);
    const instead = purchaseOf(out, (kind) => kind !== "airDefense", KINDS.map(() => 0));
    expect(instead?.kind).toBe("tank");
    expect(purchaseOf(out, (kind) => kind !== "airDefense" && kind !== "tank", KINDS.map(() => 0))?.kind).toBe("infantry");
  });

  it("sends its spearhead to the nearest zone not its own, keeps it there until taken, and rushes back to one of its own being taken", () => {
    const script = new SentinelScript(PRICES);
    const out = new Float32Array(ARMATA_COMMANDER_NET.outputs);
    script.commander(commanderInput([{ ahead: 0.6 }, { ahead: 0.4 }, { ahead: 0.7 }]), out);
    expect(zoneOf(out, "tank")).toBe(1);
    // the infantry on the next nearest
    expect(zoneOf(out, "infantry")).toBe(0);
    expect(kindOrdersOf(out, ZONES)[KINDS.indexOf("tank")]!.stance).toBe(1);
    // enemies at the middle: the spearhead stays on it while it isn't ours
    script.commander(commanderInput([{ ahead: 0.6 }, { ahead: 0.4, enemies: 3, owner: -1 }, { ahead: 0.7 }]), out);
    expect(zoneOf(out, "tank")).toBe(1);
    // taken: on to the next
    script.commander(commanderInput([{ ahead: 0.6 }, { ahead: 0.4, owner: 1 }, { ahead: 0.7 }]), out);
    expect(zoneOf(out, "tank")).toBe(0);
    // the middle, ours, being taken back: there at once
    script.commander(commanderInput([{ ahead: 0.6 }, { ahead: 0.4, owner: 1, taking: -0.3, enemies: 2 }, { ahead: 0.7 }]), out);
    expect(zoneOf(out, "tank")).toBe(1);
  });

  it("gives each kind its rules: tanks engage in reach, carriers drive their squad on, squads board, artillery sets up within reach", () => {
    const script = new SentinelScript(PRICES);
    const out = new Float32Array(ARMATA_UNIT_NET.outputs);
    script.unit("tank", unitInput({ strength: 1, "goal distance": 1, "enemy distance": 0.5, "target in range": 1 }), out);
    expect(intentOf(out)).toBe("engage");
    script.unit("tank", unitInput({ strength: 1, "goal distance": 1, "enemy distance": 0.5, "enemy flies": 1 }), out);
    expect(intentOf(out)).toBe("go");
    script.unit("transport", unitInput({ strength: 1, "goal distance": 1, carrying: 1, "enemy distance": 0.3, "target in range": 1 }), out);
    expect(intentOf(out)).toBe("go");
    script.unit("infantry", unitInput({ strength: 1, "goal distance": 1, "seat distance": 0.1 }), out);
    expect(out[RIDE_OUT]).toBe(1);
    script.unit("artillery", unitInput({ strength: 1, "goal distance": 0.8 }), out);
    expect(intentOf(out)).toBe("hold");
    script.unit("artillery", unitInput({ strength: 1, "goal distance": 1.5 }), out);
    expect(intentOf(out)).toBe("go");
    script.unit("tank", unitInput({ strength: 0.3, "goal distance": 1, "supply distance": 0.5 }), out);
    expect(out[UNIT_OUTPUTS.indexOf("repair")]).toBe(1);
  });

  it("plays East in a duel, and the same battle gives the same orders", async () => {
    const play = async () => {
      const game = new FakeArmata([]);
      const red = fakeContext(1);
      // West: a script too (Armata's AI can't play a duel's map)
      await playArmataMatch({
        game,
        blue: { context: fakeContext(), player: "blue-1", brains: [], script: scriptOf("sentinel", fakeContext()) },
        red: { context: red, player: "red-1", brains: [], script: scriptOf("sentinel", red) },
        hidden: 4,
        rewards: DEFAULT_REWARDS,
        duration: 30,
      });
      return game.sent.flatMap((step) => step.orders);
    };
    const orders = await play();
    const redOrders = orders.filter((each) => each.side === "red");
    // East buys a squad in its BMP-3 (no T-90 in this catalogue: not in its mix)
    expect(redOrders.some((each) => each.order.kind === "confirm_purchase" && each.order.variant === "eastern_rifle_squad")).toBe(true);
    expect(orders.some((each) => each.side !== "red" && each.order.kind === "confirm_purchase" && each.order.variant === "us_m1_abrams_sep_v3_trophy")).toBe(true);
    expect(await play()).toEqual(orders);
  });
});

describe("doctrines (#931)", () => {
  it("names a doctrine for every script a pool or a job can name", () => {
    expect(Object.keys(SCRIPTS).sort()).toEqual([...LITE_SCRIPTS].sort());
    expect(scriptOf("phalanx", fakeContext(1)).name).toBe("Phalanx");
    expect(scriptOf("battery", fakeContext(1)).name).toBe("Battery");
    expect(scriptOf("column", fakeContext(1)).name).toBe("Column");
  });

  it("the Battery buys the Phalanx's army with about two howitzers in it; the Phalanx none (#945)", () => {
    const army = (doctrine: typeof PHALANX) => {
      const script = new DoctrineScript("army", doctrine, { ...PRICES, artillery: 350 });
      const out = new Float32Array(ARMATA_COMMANDER_NET.outputs);
      const have = KINDS.map(() => 0);
      for (let bought = 0; bought < 14; bought += 1) {
        const ours = Object.fromEntries(KINDS.map((kind, k) => [`ours: ${kind}`, have[k]! / 5]));
        script.commander(commanderInput([{ ahead: 0.6 }, { ahead: 0.4 }], { credits: 0.9, ...ours }), out);
        const kind = purchaseOf(out, () => true, have)!.kind;
        have[KINDS.indexOf(kind)] += 1;
      }
      return Object.fromEntries(KINDS.map((kind, k) => [kind, have[k]!]));
    };
    const battery = army(BATTERY);
    expect(battery.artillery).toBeGreaterThanOrEqual(1);
    expect(battery.artillery).toBeLessThanOrEqual(3);
    expect(battery.infantry).toBeGreaterThan(battery.artillery!);
    expect(army(PHALANX).artillery).toBe(0);
    // #945 the Column: the Battery's numbers searched, more tanks in the same army, the artillery kept
    const column = army(COLUMN);
    expect(column.tank).toBeGreaterThan(battery.tank!);
    expect(column.artillery).toBeGreaterThanOrEqual(1);
    expect(COLUMN.spearhead).not.toContain("tank");
  });

  it("changes a doctrine's numbers one by one, the rest kept", () => {
    const changed = doctrineWith(SENTINEL, { mix: { infantry: 1 }, airDefence: { early: 2 }, oneZone: true });
    expect(changed.mix).toEqual({ ...SENTINEL.mix, infantry: 1 });
    expect(changed.airDefence).toEqual({ ...SENTINEL.airDefence, early: 2 });
    expect(changed.oneZone).toBe(true);
    expect(changed.stance).toEqual(SENTINEL.stance);
  });

  it("the Phalanx buys squads first and sends every kind to its spearhead's zone", () => {
    const script = new DoctrineScript("Phalanx", PHALANX, PRICES);
    const out = new Float32Array(ARMATA_COMMANDER_NET.outputs);
    script.commander(commanderInput([{ ahead: 0.6 }, { ahead: 0.4 }, { ahead: 0.7 }], { credits: 0.5 }), out);
    expect(purchaseOf(out, () => true, KINDS.map(() => 0))).toEqual({ kind: "infantry", counters: null });
    for (const kind of KINDS) expect(zoneOf(out, kind)).toBe(1);
    // the Sentinel splits them: its infantry on the next zone
    new SentinelScript(PRICES).commander(commanderInput([{ ahead: 0.6 }, { ahead: 0.4 }, { ahead: 0.7 }], { credits: 0.5 }), out);
    expect(zoneOf(out, "infantry")).toBe(0);
  });

  it("buys its early air defence before anything flies is seen", () => {
    const script = new DoctrineScript("early", doctrineWith(SENTINEL, { airDefence: { early: 1 } }), PRICES);
    const out = new Float32Array(ARMATA_COMMANDER_NET.outputs);
    script.commander(commanderInput([{ ahead: 0.6 }, { ahead: 0.4 }], { credits: 0.5 }), out);
    expect(purchaseOf(out, () => true, KINDS.map(() => 0))?.kind).toBe("airDefense");
    script.commander(commanderInput([{ ahead: 0.6 }, { ahead: 0.4 }], { credits: 0.5, "ours: airDefense": 0.2 }), out);
    expect(purchaseOf(out, () => true, KINDS.map(() => 0))?.kind).toBe("tank");
  });
});
