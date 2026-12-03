import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { sessionCookieOptions, signSession, verifySession } from "@/lib/auth/session";

const user = { id: "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f", email: "ana@example.com", role: "admin" as const };

describe("session tokens", () => {
  it("round-trips the user's claims", async () => {
    const claims = await verifySession(await signSession(user));
    expect(claims).toMatchObject({ sub: user.id, email: user.email, role: "admin" });
    expect(claims!.exp - claims!.iat).toBe(168 * 3600);
  });

  it("rejects missing, tampered, expired and foreign tokens", async () => {
    expect(await verifySession(undefined)).toBeNull();
    const token = await signSession(user);
    expect(await verifySession(`${token.slice(0, -2)}xx`)).toBeNull();
    expect(await verifySession(await signSession(user, -10))).toBeNull();
    const foreign = await new SignJWT({ email: user.email, role: "admin" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("another-secret-another-secret-0123456"));
    expect(await verifySession(foreign)).toBeNull();
  });

  it("rejects a valid signature over an unexpected payload", async () => {
    const bad = await new SignJWT({ email: user.email, role: "superuser" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setIssuer("armata")
      .setAudience("armata")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("test-secret-test-secret-test-secret-0123"));
    expect(await verifySession(bad)).toBeNull();
  });

  it("sets an httpOnly cookie scoped to the base path", () => {
    expect(sessionCookieOptions(60)).toEqual({ httpOnly: true, secure: false, sameSite: "lax", path: "/", maxAge: 60 });
  });
});
