import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatBody,
  MASK,
  MAX_BODY_CHARS,
  maskSecrets,
  onApiCall,
  resetApiCallEvents,
  trackApiCall,
  type ApiCallEvent,
} from "@/services/client/api-call-events";

afterEach(() => resetApiCallEvents());

describe("maskSecrets", () => {
  it("masks secret-looking keys at any depth, leaving the rest", () => {
    expect(
      maskSecrets({
        email: "a@b.co",
        password: "hunter2",
        nested: { accessToken: "t", list: [{ apiKey: "k", name: "x" }], clientSecret: { deep: 1 } },
        count: 3,
      }),
    ).toEqual({
      email: "a@b.co",
      password: MASK,
      nested: { accessToken: MASK, list: [{ apiKey: MASK, name: "x" }], clientSecret: MASK },
      count: 3,
    });
    expect(maskSecrets("plain")).toBe("plain");
    expect(maskSecrets(null)).toBeNull();
  });
});

describe("formatBody", () => {
  it("pretty-prints masked JSON, null without a body", () => {
    expect(formatBody(undefined)).toBeNull();
    expect(formatBody({ password: "x" })).toBe(`{\n  "password": "${MASK}"\n}`);
  });

  it("truncates very large bodies", () => {
    const text = formatBody({ blob: "x".repeat(MAX_BODY_CHARS * 2) })!;
    expect(text.length).toBeLessThan(MAX_BODY_CHARS + 50);
    expect(text.endsWith("… (truncated)")).toBe(true);
  });
});

describe("trackApiCall", () => {
  it("does nothing outside the browser", () => {
    const listener = vi.fn();
    onApiCall(listener);
    trackApiCall("GET", "/api/x", undefined)({ status: 200, ok: true });
    expect(listener).not.toHaveBeenCalled();
  });

  it("reports start and end once, with masked bodies and a duration", () => {
    vi.stubGlobal("window", {});
    const events: ApiCallEvent[] = [];
    onApiCall((event) => events.push(event));
    const done = trackApiCall("POST", "/app/api/auth/login", { email: "a@b.co", password: "secret" });
    done({ status: 401, ok: false, responseBody: { error: { code: "unauthorized" } }, error: { code: "unauthorized", message: "No" } });
    done({ status: 200, ok: true });

    expect(events).toHaveLength(2);
    const [start, end] = events;
    expect(start).toMatchObject({ type: "start", method: "POST", url: "/app/api/auth/login" });
    expect(start.type === "start" && start.requestBody).toContain(MASK);
    expect(start.type === "start" && start.requestBody).not.toContain("secret");
    expect(end).toMatchObject({ type: "end", id: start.id, status: 401, ok: false, error: { code: "unauthorized" } });
    expect(end.type === "end" && end.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("replays calls made before anyone listened to the first listener", () => {
    vi.stubGlobal("window", {});
    trackApiCall("GET", "/api/auth/me", undefined)({ status: 200, ok: true });
    const first = vi.fn();
    onApiCall(first);
    expect(first.mock.calls.map(([event]) => event.type)).toEqual(["start", "end"]);
    const second = vi.fn();
    onApiCall(second);
    expect(second).not.toHaveBeenCalled();
  });

  it("stops reporting to a listener that unsubscribed, and survives a throwing one", () => {
    vi.stubGlobal("window", {});
    const kept = vi.fn();
    const stop = onApiCall(() => {
      throw new Error("boom");
    });
    onApiCall(kept);
    trackApiCall("GET", "/api/x", undefined);
    expect(kept).toHaveBeenCalledTimes(1);
    stop();
    trackApiCall("GET", "/api/y", undefined);
    expect(kept).toHaveBeenCalledTimes(2);
  });
});
