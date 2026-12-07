import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { CSRF_COOKIE, CSRF_HEADER, SESSION_COOKIE } from "@/lib/auth/constants";

const user = { sub: "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f", email: "ana@example.com", role: "user" as const };
const TOKEN = "a".repeat(43);

// sessions live in the database (#434): the proxy asks sessionsService, which has its own tests
vi.mock("@/services/server/sessionsService", () => ({
  resolveSession: async (token: string | undefined) => (token === TOKEN ? user : null),
}));

const { proxy } = await import("@/proxy");

function request(path: string, init: { method?: string; cookies?: Record<string, string>; headers?: Record<string, string> } = {}) {
  const cookie = Object.entries(init.cookies ?? {})
    .map(([key, value]) => `${key}=${value}`)
    .join("; ");
  return new NextRequest(`http://localhost${path}`, {
    method: init.method ?? "GET",
    headers: { ...(cookie ? { cookie } : {}), ...init.headers },
  });
}

const passedThrough = (response: Response) => response.headers.get("x-middleware-next") === "1";

describe("proxy", () => {
  it("lets public pages through and hands out a CSRF cookie", async () => {
    const response = await proxy(request("/"));
    expect(passedThrough(response)).toBe(true);
    expect(response.headers.get("set-cookie")).toContain(`${CSRF_COOKIE}=`);
  });

  it("doesn't replace an existing CSRF cookie", async () => {
    const response = await proxy(request("/login", { cookies: { [CSRF_COOKIE]: "abc" } }));
    expect(response.headers.get("set-cookie") ?? "").not.toContain(CSRF_COOKIE);
  });

  it("denies routes that aren't in the table", async () => {
    expect((await proxy(request("/admin"))).status).toBe(404);
    const api = await proxy(request("/api/nope"));
    expect(api.status).toBe(404);
    expect(await api.json()).toEqual({ error: { code: "not_found", message: "Not found" } });
  });

  it("answers 405 for a method the rule doesn't list", async () => {
    const response = await proxy(request("/api/auth/me", { method: "DELETE" }));
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET");
  });

  it("redirects anonymous page visits to /login with the way back", async () => {
    const response = await proxy(request("/dashboard?tab=1"));
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/dashboard?tab=1");
  });

  it("answers 401 to anonymous API calls and lets a valid session through", async () => {
    expect((await proxy(request("/api/auth/me"))).status).toBe(401);
    expect((await proxy(request("/api/auth/me", { cookies: { [SESSION_COOKIE]: "garbage" } }))).status).toBe(401);
    expect(passedThrough(await proxy(request("/api/auth/me", { cookies: { [SESSION_COOKIE]: TOKEN } })))).toBe(true);
  });

  it("keeps admin routes from a user's session", async () => {
    expect((await proxy(request("/api/admin/users", { cookies: { [SESSION_COOKIE]: TOKEN } }))).status).toBe(403);
  });

  it("requires the CSRF header to match the cookie on mutating requests", async () => {
    const missing = await proxy(request("/api/auth/logout", { method: "POST", cookies: { [CSRF_COOKIE]: "abc" } }));
    expect(missing.status).toBe(403);
    expect(await missing.json()).toMatchObject({ error: { code: "csrf_failed" } });
    const wrong = await proxy(
      request("/api/auth/logout", { method: "POST", cookies: { [CSRF_COOKIE]: "abc" }, headers: { [CSRF_HEADER]: "abd" } }),
    );
    expect(wrong.status).toBe(403);
    const ok = await proxy(
      request("/api/auth/logout", { method: "POST", cookies: { [CSRF_COOKIE]: "abc" }, headers: { [CSRF_HEADER]: "abc" } }),
    );
    expect(passedThrough(ok)).toBe(true);
  });

  it("rate-limits Google sign-in starts per client IP", async () => {
    const attempt = (ip: string) => proxy(request("/api/auth/google", { headers: { "x-forwarded-for": ip } }));
    for (let i = 0; i < 30; i++) expect(passedThrough(await attempt("9.9.9.9"))).toBe(true);
    const blocked = await attempt("9.9.9.9");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(passedThrough(await attempt("8.8.8.8"))).toBe(true);
  });
});
