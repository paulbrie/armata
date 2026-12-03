import { describe, expect, it } from "vitest";
import { EmailSchema, NewPasswordSchema } from "@/schemas/common/primitives";

describe("EmailSchema", () => {
  it("trims and lower-cases before validating", () => {
    expect(EmailSchema.parse("  Ana@Example.COM ")).toBe("ana@example.com");
    expect(EmailSchema.safeParse("not-an-email").success).toBe(false);
  });
});

describe("NewPasswordSchema", () => {
  it("needs 10+ characters and at most 72 bytes (bcrypt's limit)", () => {
    expect(NewPasswordSchema.safeParse("short").success).toBe(false);
    expect(NewPasswordSchema.safeParse("long enough").success).toBe(true);
    expect(NewPasswordSchema.safeParse("é".repeat(37)).success).toBe(false); // 74 bytes
  });
});
