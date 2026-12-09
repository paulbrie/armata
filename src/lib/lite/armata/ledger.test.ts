import { describe, expect, it } from "vitest";
import { Ledgers } from "./ledger";

const view = (credits: number, events: { kind: string; tick: number; side: string }[] = []) => ({ skirmish: { players: [{ id: "blue-1", credits }], report: { events } } });

describe("each side's money and fills (#733)", () => {
  it("adds up what came in, what came from a refund, what went out, and each fill once", () => {
    const ledgers = new Ledgers({ blue: "blue-1" });
    ledgers.look(10, { blue: view(1000) }, [{ id: 1, side: "blue", kind: "tank", x: 0, y: 0, health: 50, ammo: 20 }]);
    // income, then a purchase
    ledgers.look(20, { blue: view(1100) }, [{ id: 1, side: "blue", kind: "tank", x: 0, y: 0, health: 50, ammo: 20 }]);
    ledgers.look(30, { blue: view(620) }, [{ id: 1, side: "blue", kind: "tank", x: 0, y: 0, health: 55, ammo: 20 }]);
    // a refund (the report says so this look), the repair still going on: one fill, not two
    ledgers.look(40, { blue: view(900, [{ kind: "refund", tick: 35, side: "blue" }]) }, [{ id: 1, side: "blue", kind: "tank", x: 0, y: 0, health: 60, ammo: 20 }]);
    // rearmed later: a second fill
    ledgers.look(50, { blue: view(900, [{ kind: "refund", tick: 35, side: "blue" }]) }, [{ id: 1, side: "blue", kind: "tank", x: 0, y: 0, health: 60, ammo: 20 }]);
    ledgers.look(60, { blue: view(900) }, [{ id: 1, side: "blue", kind: "tank", x: 0, y: 0, health: 60, ammo: 80 }]);
    expect(ledgers.now().blue).toEqual({ credits: 900, received: 380, reimbursed: 280, spent: 480, fills: 2 });
  });
});
