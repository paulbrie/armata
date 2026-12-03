import { describe, expect, it, vi } from "vitest";
import { AuthApiClient } from "@/services/client/auth-api-client";
import type { Fetcher } from "@/services/client/base-api-client";

const user = {
  id: "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f",
  email: "ana@example.com",
  role: "user",
  createdAt: "2026-11-14T10:00:00.000Z",
  updatedAt: "2026-11-14T10:00:00.000Z",
};
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

describe("AuthApiClient", () => {
  it("posts normalized credentials to /api/auth/login", async () => {
    const fetcher = vi.fn<Fetcher>(async () => json({ user }));
    const result = await new AuthApiClient(fetcher, "/base").login({ email: " Ana@Example.com", password: "pw" });
    expect(result.user.email).toBe("ana@example.com");
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("/base/api/auth/login");
    expect(JSON.parse(String(init.body))).toEqual({ email: "ana@example.com", password: "pw" });
  });

  it("rejects invalid credentials locally, before any request", () => {
    const fetcher = vi.fn<Fetcher>();
    expect(() => new AuthApiClient(fetcher, "").login({ email: "nope", password: "" })).toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("reads /api/auth/me and posts /api/auth/logout", async () => {
    const fetcher = vi.fn<Fetcher>(async (url) => json(url.endsWith("/me") ? { user } : { ok: true }));
    const client = new AuthApiClient(fetcher, "");
    await expect(client.me()).resolves.toEqual({ user });
    await expect(client.logout()).resolves.toEqual({ ok: true });
    expect(fetcher.mock.calls.map(([url, init]) => `${init.method} ${url}`)).toEqual(["GET /api/auth/me", "POST /api/auth/logout"]);
  });
});
