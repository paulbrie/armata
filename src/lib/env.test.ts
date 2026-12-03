import { describe, expect, it } from "vitest";
import { parseEnv } from "@/lib/env";

const valid = {
  DATABASE_URL: "postgres://u:p@localhost:5560/db",
  JWT_SECRET: "x".repeat(32),
};

describe("parseEnv", () => {
  it("accepts the minimum and applies defaults", () => {
    const env = parseEnv(valid);
    expect(env).toMatchObject({ NODE_ENV: "development", SESSION_TTL_HOURS: 168, LOG_LEVEL: "info" });
    expect(env.CRON_SECRET).toBeUndefined();
    expect(env.COOKIE_SECURE).toBeUndefined();
  });

  it("requires DATABASE_URL to be a postgres URL", () => {
    expect(() => parseEnv({ ...valid, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
    expect(() => parseEnv({ ...valid, DATABASE_URL: "mysql://localhost/db" })).toThrow(/DATABASE_URL/);
    expect(parseEnv({ ...valid, DATABASE_URL: "postgresql://localhost/db" }).DATABASE_URL).toBe("postgresql://localhost/db");
  });

  it("requires JWT_SECRET of at least 32 characters", () => {
    expect(() => parseEnv({ ...valid, JWT_SECRET: "short" })).toThrow(/at least 32/);
  });

  it("treats empty strings as unset", () => {
    const env = parseEnv({ ...valid, CRON_SECRET: "", LOG_LEVEL: "" });
    expect(env.CRON_SECRET).toBeUndefined();
    expect(env.LOG_LEVEL).toBe("info");
  });

  it("coerces numbers and booleans", () => {
    const env = parseEnv({ ...valid, SESSION_TTL_HOURS: "12", COOKIE_SECURE: "false" });
    expect(env.SESSION_TTL_HOURS).toBe(12);
    expect(env.COOKIE_SECURE).toBe(false);
    expect(() => parseEnv({ ...valid, COOKIE_SECURE: "yes" })).toThrow();
  });

});
