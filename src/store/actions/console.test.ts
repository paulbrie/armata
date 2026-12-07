import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { $console, initialConsoleState } from "@/store/subjects";
import {
  apiCallPath,
  selectApiCall,
  startApiConsole,
  toggleApiConsole,
  visibleApiCalls,
} from "@/store/actions/console";
import { AuthApiClient } from "@/services/client/auth-api-client";
import { MASK, resetApiCallEvents } from "@/services/client/api-call-events";
import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import type { ApiCallEntry } from "@/store/types";
import { OkResponseSchema } from "@/schemas/api/common";

/** A client posting a secret-looking field (the app's own calls no longer carry passwords, #434). */
class SecretClient extends BaseApiClient {
  constructor(fetcher: Fetcher) {
    super("/api/auth", fetcher, "/projects/app");
  }
  send(body: { email: string; password: string }) {
    return this.post("/login", OkResponseSchema, body);
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const user = {
  id: "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f",
  email: "ana@example.com",
  role: "user",
  createdAt: "2026-11-14T10:00:00.000Z",
  updatedAt: "2026-11-14T10:00:00.000Z",
};

describe("console actions", () => {
  let stop: () => void = () => {};

  beforeEach(() => {
    $console.next(initialConsoleState());
    vi.stubGlobal("window", {});
  });
  afterEach(() => {
    stop();
    resetApiCallEvents();
  });

  it("records the calls the API clients make, secrets masked", async () => {
    stop = startApiConsole();
    const fetcher = vi.fn<Fetcher>(async (url) =>
      url.endsWith("/login") ? json(401, { error: { code: "unauthorized", message: "Invalid email or password" } }) : json(200, { user }),
    );
    await new AuthApiClient(fetcher, "/projects/app").me();
    await expect(new SecretClient(fetcher).send({ email: "ana@example.com", password: "a secret password" })).rejects.toThrow();

    const [me, login] = $console.getValue().entries;
    expect(me).toMatchObject({ method: "GET", url: "/projects/app/api/auth/me", state: "ok", status: 200 });
    expect(me.responseBody).toContain("ana@example.com");
    expect(login).toMatchObject({ method: "POST", state: "error", status: 401, errorCode: "unauthorized" });
    expect(login.requestBody).toContain(MASK);
    expect(login.requestBody).not.toContain("a secret password");
  });

  it("stops recording once stopped", async () => {
    startApiConsole()();
    await new AuthApiClient(async () => json(200, { user }), "").me();
    expect($console.getValue().entries).toEqual([]);
  });

  it("toggles open and selects / collapses a call", () => {
    toggleApiConsole();
    expect($console.getValue().open).toBe(true);
    toggleApiConsole(true);
    expect($console.getValue().open).toBe(true);
    toggleApiConsole();
    expect($console.getValue().open).toBe(false);
    selectApiCall("c1");
    expect($console.getValue().selectedId).toBe("c1");
    selectApiCall("c1");
    expect($console.getValue().selectedId).toBeNull();
  });
});

describe("apiCallPath / visibleApiCalls", () => {
  const entry = (id: string, method: string, url: string, status: number | null): ApiCallEntry => ({
    id,
    method,
    url,
    startedAt: 0,
    state: status === null ? "pending" : status < 400 ? "ok" : "error",
    status,
    durationMs: null,
    errorCode: null,
    errorMessage: null,
    requestBody: null,
    responseBody: null,
  });
  const entries = [
    entry("1", "GET", "/projects/app/api/auth/me", 200),
    entry("2", "POST", "/projects/app/api/auth/login", 401),
    entry("3", "GET", "/projects/app/api/agents", null),
  ];

  it("strips the base path for display", () => {
    expect(apiCallPath("/projects/app/api/auth/me", "/projects/app")).toBe("/api/auth/me");
    expect(apiCallPath("/api/auth/me", "")).toBe("/api/auth/me");
    expect(apiCallPath("/projects/application/api", "/projects/app")).toBe("/projects/application/api");
  });

  it("lists newest first, filtered by method, path or status", () => {
    expect(visibleApiCalls(entries, "").map((item) => item.id)).toEqual(["3", "2", "1"]);
    expect(visibleApiCalls(entries, " post ").map((item) => item.id)).toEqual(["2"]);
    expect(visibleApiCalls(entries, "401").map((item) => item.id)).toEqual(["2"]);
    expect(visibleApiCalls(entries, "pending").map((item) => item.id)).toEqual(["3"]);
    expect(visibleApiCalls(entries, "auth").map((item) => item.id)).toEqual(["2", "1"]);
    expect(entries.map((item) => item.id)).toEqual(["1", "2", "3"]);
  });
});
