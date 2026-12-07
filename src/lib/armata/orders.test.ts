import { describe, expect, it } from "vitest";
import { CommanderOrderSchema, type CommanderOrder } from "@/schemas/armata/orders";
import { labelOrder, orderOutcomes, toWireOrders, unitNamesOf } from "@/lib/armata/orders";
import { rawSampleViews, sampleContext } from "@/lib/armata/fixtures";
import { buildSituation } from "@/lib/armata/situation";
import { PlainViewSchema } from "@/schemas/armata/view";

const context = sampleContext();
const names = unitNamesOf({
  own: [
    { id: 99, name: "Rifle Squad" },
    { id: 102, name: "Javelin Team" },
    { id: 106, name: "Rifle Squad" },
    { id: 7, name: "M2A4 Bradley" },
  ] as never,
  enemies: [{ id: 137, name: "T-90M" }] as never,
});

describe("toWireOrders", () => {
  it("adds gestures, routes and the nulls the wire wants", () => {
    const orders: CommanderOrder[] = [
      { kind: "move", units: [1], goal: [10, 20] },
      { kind: "attack_move", units: [1, 2], goal: [30, 40] },
      { kind: "confirm_purchase", variant: "rifle_squad", destination: [5, 5] },
      { kind: "unload", units: [2] },
      { kind: "ready" },
    ];
    expect(toWireOrders(orders, 7)).toEqual([
      { kind: "move", units: [1], goal: [10, 20], gesture: 7, route: "fastest", direction: "forward", facing: null },
      { kind: "attack_move", units: [1, 2], goal: [30, 40], gesture: 7 },
      { kind: "confirm_purchase", variant: "rifle_squad", destination: [5, 5], carrier: null, facing: null },
      { kind: "unload", units: [2], gesture: 7, route: "fastest", goal: null, into: null },
      { kind: "ready" },
    ]);
  });

  it("backs a vehicle out when the move says reverse (#427)", () => {
    expect(toWireOrders([{ kind: "move", units: [4], goal: [1, 2], direction: "reverse", facing: 1.57 }], 3)).toEqual([
      { kind: "move", units: [4], goal: [1, 2], gesture: 3, route: "fastest", direction: "reverse", facing: 1.57 },
    ]);
    expect(labelOrder({ kind: "move", units: [4], goal: [1, 2], direction: "reverse" }, null)).toBe("Reverse #4 → (1, 2)");
  });
});

describe("CommanderOrderSchema", () => {
  it("takes whole ids and two-number points only", () => {
    expect(CommanderOrderSchema.safeParse({ kind: "stop", units: [1.5] }).success).toBe(false);
    expect(CommanderOrderSchema.safeParse({ kind: "move", units: [1], goal: [1, 2, 3] }).success).toBe(false);
    expect(CommanderOrderSchema.safeParse({ kind: "surrender" }).success).toBe(false);
    expect(CommanderOrderSchema.parse({ kind: "attack", units: [3], target: { kind: "ground", point: [1, 2, 0] } })).toBeTruthy();
  });
});

describe("labelOrder", () => {
  it("reads like an order, with the unit names the briefing gives", () => {
    expect(labelOrder({ kind: "confirm_purchase", variant: "rifle_squad", carrier: "us_m2_bradley_ifv_m2a4", destination: [980.4, 760] }, context)).toBe(
      "Buy Rifle Squad aboard M2A4 Bradley → (980, 760)",
    );
    expect(labelOrder({ kind: "attack_move", units: [3, 5], goal: [480, 300] }, context)).toBe("Attack-move #3, #5 → (480, 300)");
    expect(labelOrder({ kind: "attack", units: [1], target: { kind: "identified", id: 4 } }, context)).toBe("Attack enemy #4 with #1");
    expect(labelOrder({ kind: "set_engagement", units: [1], policy: "return_fire_only" }, null)).toBe("Hold fire: #1");
    expect(labelOrder({ kind: "confirm_purchase", variant: "mystery", destination: [0, 0] }, null)).toBe("Buy mystery → (0, 0)");
  });

  it("names the units it moves and targets from the situation, ids kept, grouped by name", () => {
    expect(labelOrder({ kind: "attack_move", units: [99, 102, 106, 140], goal: [745, 990] }, context, names)).toBe(
      "Attack-move Rifle Squad #99, #106; Javelin Team #102; #140 → (745, 990)",
    );
    expect(labelOrder({ kind: "attack", units: [99, 102], target: { kind: "identified", id: 137 } }, context, names)).toBe(
      "Attack enemy T-90M #137 with Rifle Squad #99; Javelin Team #102",
    );
    expect(labelOrder({ kind: "attack", units: [99], target: { kind: "identified", id: 500 } }, context, names)).toBe("Attack enemy #500 with Rifle Squad #99");
    expect(labelOrder({ kind: "board", units: [99], carrier: 7 }, context, names)).toBe("Board carrier M2A4 Bradley #7: Rifle Squad #99");
  });

  it("reads the names off a real situation", () => {
    const situation = buildSituation(context, PlainViewSchema.parse(rawSampleViews[1]));
    const unit = situation.own[0]!;
    expect(labelOrder({ kind: "stop", units: [unit.id] }, context, unitNamesOf(situation))).toBe(`Stop ${unit.name} #${unit.id}`);
    expect(unit.name).not.toMatch(/^#/);
  });
});

describe("orderOutcomes", () => {
  const orders: CommanderOrder[] = [
    { kind: "attack_move", units: [1, 2], goal: [1, 1] },
    { kind: "confirm_purchase", variant: "rifle_squad", destination: [0, 0] },
    { kind: "ready" },
  ];

  it("pairs each order with its ack: admitted, refused, units that couldn't", () => {
    const outcomes = orderOutcomes(
      orders,
      {
        acks: [
          { error: null, refused: [{ unit: 2, reason: { reason: "destroyed", unit: 2 } }] },
          { error: { reason: "insufficient_credits" }, refused: [] },
          null,
        ],
        refused: [],
      },
      context,
      unitNamesOf({ own: [{ id: 2, name: "Rifle Squad" }], enemies: [] } as never),
    );
    expect(outcomes[0]!.label).toBe("Attack-move #1; Rifle Squad #2 → (1, 1)");
    expect(outcomes.map((outcome) => [outcome.status, outcome.error])).toEqual([
      ["admitted", null],
      ["refused", "insufficient_credits"],
      ["unsent", "not sent"],
    ]);
    // the unit's own refusal doesn't repeat it
    expect(outcomes[0]!.refusedUnits).toEqual(["Rifle Squad #2: destroyed"]);
  });

  it("names a unit an order's refusal is about", () => {
    const [outcome] = orderOutcomes(
      [{ kind: "attack", units: [53], target: { kind: "identified", id: 122 } }],
      { acks: [{ error: { reason: "destroyed", unit: 41 }, refused: [] }], refused: [] },
      context,
      unitNamesOf({ own: [{ id: 41, name: "Stinger Team" }, { id: 53, name: "Rifle Squad" }], enemies: [] } as never),
    );
    expect(outcome).toMatchObject({ label: "Attack enemy #122 with Rifle Squad #53", error: "destroyed (unit Stinger Team #41)" });
  });

  it("says why a whole batch never reached the battle", () => {
    const outcomes = orderOutcomes(orders, { acks: [null, null, null], refused: ["rate"] }, context);
    expect(outcomes.every((outcome) => outcome.status === "unsent" && outcome.error === "batch refused: rate")).toBe(true);
  });
});
