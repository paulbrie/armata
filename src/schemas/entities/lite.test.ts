import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "@/lib/lite/defaults";
import { LiteConfigSchema } from "@/schemas/entities/lite";

describe("lite settings", () => {
  it("turns fog of war on for a save from before it", () => {
    const before: Record<string, unknown> = { ...DEFAULT_CONFIG };
    delete before.fog;
    expect(LiteConfigSchema.parse(before).fog).toBe(true);
    expect(LiteConfigSchema.parse({ ...DEFAULT_CONFIG, fog: false }).fog).toBe(false);
  });
});
