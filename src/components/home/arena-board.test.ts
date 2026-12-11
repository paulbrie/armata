import { describe, expect, it } from "vitest";
import { rankNetworks } from "@/components/home/arena-board";
import type { ExposedNetwork } from "@/schemas/entities/tnn";

const network = (name: string, exam: { wins: number; games: number } | null, exposedAt = "2026-12-07T00:00:00.000Z"): ExposedNetwork => ({
  id: `00000000-0000-4000-8000-${String(name.length).padStart(12, "0")}`,
  name,
  hidden: 6,
  inputVersion: 3,
  weightCount: 254,
  generation: null,
  exam: exam ? { ...exam, losses: exam.games - exam.wins, lead: 0, fitness: 0 } : null,
  exposedAt,
  trainedBy: null,
});

describe("rankNetworks (the home page's board, #429)", () => {
  it("puts the best share of games won first, then the most games, then the newest; no exam last", () => {
    const ranked = rankNetworks([
      network("none", null),
      network("half of 8", { wins: 4, games: 8 }),
      network("half of 30", { wins: 15, games: 30 }),
      network("all 8", { wins: 8, games: 8 }),
      network("none, newer", null, "2026-12-08T00:00:00.000Z"),
    ]);
    expect(ranked.map((item) => item.name)).toEqual(["all 8", "half of 30", "half of 8", "none, newer", "none"]);
  });
});
