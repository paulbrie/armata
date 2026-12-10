import { describe, expect, it } from "vitest";
import { PlainViewSchema } from "@/schemas/armata/view";
import { LiveStateSchema } from "@/schemas/entities/agent";
import { rawSampleViews, sampleContext } from "@/lib/armata/fixtures";
import { LiveTracker } from "./live";

const raw = () => structuredClone(rawSampleViews[1]) as { own: { id: number; withdrawing?: boolean }[] };
const plain = (view: unknown) => PlainViewSchema.parse(view);

describe("the live view (LiveTracker)", () => {
  it("is nothing before a look, then the battle as the side sees it: money, units, zones, enemy", () => {
    const tracker = new LiveTracker(sampleContext());
    expect(tracker.state()).toBeNull();
    const view = raw();
    tracker.look(plain(view), view);
    const state = LiveStateSchema.parse(tracker.state(["tanks: middle"]));
    expect(state.phase).toBe("preparation");
    expect(state.fightingS).toBe(0);
    expect(state.money).toMatchObject({ credits: 80, start: 80, spent: 0, received: 0 });
    expect(state.units).toHaveLength(9);
    expect(state.units[0]).toMatchObject({ id: expect.any(Number), name: expect.any(String), health: expect.any(Number), state: expect.any(String), sinceS: 0 });
    expect(state.objectives.length).toBeGreaterThan(0);
    expect(state.worth.ours).toBeGreaterThan(0);
    expect(state.commander).toEqual(["tanks: middle"]);
    expect(state.gone).toEqual([]);
  });

  it("counts what it bought and spent, the orders by answer and kind, the refusals' reasons, its decisions", () => {
    const context = sampleContext();
    const tracker = new LiveTracker(context);
    const view = raw();
    tracker.look(plain(view), view);
    const variant = "us_army_scouts_light_patrol";
    const cost = context.units[variant]!.cost!;
    tracker.decided(
      [
        { kind: "confirm_purchase", variant, carrier: null, destination: [888, 900] },
        { kind: "confirm_purchase", variant, carrier: null, destination: [888, 900] },
        { kind: "stop", units: [1, 2] },
      ],
      [
        { kind: "confirm_purchase", label: "buy", status: "admitted", error: null, refusedUnits: [] },
        { kind: "confirm_purchase", label: "buy", status: "refused", error: "insufficient_credits", refusedUnits: [] },
        { kind: "stop", label: "stop", status: "admitted", error: null, refusedUnits: ["Scouts 2: destroyed"] },
      ],
      { ms: 120, failed: false, timeS: 10 },
    );
    tracker.decided([], [], { ms: 80, failed: true, timeS: 12 });
    const state = tracker.state()!;
    expect(state.bought).toEqual([{ kind: variant, name: context.units[variant]!.name, count: 1, credits: cost }]);
    expect(state.money).toMatchObject({ spent: cost, received: cost });
    expect(state.orders).toMatchObject({ sent: 3, admitted: 2, refused: 1, unsent: 0, unitsRefused: 1 });
    expect(state.orders.reasons).toEqual([
      { reason: "destroyed", count: 1 },
      { reason: "insufficient_credits", count: 1 },
    ]);
    expect(state.orders.byKind).toEqual([
      { kind: "confirm_purchase", count: 2 },
      { kind: "stop", count: 1 },
    ]);
    expect(state.decisions).toMatchObject({ count: 2, failed: 1, lastMs: 80, meanMs: 100 });
  });

  it("tells a unit lost from one that left the field (withdrawing: refunded, a jet out of fuel), after two looks without it", () => {
    const tracker = new LiveTracker(sampleContext());
    const first = raw();
    const [lostId, leftId] = [first.own[0]!.id, first.own[1]!.id];
    first.own[1]!.withdrawing = true;
    tracker.look(plain(first), first);
    const without = raw();
    without.own = without.own.filter((unit) => unit.id !== lostId && unit.id !== leftId);
    tracker.look(plain(without), without);
    expect(tracker.state()!.gone).toEqual([]);
    tracker.look(plain(without), without);
    const gone = tracker.state()!.gone;
    expect(gone.map((each) => [each.id, each.how])).toEqual([
      [lostId, "lost"],
      [leftId, "left"],
    ]);
    expect(tracker.state()!.units).toHaveLength(7);
  });
});
