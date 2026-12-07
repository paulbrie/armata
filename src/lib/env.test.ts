import { describe, expect, it } from "vitest";
import { environmentFor, parseEnv } from "@/lib/env";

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
    expect(env.ARMATA_LOBBY_URL).toBe("https://battle-lobby--armata.public.bento.ing");
    expect(env.ARMATA_SITE_URL).toBe("https://www.armata.game");
    expect(env.CLAUDE_BIN).toBe("claude");
    expect(env.ARMATA_SIM_BIN).toBe("vendor/armata-sim/armata");
    expect(env.TNN_DIR).toBe(".tnn");
    expect(env.ADMIN_TERMINAL).toBe("off");
  });

  it("requires the Armata URLs to be http(s)", () => {
    expect(() => parseEnv({ ...valid, ARMATA_LOBBY_URL: "ftp://lobby" })).toThrow(/ARMATA_LOBBY_URL/);
    expect(parseEnv({ ...valid, ARMATA_LOBBY_URL: "http://127.0.0.1:8787" }).ARMATA_LOBBY_URL).toBe("http://127.0.0.1:8787");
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

  it("parses the Google sign-in settings", () => {
    const env = parseEnv({
      ...valid,
      APP_URL: "https://example.com/ignored/path",
      AUTH_GOOGLE_ID: "id.apps.googleusercontent.com",
      AUTH_GOOGLE_SECRET: "secret",
      SUPER_ADMIN_EMAILS: " Boss@Example.com , second@example.com,",
    });
    expect(env.APP_URL).toBe("https://example.com");
    expect(env.SUPER_ADMIN_EMAILS).toEqual(["boss@example.com", "second@example.com"]);
    expect(parseEnv(valid).SUPER_ADMIN_EMAILS).toEqual([]);
    expect(() => parseEnv({ ...valid, SUPER_ADMIN_EMAILS: "not-an-email" })).toThrow(/SUPER_ADMIN_EMAILS/);
    expect(() => parseEnv({ ...valid, APP_URL: "ftp://example.com" })).toThrow(/APP_URL/);
  });

  it("takes the public origin from Railway's domain when APP_URL is unset", () => {
    expect(parseEnv({ ...valid, RAILWAY_PUBLIC_DOMAIN: "armata.up.railway.app" }).APP_URL).toBe("https://armata.up.railway.app");
    const custom = parseEnv({ ...valid, APP_URL: "https://armata.example.com", RAILWAY_PUBLIC_DOMAIN: "armata.up.railway.app" });
    expect(custom.APP_URL).toBe("https://armata.example.com");
    expect(parseEnv(valid).APP_URL).toBeUndefined();
  });

  it("lets `next build` collect the routes without the runtime secrets (#431), and only it", () => {
    const build = parseEnv(environmentFor({ NEXT_PHASE: "phase-production-build" }));
    expect(build.JWT_SECRET.length).toBeGreaterThanOrEqual(32);
    expect(build.DATABASE_URL).toMatch(/^postgres:\/\//);
    // what is set is kept
    expect(parseEnv(environmentFor({ NEXT_PHASE: "phase-production-build", ...valid })).JWT_SECRET).toBe(valid.JWT_SECRET);
    // the server still refuses to start without them
    expect(() => parseEnv(environmentFor({ NEXT_PHASE: "phase-production-server" }))).toThrow(/JWT_SECRET/);
    expect(() => parseEnv(environmentFor({}))).toThrow(/DATABASE_URL/);
  });
});
