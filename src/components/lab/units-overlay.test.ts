import { describe, expect, it } from "vitest";
import type { FrameUnit } from "@/lib/armata/sim/frames";
import { recordOf, unitIconPath, unitLinesOf } from "./units-overlay";

const unit = (id: number, side: string, kind: string, health: number): FrameUnit => ({ id, side, kind, x: 0, y: 0, health });

describe("the units overlay", () => {
  it("lists each of a side's units on its own line (#945: not grouped), by name then number, its ammunition when it has any", () => {
    const units = [unit(3, "blue", "us_m1e3_abrams", 40), unit(2, "blue", "rifle_squad", 100), { ...unit(1, "blue", "us_m1e3_abrams", 90), ammo: 55 }, unit(4, "red", "eastern_t_90_t_90m_proryv", 70)];
    const names: Record<string, string> = { us_m1e3_abrams: "M1E3 Abrams", rifle_squad: "Rifle squad" };
    expect(unitLinesOf(units, "blue", (kind) => names[kind] ?? kind)).toEqual([
      { id: 1, kind: "us_m1e3_abrams", name: "M1E3 Abrams", health: 90, ammo: 55 },
      { id: 3, kind: "us_m1e3_abrams", name: "M1E3 Abrams", health: 40 },
      { id: 2, kind: "rifle_squad", name: "Rifle squad", health: 100 },
    ]);
    expect(unitLinesOf(units, "green", (kind) => kind)).toEqual([]);
  });

  it("says a unit's record in a few characters: its kills, the damage it dealt (#945)", () => {
    expect(recordOf({ kills: 2, damage: 140.4 })).toBe("2 kills · 140 dmg");
    expect(recordOf({ kills: 1, damage: 0.4 })).toBe("1 kill");
    expect(recordOf({ kills: 0, damage: 35 })).toBe("35 dmg");
    expect(recordOf({ kills: 0, damage: 0 })).toBe("");
    expect(recordOf(undefined)).toBe("");
  });

  it("serves a kind's icon by its key", () => {
    expect(unitIconPath("us_m1e3_abrams")).toMatch(/\/armata-icons\/units\/us_m1e3_abrams\.svg$/);
  });
});
