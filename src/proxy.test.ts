import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { CSRF_COOKIE, CSRF_HEADER, SESSION_COOKIE } from "@/lib/auth/constants";

const user = { sub: "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f", email: "ana@example.com", role: "user" as const };
const TOKEN = "a".repeat(43);
// #441: an admin, and a super admin (SUPER_ADMIN_EMAILS)
const ADMIN_TOKEN = "b".repeat(43);
const ROOT_TOKEN = "c".repeat(43);
const sessionsByToken: Record<string, unknown> = {
  [TOKEN]: user,
  [ADMIN_TOKEN]: { sub: "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e80", email: "boss@example.com", role: "admin" },
  [ROOT_TOKEN]: { sub: "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e81", email: "root@example.com", role: "admin" },
};

// sessions live in the database (#434): the proxy asks sessionsService, which has its own tests
vi.mock("@/services/server/sessionsService", () => ({
  resolveSession: async (token: string | undefined) => (token ? (sessionsByToken[token] ?? null) : null),
}));
vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return { ...actual, env: actual.parseEnv({ ...process.env, SUPER_ADMIN_EMAILS: "root@example.com" }) };
});

// the proxy's own log lines (#444: how loud each denial is)
const proxyLog = vi.hoisted(() => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { child: () => proxyLog } }));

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

  it("logs scanners' 404s and 405s at debug, refused sessions as warnings (#444)", async () => {
    proxyLog.debug.mockClear();
    proxyLog.warn.mockClear();
    await proxy(request("/.env"));
    await proxy(request("/", { method: "POST" }));
    expect(proxyLog.debug).toHaveBeenCalledTimes(2);
    expect(proxyLog.debug).toHaveBeenCalledWith(
      { method: "GET", pathname: "/.env", status: 404, code: "not_found" },
      "request denied",
    );
    expect(proxyLog.warn).not.toHaveBeenCalled();
    await proxy(request("/api/auth/me"));
    expect(proxyLog.warn).toHaveBeenCalledWith(expect.objectContaining({ status: 401 }), "request denied");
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

  it("keeps the terminal, viewing as someone and moving networks to super admins, not every admin (#441)", async () => {
    const id = "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f";
    for (const path of ["/admin/terminal", "/api/admin/terminal", `/api/admin/terminal/${id}/output`, "/api/admin/networks"]) {
      expect((await proxy(request(path, { cookies: { [SESSION_COOKIE]: ADMIN_TOKEN } }))).status).toBe(403);
      expect(passedThrough(await proxy(request(path, { cookies: { [SESSION_COOKIE]: ROOT_TOKEN } })))).toBe(true);
    }
    const viewAs = (token: string) =>
      proxy(
        request(`/api/admin/users/${id}/impersonation`, {
          method: "POST",
          cookies: { [SESSION_COOKIE]: token, [CSRF_COOKIE]: "abc" },
          headers: { [CSRF_HEADER]: "abc" },
        }),
      );
    expect((await viewAs(ADMIN_TOKEN)).status).toBe(403);
    expect(passedThrough(await viewAs(ROOT_TOKEN))).toBe(true);
    // the way back is any signed-in session's: it acts as the viewed account meanwhile
    const stop = await proxy(
      request("/api/auth/impersonation", { method: "DELETE", cookies: { [SESSION_COOKIE]: TOKEN, [CSRF_COOKIE]: "abc" }, headers: { [CSRF_HEADER]: "abc" } }),
    );
    expect(passedThrough(stop)).toBe(true);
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

it("limits ops before bearer verification and shares a bucket across unknown paths and methods", async () => {
  vi.useFakeTimers();
  try {
    vi.clearAllMocks();
    const headers = { "x-real-ip": "192.0.2.10" };
    for (let i = 0; i < 30; i++) {
      const response = await proxy(request("/api/ops", { headers }));
      expect(passedThrough(response)).toBe(true);
      expect(response.headers.has("set-cookie")).toBe(false);
      expect((await proxy(request("/api/ops/missing-" + i, { headers }))).status).toBe(404);
    }
    expect(proxyLog.debug).toHaveBeenCalledTimes(1);
    expect(proxyLog.warn).not.toHaveBeenCalled();
    for (const path of ["/api/ops", "/api/ops/another"]) {
      expect((await proxy(request(path, { headers }))).status).toBe(429);
    }
    expect((await proxy(request("/api/ops", { headers, method: "POST" }))).status).toBe(429);
    expect(proxyLog.warn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(proxyLog.debug).toHaveBeenLastCalledWith({ count: 29 }, expect.any(String));
    expect(proxyLog.warn).toHaveBeenLastCalledWith({ count: 2 }, expect.any(String));
  } finally {
    vi.useRealTimers();
  }
});
