import { COMMANDER_FEATURES, frontZones } from "./commander-net";
import { UNIT_FEATURES } from "./unit-net";
import { describe, expect, it } from "vitest";
import { ARMATA_KINDS as KINDS, type ArmataKind } from "./kinds";
import { ARMATA_COMMANDER_NET, BUY_BASE, COUNTER_OUT, purchaseOf, SPEND_OUT } from "./commander-net";

/** A commander's outputs: its buying score per kind (the rest −1), spending, not countering. */
function wanting(scores: Partial<Record<ArmataKind, number>>): Float32Array {
  const out = new Float32Array(ARMATA_COMMANDER_NET.outputs);
  KINDS.forEach((kind, k) => (out[BUY_BASE + k] = scores[kind] ?? -1));
  out[SPEND_OUT] = 1;
  out[COUNTER_OUT] = -1;
  return out;
}

describe("the commander's purchases (the army's mix)", () => {
  const out = wanting({ tank: 1, supply: 0 });
  const none = KINDS.map(() => 0);
  const offered = () => true;
  const onlyTrucks = (kind: ArmataKind) => kind === "supply";

  it("saves for the kind it wants most rather than buying the cheapest whenever its price comes in", () => {
    // a truck affordable, a tank not yet: it waits for the tank
    expect(purchaseOf(out, onlyTrucks, none, undefined, false, offered)).toBeNull();
    // the tank affordable: bought
    expect(purchaseOf(out, () => true, none, undefined, false, offered)).toEqual({ kind: "tank", counters: null });
    // past SPEND_ANYWAY: what it can pay
    expect(purchaseOf(out, onlyTrucks, none, undefined, true, offered)).toEqual({ kind: "supply", counters: null });
  });

  it("buys a cheaper kind when that one is the furthest below its share", () => {
    // ~70 % tanks and ~30 % trucks wanted, three tanks and no truck yet: the truck is due
    const have = KINDS.map((kind) => (kind === "tank" ? 3 : 0));
    expect(purchaseOf(wanting({ tank: 1, supply: 0.7 }), onlyTrucks, have, undefined, false, offered)).toEqual({ kind: "supply", counters: null });
  });

  it("doesn't save for a kind it can't buy at all (not offered, or no room in the army)", () => {
    expect(purchaseOf(out, onlyTrucks, none, undefined, false, (kind) => kind !== "tank")).toEqual({ kind: "supply", counters: null });
    expect(purchaseOf(out, () => false, none, undefined, false, () => false)).toBeNull();
  });

  it("without the kinds offered, buys among those it can pay now (as the Sentinel's script asks)", () => {
    expect(purchaseOf(out, onlyTrucks, none)).toEqual({ kind: "supply", counters: null });
  });

  it("ends its inputs with the army it plays, the units' too (#945: kept networks read them as 0)", () => {
    expect(COMMANDER_FEATURES.slice(-5, -2)).toEqual(["army: us", "army: europe", "army: eastern"]);
    expect(UNIT_FEATURES.slice(-5, -2)).toEqual(["army: us", "army: europe", "army: eastern"]);
    // then the zones held, ours and East's (#945: more than half wins)
    expect(COMMANDER_FEATURES.slice(-2)).toEqual(["zones ours", "zones theirs"]);
    // a unit's then the standoff's (#930): the nearest enemy ground unit and whether it's in one's reach
    expect(UNIT_FEATURES.slice(-2)).toEqual(["ground enemy distance", "in enemy reach"]);
  });
});

describe("the moving front (#945): the commander's three zones on a bigger map", () => {
  const zone = (id: string, fromHome: number, owner: "us" | "them" | null = null) => ({ id, fromHome, owner });
  it("are the three on a map of three, held or not", () => {
    const three = [zone("c", 3, "us"), zone("a", 1, "us"), zone("b", 2)];
    expect(frontZones(three).map((each) => each.id)).toEqual(["a", "b", "c"]);
  });
  it("on a bigger map, the three nearest not ours: taking one moves the front on", () => {
    const seven = Array.from({ length: 7 }, (_, i) => zone(`z${i}`, i * 100));
    expect(frontZones(seven).map((each) => each.id)).toEqual(["z0", "z1", "z2"]);
    seven[0]!.owner = "us";
    seven[1]!.owner = "us";
    seven[4]!.owner = "them";
    expect(frontZones(seven).map((each) => each.id)).toEqual(["z2", "z3", "z4"]);
  });
  it("with fewer than three left to take, those and its own nearest the front", () => {
    const five = [zone("a", 1, "us"), zone("b", 2, "us"), zone("c", 3, "us"), zone("d", 4, "us"), zone("e", 5, "them")];
    expect(frontZones(five).map((each) => each.id)).toEqual(["e", "c", "d"]);
  });
});
