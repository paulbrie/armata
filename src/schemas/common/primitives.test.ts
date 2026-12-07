import { describe, expect, it } from "vitest";
import { EmailSchema } from "@/schemas/common/primitives";

describe("EmailSchema", () => {
  it("trims and lower-cases before validating", () => {
    expect(EmailSchema.parse("  Ana@Example.COM ")).toBe("ana@example.com");
    expect(EmailSchema.safeParse("not-an-email").success).toBe(false);
  });
});
