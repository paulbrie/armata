import { describe, expect, it } from "vitest";
import { CommanderOrderSchema, type CommanderOrder } from "@/schemas/armata/orders";
import { labelOrder, orderOutcomes, toWireOrders } from "@/lib/armata/orders";
import { sampleContext } from "@/lib/armata/fixtures";

const context = sampleContext();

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
    );
    expect(outcomes.map((outcome) => [outcome.status, outcome.error])).toEqual([
      ["admitted", null],
      ["refused", "insufficient_credits"],
      ["unsent", "not sent"],
    ]);
    expect(outcomes[0]!.refusedUnits).toEqual(["2: destroyed (unit 2)"]);
  });

  it("says why a whole batch never reached the battle", () => {
    const outcomes = orderOutcomes(orders, { acks: [null, null, null], refused: ["rate"] }, context);
    expect(outcomes.every((outcome) => outcome.status === "unsent" && outcome.error === "batch refused: rate")).toBe(true);
  });
});
