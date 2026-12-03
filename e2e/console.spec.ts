import { expect, test } from "@playwright/test";
import { e2eUser } from "./user";

// The API console: a bottom bar on every page listing the browser's API calls (both layouts).

// The login rate limit is per client IP (X-Real-IP, which nginx sets in production): a run-specific address
// keeps these logins out of the other specs' budget on a long-running dev server.
test.use({ extraHTTPHeaders: { "x-real-ip": `198.51.100.${Math.floor(Math.random() * 250) + 1}` } });

test("the console lists the API calls, with secrets masked", async ({ page }) => {
  await page.goto("login");
  const console = page.getByRole("region", { name: "API console" });
  await expect(console).toBeVisible();

  await page.getByLabel("Email").fill(e2eUser.email);
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();

  const toggle = console.getByRole("button", { name: /^Console/ });
  await expect(toggle).toContainText("1 error");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");

  const call = console.getByRole("listitem").filter({ hasText: "/api/auth/login" });
  await expect(call).toContainText("POST");
  await expect(call).toContainText("401");
  await call.getByRole("button").click();
  await expect(call).toContainText("unauthorized: Invalid email or password");
  await expect(call).toContainText('"password": "••••"');
  await expect(call).not.toContainText("not-the-password");

  await console.getByLabel("Filter API calls").fill("GET");
  await expect(console.getByText("No call matches the filter.")).toBeVisible();
  await console.getByRole("button", { name: /Clear/ }).click();
  await expect(console.getByText("No API calls yet.")).toBeVisible();
});

test("calls made while the page loads are recorded too", async ({ page }) => {
  await page.goto("login");
  await page.getByLabel("Email").fill(e2eUser.email);
  await page.getByLabel("Password").fill(e2eUser.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.reload();
  await expect(page.getByTestId("current-user-email")).toHaveText(e2eUser.email);
  const console = page.getByRole("region", { name: "API console" });
  await console.getByRole("button", { name: /^Console/ }).click();
  await expect(console.getByRole("listitem").filter({ hasText: "/api/auth/me" })).toContainText("200");
});
