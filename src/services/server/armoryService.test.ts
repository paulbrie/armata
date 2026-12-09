import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const catalogueBriefing = vi.fn();
vi.mock("@/services/server/labMapsService", () => ({ catalogueBriefing: () => catalogueBriefing() }));

const { forgetArmory, getArmory } = await import("@/services/server/armoryService");

const briefing = {
  rules: { weapons: {}, catalog: [{ units: { vbl: { name: "VBL", cost: 90, roster: { factions: ["europe"], category: "rec" } } } }] },
};

describe("armoryService", () => {
  beforeEach(() => {
    forgetArmory();
    catalogueBriefing.mockReset();
  });

  it("reads the catalogue once and keeps it", async () => {
    catalogueBriefing.mockResolvedValue(briefing);
    await expect(getArmory()).resolves.toMatchObject({ units: [{ key: "vbl", cost: 90 }] });
    await getArmory();
    expect(catalogueBriefing).toHaveBeenCalledTimes(1);
  });

  it("doesn't keep a failure", async () => {
    catalogueBriefing.mockRejectedValueOnce(new Error("no simulation"));
    await expect(getArmory()).rejects.toThrow("no simulation");
    catalogueBriefing.mockResolvedValue(briefing);
    await expect(getArmory()).resolves.toMatchObject({ units: [{ key: "vbl" }] });
  });
});
