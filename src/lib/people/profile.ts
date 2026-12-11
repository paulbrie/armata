import type { GoogleProfileClaims } from "@/lib/auth/google";
import type { SignInProfile } from "@/schemas/entities/admin-user";

/**
 * #908: who asks to join, from their Google sign-in alone: Google's profile claims, the device they asked from and
 * whether their address is a public mailbox's. Nothing here looks anywhere else (the admins' "Look them up" does,
 * on a button: `lookup.ts`).
 */

/** Public mailbox domains: an address there says nothing of an organisation. */
const FREE_MAIL = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "ymail.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "gmx.com",
  "gmx.de",
  "gmx.net",
  "web.de",
  "mail.com",
  "yandex.com",
  "yandex.ru",
  "mail.ru",
  "zoho.com",
  "tutanota.com",
  "fastmail.com",
  "qq.com",
  "163.com",
  "orange.fr",
  "free.fr",
  "laposte.net",
  "yahoo.fr",
  "hotmail.fr",
  "libero.it",
  "seznam.cz",
  "wp.pl",
]);

export const emailDomain = (email: string): string => email.slice(email.lastIndexOf("@") + 1).toLowerCase();

/** The address is a public mailbox's (gmail.com, a yahoo.* or hotmail.*…), not an organisation's. */
export function isFreeMail(email: string): boolean {
  const domain = emailDomain(email);
  return FREE_MAIL.has(domain) || /^(yahoo|hotmail|outlook|live)\.[a-z.]+$/.test(domain);
}

/** "Chrome on macOS", "Safari on iPhone"… from a user agent; null when it says nothing we know. */
export function deviceOf(userAgent: string | null | undefined): string | null {
  if (!userAgent) return null;
  const ua = userAgent;
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(ua)
            ? "macOS"
            : /CrOS/.test(ua)
              ? "ChromeOS"
              : /Linux/.test(ua)
                ? "Linux"
                : null;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /Firefox\/|FxiOS/.test(ua)
        ? "Firefox"
        : /Chrome\/|CriOS/.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : null;
  if (!os && !browser) return null;
  return [browser, os].filter(Boolean).join(" on ");
}

const text = (value: string | null, max: number) => value?.trim().slice(0, max) || null;

/** The profile kept on an access request: Google's claims, the device, the kind of address. */
export function signInProfile(email: string, claims: GoogleProfileClaims | undefined, userAgent: string | null, now = new Date()): SignInProfile {
  const picture = claims?.picture && /^https:\/\//.test(claims.picture) && claims.picture.length <= 2048 ? claims.picture : null;
  return {
    picture,
    givenName: text(claims?.givenName ?? null, 200),
    familyName: text(claims?.familyName ?? null, 200),
    hostedDomain: text(claims?.hostedDomain ?? null, 255),
    locale: text(claims?.locale ?? null, 35),
    device: deviceOf(userAgent),
    freeMail: isFreeMail(email),
    at: now.toISOString(),
  };
}

/** One line for an admin: "Workspace example.com · language fr · Chrome on macOS", or the address's kind. */
export function profileLine(email: string, profile: SignInProfile): string {
  const domain = emailDomain(email);
  return [
    profile.hostedDomain
      ? `Google Workspace account of ${profile.hostedDomain}`
      : profile.freeMail
        ? `personal address (${domain})`
        : `address at ${domain}`,
    profile.locale ? `language ${profile.locale}` : null,
    profile.device ? `asked from ${profile.device}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
