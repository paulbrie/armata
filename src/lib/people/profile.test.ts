import { describe, expect, it } from "vitest";
import { deviceOf, isFreeMail, profileLine, signInProfile } from "@/lib/people/profile";

const MAC_CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const WINDOWS_EDGE =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";

describe("sign-in profile (#908)", () => {
  it("names the browser and the system", () => {
    expect(deviceOf(MAC_CHROME)).toBe("Chrome on macOS");
    expect(deviceOf(IPHONE_SAFARI)).toBe("Safari on iPhone");
    expect(deviceOf(WINDOWS_EDGE)).toBe("Edge on Windows");
    expect(deviceOf("curl/8.0")).toBeNull();
    expect(deviceOf(null)).toBeNull();
  });

  it("tells a public mailbox from an organisation's address", () => {
    expect(isFreeMail("a@gmail.com")).toBe(true);
    expect(isFreeMail("a@yahoo.co.uk")).toBe(true);
    expect(isFreeMail("a@Example.com")).toBe(false);
  });

  it("keeps Google's claims, an https photo only", () => {
    const at = new Date("2026-12-11T12:00:00Z");
    const claims = { givenName: " Ana ", familyName: "Lee", picture: "javascript:alert(1)", locale: "fr", hostedDomain: "acme.io" };
    expect(signInProfile("ana@acme.io", claims, MAC_CHROME, at)).toEqual({
      picture: null,
      givenName: "Ana",
      familyName: "Lee",
      hostedDomain: "acme.io",
      locale: "fr",
      device: "Chrome on macOS",
      freeMail: false,
      at: "2026-12-11T12:00:00.000Z",
    });
    expect(signInProfile("x@gmail.com", { ...claims, picture: "https://lh3.googleusercontent.com/a/x" }, null, at).picture).toBe(
      "https://lh3.googleusercontent.com/a/x",
    );
  });

  it("says it in one line", () => {
    const profile = signInProfile("ana@acme.io", { givenName: null, familyName: null, picture: null, locale: "fr", hostedDomain: "acme.io" }, MAC_CHROME);
    expect(profileLine("ana@acme.io", profile)).toBe("Google Workspace account of acme.io · language fr · asked from Chrome on macOS");
    expect(profileLine("x@gmail.com", signInProfile("x@gmail.com", undefined, null))).toBe("personal address (gmail.com)");
    expect(profileLine("x@acme.io", signInProfile("x@acme.io", undefined, null))).toBe("address at acme.io");
  });
});
