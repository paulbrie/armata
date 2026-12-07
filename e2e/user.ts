import { execFileSync } from "node:child_process";
import { test, type Page } from "@playwright/test";

/** The smoke's test account. Google is the only way in (#434): it gets its sessions from `npm run session:create`. */
export const e2eUser = {
  email: process.env.E2E_EMAIL ?? "e2e@example.com",
};

/** A new session for the test account (authorised first), as the cookie's value. */
export function newSession(hours = 2): string {
  return execFileSync("npm", ["run", "-s", "session:create", "--", "--email", e2eUser.email, "--hours", String(hours)], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, LOG_LEVEL: "warn" },
  })
    .trim()
    .split("\n")
    .at(-1)!;
}

/** Signs the test account in (the session global-setup opened, or `token`), then opens `next` (an app path). */
export async function signIn(page: Page, next = "/dashboard", token = process.env.E2E_SESSION): Promise<void> {
  if (!token) throw new Error("No E2E_SESSION: e2e/global-setup.ts opens one");
  const origin = new URL(test.info().project.use.baseURL!).origin;
  await page.context().addCookies([{ name: "armata_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  await page.goto(next.replace(/^\//, ""));
}
