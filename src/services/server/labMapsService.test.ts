import { describe, expect, it } from "vitest";
import { sampleBriefing } from "@/lib/armata/fixtures";
import { BriefingSchema } from "@/schemas/armata/briefing";
import { projectPath, tabBriefing } from "@/services/server/labMapsService";

describe("labMapsService", () => {
  it("takes a relative path from the project, also from the standalone server's folder", () => {
    expect(projectPath("vendor/armata-sim/armata", "/srv/app")).toBe("/srv/app/vendor/armata-sim/armata");
    expect(projectPath(".tnn", "/srv/app/.next/standalone")).toBe("/srv/app/.tnn");
    expect(projectPath("/opt/sim/armata", "/srv/app/.next/standalone")).toBe("/opt/sim/armata");
  });

  it("sends the tab only what it reads of a briefing: the map's buildings and props stay on the server (#416)", () => {
    const raw = { ...sampleBriefing, map: { ...sampleBriefing.map, buildings: [{ outline: [[0, 0], [9, 9]] }] } };
    const sent = tabBriefing(raw);
    expect(sent.map).not.toHaveProperty("buildings");
    expect(BriefingSchema.parse(JSON.parse(JSON.stringify(sent)))).toEqual(sent);
  });
});
