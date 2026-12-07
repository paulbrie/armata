import { describe, expect, it } from "vitest";
import { BattlesQuerySchema } from "@/schemas/api/battles";

const ID = "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f";
const ok = (cursor: string) => BattlesQuerySchema.safeParse({ cursor }).success;

describe("BattlesCursorSchema (#461: a cursor Postgres can't read is a 400, never a 500)", () => {
  it("takes what the server hands out: Postgres' timestamptz text and the battle's id", () => {
    expect(ok(`2026-12-07 20:18:21.415165+00|${ID}`)).toBe(true);
    expect(ok(`2026-12-07 20:18:21+00|${ID}`)).toBe(true);
    expect(ok(`2026-02-28 23:59:59.5+05:30|${ID}`)).toBe(true);
    expect(ok(`2028-02-29 00:00:00-08|${ID}`)).toBe(true);
  });

  it("refuses a start that only looks like one", () => {
    for (const start of ["0000000000000000000", "9999-99-99 99:99:99", "2026-02-31 00:00:00+00", "2027-02-29 00:00:00+00", "2026-12-07 24:00:00+00", "2026-12-07 20:60:00+00", "2026-12-07 20:18:21+99", "2026-12-07T20:18:21Z", "2026-12-07 20:18:21"]) {
      expect(ok(`${start}|${ID}`), start).toBe(false);
    }
    expect(ok("2026-12-07 20:18:21+00|not-a-uuid")).toBe(false);
    expect(BattlesQuerySchema.safeParse({ cursor: `9999-99-99 99:99:99|${ID}` }).error?.issues[0]?.message).toBe("Not a page of battles");
  });
});
