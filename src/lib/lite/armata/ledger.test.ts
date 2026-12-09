import { describe, expect, it } from "vitest";
import type { FrameUnit } from "@/lib/armata/sim/frames";
import { Ledgers } from "./ledger";

const HZ = 30;
const PRICES: Record<string, number> = { tank: 480, ifv: 220, jet: 300 };
const ledgersOf = () => new Ledgers({ blue: "blue-1" }, { tickHz: HZ, price: (kind) => PRICES[kind] });
type Own = { id: number; kind: string; withdrawing?: boolean };
type Event = { kind: string; tick: number; side: string; amount?: number | null };
/** blue's raw view: its units, its wallet (60 credits a minute: 1 a second), its purchases on the way, the report */
const view = (credits: number, own: Own[] = [], options: { pending?: { id: number; kind: string }[]; events?: Event[] } = {}) => ({
  own: own.map((unit) => ({ owner: 0, ...unit })),
  skirmish: { players: [{ index: 0, id: "blue-1", credits, incomePerMinute: 60, pending: options.pending ?? [] }], report: options.events ? { events: options.events } : null },
});
const frameUnit = (id: number, health: number, ammo: number): FrameUnit => ({ id, side: "blue", kind: "tank", x: 0, y: 0, health, ammo });
/** a look a second after the last */
const second = (n: number) => n * HZ;

describe("each side's money and fills (#733)", () => {
  it("adds up what came in, what went out, and each fill once", () => {
    const ledgers = ledgersOf();
    ledgers.look(second(10), { blue: view(1000) }, [frameUnit(1, 50, 20)]);
    // income, then a purchase
    ledgers.look(second(110), { blue: view(1100) }, [frameUnit(1, 50, 20)]);
    ledgers.look(second(111), { blue: view(620) }, [frameUnit(1, 55, 20)]);
    // the repair still going on: one fill, not two; rearmed later: a second fill
    ledgers.look(second(112), { blue: view(621) }, [frameUnit(1, 60, 20)]);
    ledgers.look(second(113), { blue: view(622) }, [frameUnit(1, 60, 20)]);
    ledgers.look(second(114), { blue: view(623) }, [frameUnit(1, 60, 80)]);
    expect(ledgers.now().blue).toEqual({ credits: 623, received: 103, reimbursed: 0, spent: 480, fills: 2 });
  });
});

describe("refunds during the battle (#769: Armata's report comes only at the end)", () => {
  it("counts a unit sent home when it leaves the field: what the credits rose by, less the interval's income", () => {
    const ledgers = ledgersOf();
    ledgers.look(second(0), { blue: view(100, [{ id: 1, kind: "tank" }, { id: 2, kind: "ifv" }]) }, []);
    // the tank drives home: nothing paid yet
    ledgers.look(second(1), { blue: view(101, [{ id: 1, kind: "tank", withdrawing: true }, { id: 2, kind: "ifv" }]) }, []);
    expect(ledgers.now().blue!.reimbursed).toBe(0);
    // it leaves the field: 192 back (and a second's income)
    ledgers.look(second(2), { blue: view(294, [{ id: 2, kind: "ifv" }]) }, []);
    expect(ledgers.now().blue).toMatchObject({ credits: 294, received: 194, reimbursed: 192, spent: 0 });
  });

  it("counts a resale its seat made that goes at once (Lite Sim's), a purchase in the same look put back", () => {
    const ledgers = ledgersOf();
    ledgers.look(second(0), { blue: view(100, [{ id: 1, kind: "tank" }]) }, []);
    // resold (240 back) and an IFV bought (220) in the same second: the credits rose by only 21
    ledgers.look(second(1), { blue: view(121, [], { pending: [{ id: 7, kind: "ifv" }] }) }, [], { blue: new Set([1]) });
    expect(ledgers.now().blue).toMatchObject({ received: 241, reimbursed: 240, spent: 220 });
    // the purchase arriving isn't bought again
    ledgers.look(second(2), { blue: view(122, [{ id: 3, kind: "ifv" }]) }, [], { blue: new Set([1]) });
    expect(ledgers.now().blue).toMatchObject({ received: 242, reimbursed: 240, spent: 220 });
  });

  it("doesn't count a unit destroyed, a jet leaving with nothing back, nor more than what left was worth", () => {
    const ledgers = ledgersOf();
    ledgers.look(second(0), { blue: view(100, [{ id: 1, kind: "tank" }, { id: 2, kind: "jet", withdrawing: true }, { id: 3, kind: "ifv", withdrawing: true }]) }, []);
    // the tank destroyed while a bounty comes in: not a refund
    ledgers.look(second(1), { blue: view(171, [{ id: 2, kind: "jet", withdrawing: true }, { id: 3, kind: "ifv", withdrawing: true }]) }, []);
    // the jet gone with only the income: nothing back
    ledgers.look(second(2), { blue: view(172, [{ id: 3, kind: "ifv", withdrawing: true }]) }, []);
    expect(ledgers.now().blue!.reimbursed).toBe(0);
    // the IFV home (110) as a bounty comes in (70): at most its price
    ledgers.look(second(3), { blue: view(353) }, []);
    expect(ledgers.now().blue).toMatchObject({ received: 253, reimbursed: 180 });
  });

  it("takes the report's amounts once the match is over", () => {
    const ledgers = ledgersOf();
    ledgers.look(second(0), { blue: view(100, [{ id: 1, kind: "tank", withdrawing: true }]) }, []);
    ledgers.look(second(1), { blue: view(300) }, []);
    expect(ledgers.now().blue!.reimbursed).toBe(199);
    const events = [
      { kind: "spawn", tick: 0, side: "blue", amount: 480 },
      { kind: "refund", tick: 25, side: "blue", amount: 196 },
      { kind: "refund", tick: 40, side: "red", amount: 90 },
      { kind: "kill", tick: 50, side: "blue", amount: null },
    ];
    ledgers.look(second(2), { blue: view(301, [], { events }) }, []);
    expect(ledgers.now().blue!.reimbursed).toBe(196);
  });
});
