import { describe, expect, it } from "vitest";
import { safeRedirectPath } from "@/schemas/validators/redirect";

describe("safeRedirectPath", () => {
  it("keeps same-app paths with their query and hash", () => {
    expect(safeRedirectPath("/dashboard")).toBe("/dashboard");
    expect(safeRedirectPath("/dashboard?tab=a#x")).toBe("/dashboard?tab=a#x");
  });

  it.each([null, undefined, "", "dashboard", "//evil.com", "/\\evil.com", "https://evil.com", "/login", "/login?next=/x"])(
    "falls back for %s",
    (candidate) => {
      expect(safeRedirectPath(candidate)).toBe("/dashboard");
    },
  );

  it("uses the given fallback", () => {
    expect(safeRedirectPath("//x", "/")).toBe("/");
  });
});
