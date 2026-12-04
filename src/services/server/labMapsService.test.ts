import { describe, expect, it } from "vitest";
import { projectPath } from "@/services/server/labMapsService";

describe("labMapsService", () => {
  it("takes a relative path from the project, also from the standalone server's folder", () => {
    expect(projectPath("vendor/armata-sim/armata", "/srv/app")).toBe("/srv/app/vendor/armata-sim/armata");
    expect(projectPath(".tnn", "/srv/app/.next/standalone")).toBe("/srv/app/.tnn");
    expect(projectPath("/opt/sim/armata", "/srv/app/.next/standalone")).toBe("/opt/sim/armata");
  });
});
