import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ApiError, BaseApiClient, readCookie, type Fetcher } from "@/services/client/base-api-client";

const ThingSchema = z.object({ id: z.number() });

class ThingsClient extends BaseApiClient {
  constructor(fetcher: Fetcher, basePath?: string) {
    super("/api/things", fetcher, basePath);
  }
  one() {
    return this.get("/1", ThingSchema);
  }
  create(name: string) {
    return this.post("", ThingSchema, { name });
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("readCookie", () => {
  it("finds a cookie by name and decodes it", () => {
    expect(readCookie("b", "a=1; b=x%3Dy; c=3")).toBe("x=y");
    expect(readCookie("z", "a=1")).toBeUndefined();
    expect(readCookie("a", undefined)).toBeUndefined();
  });
});

describe("BaseApiClient", () => {
  it("prefixes the base path and parses the response with the schema", async () => {
    const fetcher = vi.fn<Fetcher>(async () => json(200, { id: 1, extra: true }));
    await expect(new ThingsClient(fetcher, "/projects/app").one()).resolves.toEqual({ id: 1 });
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("/projects/app/api/things/1");
    expect(init).toMatchObject({ method: "GET", credentials: "same-origin" });
    expect(init.headers).not.toHaveProperty("x-csrf-token");
  });

  it("sends the CSRF cookie back as a header on mutating calls", async () => {
    vi.stubGlobal("document", { cookie: "other=1; armata_csrf=tok123" });
    const fetcher = vi.fn<Fetcher>(async () => json(201, { id: 2 }));
    await new ThingsClient(fetcher, "").create("box");
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("/api/things");
    expect(init.headers).toMatchObject({ "x-csrf-token": "tok123", "content-type": "application/json" });
    expect(init.body).toBe(JSON.stringify({ name: "box" }));
  });

  it("throws the server's error code and message as ApiError", async () => {
    const body = { error: { code: "validation_error", message: "Invalid input", issues: [{ path: "name", message: "Required" }] } };
    const client = new ThingsClient(async () => json(400, body), "");
    const error = await client.create("").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, code: "validation_error", message: "Invalid input", issues: body.error.issues });
  });

  it("maps non-JSON failures, network failures and off-contract responses", async () => {
    await expect(new ThingsClient(async () => new Response("bad gateway", { status: 502 }), "").one()).rejects.toMatchObject({
      status: 502,
      code: "http_error",
    });
    await expect(
      new ThingsClient(async () => {
        throw new TypeError("Failed to fetch");
      }, "").one(),
    ).rejects.toMatchObject({ status: 0, code: "network_error" });
    await expect(new ThingsClient(async () => json(200, { id: "1" }), "").one()).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
});
