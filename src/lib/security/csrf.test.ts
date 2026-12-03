import { describe, expect, it } from "vitest";
import { csrfTokensMatch, generateCsrfToken, isMutatingMethod } from "@/lib/security/csrf";

describe("csrf", () => {
  it("flags mutating methods", () => {
    expect(["POST", "put", "PATCH", "DELETE"].every(isMutatingMethod)).toBe(true);
    expect(["GET", "HEAD", "OPTIONS"].some(isMutatingMethod)).toBe(false);
  });

  it("generates distinct 64-hex tokens", () => {
    const a = generateCsrfToken();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(generateCsrfToken()).not.toBe(a);
  });

  it("matches only identical, present values", () => {
    expect(csrfTokensMatch("abc", "abc")).toBe(true);
    expect(csrfTokensMatch("abc", "abd")).toBe(false);
    expect(csrfTokensMatch("abc", "abcd")).toBe(false);
    expect(csrfTokensMatch(undefined, "abc")).toBe(false);
    expect(csrfTokensMatch("abc", null)).toBe(false);
    expect(csrfTokensMatch("", "")).toBe(false);
  });
});
