import { describe, expect, it } from "vitest";
import type { FrameUnit } from "@/lib/armata/sim/frames";
import { kindLinesOf, unitIconPath } from "./units-overlay";

const unit = (id: number, side: string, kind: string, health: number): FrameUnit => ({ id, side, kind, x: 0, y: 0, health });

describe("the units overlay", () => {
  it("lists a side's units by kind, the most numerous first, each one's life the most hurt first", () => {
    const units = [unit(1, "blue", "us_m1e3_abrams", 90), unit(2, "blue", "rifle_squad", 100), unit(3, "blue", "us_m1e3_abrams", 40), unit(4, "red", "eastern_t_90_t_90m_proryv", 70)];
    const names: Record<string, string> = { us_m1e3_abrams: "M1E3 Abrams", rifle_squad: "Rifle squad" };
    expect(kindLinesOf(units, "blue", (kind) => names[kind] ?? kind)).toEqual([
      { kind: "us_m1e3_abrams", name: "M1E3 Abrams", health: [40, 90] },
      { kind: "rifle_squad", name: "Rifle squad", health: [100] },
    ]);
    expect(kindLinesOf(units, "green", (kind) => kind)).toEqual([]);
  });

  it("serves a kind's icon by its key", () => {
    expect(unitIconPath("us_m1e3_abrams")).toMatch(/\/armata-icons\/units\/us_m1e3_abrams\.svg$/);
  });
});
