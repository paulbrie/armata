import { describe, expect, it, vi } from "vitest";
import type { SendMail } from "@/lib/mail";

vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return {
    ...actual,
    env: actual.parseEnv({ ...process.env, APP_URL: "https://armata.example.com", SUPER_ADMIN_EMAILS: "boss@example.com", SMTP_URL: undefined }),
  };
});

const { accessRequestMail, notifyAccessRequest, usersPageUrl } = await import("@/services/server/notificationsService");

describe("notificationsService: access requests by email (#430)", () => {
  it("writes who asks and where to answer", () => {
    expect(usersPageUrl()).toBe("https://armata.example.com/admin/users");
    const mail = accessRequestMail({ email: "player@example.com", name: "Player One", again: false });
    expect(mail.subject).toBe("Armata: Player One asks to join");
    expect(mail.text).toContain("Player One <player@example.com>");
    expect(mail.text).toContain("https://armata.example.com/admin/users");
    expect(accessRequestMail({ email: "player@example.com", name: null, again: true }).subject).toBe("Armata: player@example.com asks to join (again)");
  });

  it("says who they are, as their Google sign-in tells (#908)", () => {
    const profile = {
      picture: null,
      givenName: "Player",
      familyName: "One",
      hostedDomain: "example.com",
      locale: "fr",
      device: "Chrome on macOS",
      freeMail: false,
      at: "2026-12-11T12:00:00.000Z",
    };
    expect(accessRequestMail({ email: "player@example.com", name: "Player One", again: false, profile }).text).toContain(
      "Google Workspace account of example.com · language fr · asked from Chrome on macOS.",
    );
  });

  it("sends it to the super admins", async () => {
    const send = vi.fn<SendMail>(async () => {});
    await expect(notifyAccessRequest({ email: "player@example.com", name: null, again: false }, send)).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: ["boss@example.com"], subject: "Armata: player@example.com asks to join" }));
  });

  it("sends nothing without an SMTP server, and never throws when sending fails", async () => {
    await expect(notifyAccessRequest({ email: "player@example.com", name: null, again: false }, null)).resolves.toBe(false);
    const failing = vi.fn<SendMail>(async () => {
      throw new Error("connection refused");
    });
    await expect(notifyAccessRequest({ email: "player@example.com", name: null, again: false }, failing)).resolves.toBe(false);
  });
});
