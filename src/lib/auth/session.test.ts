import { describe, expect, it } from "vitest";
import { oauthFlowCookieOptions, SESSION_TTL_SECONDS, sessionCookieOptions } from "@/lib/auth/session";

// The sessions themselves live in the database: sessionsService.test.ts (#434).
describe("session cookies", () => {
  it("sets an httpOnly cookie scoped to the base path", () => {
    expect(sessionCookieOptions(60)).toEqual({ httpOnly: true, secure: false, sameSite: "lax", path: "/", maxAge: 60 });
    expect(sessionCookieOptions().maxAge).toBe(SESSION_TTL_SECONDS);
    expect(SESSION_TTL_SECONDS).toBe(168 * 3600);
  });

  it("keeps the Google sign-in cookie to the auth API", () => {
    expect(oauthFlowCookieOptions(600)).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/api/auth", maxAge: 600 });
  });
});
