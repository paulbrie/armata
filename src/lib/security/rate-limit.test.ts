import { describe, expect, it } from "vitest";
import { clientIp, RateLimiter } from "@/lib/security/rate-limit";

describe("RateLimiter", () => {
  it("allows `limit` hits per window per key, then reports when to retry", () => {
    let now = 0;
    const limiter = new RateLimiter({ limit: 2, windowMs: 10_000 }, () => now);
    expect(limiter.hit("a")).toEqual({ allowed: true, remaining: 1, retryAfterSeconds: 0 });
    expect(limiter.hit("a").allowed).toBe(true);
    now = 4_000;
    expect(limiter.hit("a")).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 6 });
    expect(limiter.hit("b").allowed).toBe(true);
    now = 10_000;
    expect(limiter.hit("a").allowed).toBe(true);
  });
});

describe("clientIp", () => {
  it("prefers X-Real-IP, then the last X-Forwarded-For hop (the proxy's), never the client-set first one", () => {
    expect(clientIp(new Headers({ "x-real-ip": "2.2.2.2", "x-forwarded-for": "9.9.9.9, 2.2.2.2" }))).toBe("2.2.2.2");
    expect(clientIp(new Headers({ "x-forwarded-for": "9.9.9.9, 1.1.1.1" }))).toBe("1.1.1.1");
    expect(clientIp(new Headers({ "x-forwarded-for": "1.1.1.1" }))).toBe("1.1.1.1");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});
