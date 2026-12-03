import { describe, expect, it } from "vitest";
import { verifyCronRequest } from "@/lib/security/cron";

const secret = "c".repeat(40);
const request = (authorization?: string) =>
  new Request("http://localhost/api/cron/x", { headers: authorization ? { authorization } : {} });

describe("verifyCronRequest", () => {
  it("accepts the exact bearer secret only", () => {
    expect(verifyCronRequest(request(`Bearer ${secret}`), secret)).toBe(true);
    expect(verifyCronRequest(request(`Bearer ${secret}x`), secret)).toBe(false);
    expect(verifyCronRequest(request(secret), secret)).toBe(false);
    expect(verifyCronRequest(request(), secret)).toBe(false);
  });

  it("rejects everything while no secret is configured", () => {
    expect(verifyCronRequest(request("Bearer "), undefined)).toBe(false);
  });
});
