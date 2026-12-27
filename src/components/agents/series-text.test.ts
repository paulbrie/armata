import { describe, expect, it } from "vitest";
import { seriesSetup } from "@/components/agents/series-text";

describe("seriesSetup (#965)", () => {
  it("says the sides and the maps", () => {
    expect(seriesSetup({ swap: true, maps: "small", first: { name: "G1" } })).toBe("sides swapped each battle, small maps");
    expect(seriesSetup({ swap: false, maps: "rotate", first: { name: "G2" } })).toBe("G2 always Blue, small, medium and large maps in turn");
  });
});
