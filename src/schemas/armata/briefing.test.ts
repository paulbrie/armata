import { z } from "zod";
import { describe, expect, it } from "vitest";
import { WeaponRefSchema } from "./briefing";

describe("a briefing's mounts (armata.game changed their weapons' form, 2026-12-10)", () => {
  it("reads a mount's weapon as its id in rules.weapons, whether the id itself or an object with its row", () => {
    expect(WeaponRefSchema.parse("hmg")).toBe("hmg");
    expect(WeaponRefSchema.parse({ row: "hmg" })).toBe("hmg");
    expect(WeaponRefSchema.parse({ name: "M829A4 APFSDS", row: "advanced_tank_ap" })).toBe("advanced_tank_ap");
    expect(WeaponRefSchema.safeParse({ name: "no row" }).success).toBe(false);
    // a mount's list, either form (as the briefing's and the armory's schemas read it)
    const weapons = z.array(WeaponRefSchema);
    expect(weapons.parse(["advanced_tank_ap", "hmg"])).toEqual(["advanced_tank_ap", "hmg"]);
    expect(weapons.parse([{ name: "M829A4 APFSDS", row: "advanced_tank_ap" }, { row: "hmg" }])).toEqual(["advanced_tank_ap", "hmg"]);
  });
});
