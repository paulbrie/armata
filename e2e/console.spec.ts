import { expect, test } from "@playwright/test";
import { e2eUser, signIn } from "./user";

// The API console: a bottom bar on every page listing the browser's API calls (both layouts).

// Rate limits are per client IP (X-Real-IP, which nginx sets in production): a run-specific address keeps these
// calls out of the other specs' budget on a long-running dev server.
test.use({ extraHTTPHeaders: { "x-real-ip": `198.51.100.${Math.floor(Math.random() * 250) + 1}` } });

test("the console lists the API calls, failures counted and secrets masked", async ({ page }) => {
  // the page hydrated and its tokens loaded: the form submits through the app, not as a plain HTML form
  const tokensLoaded = page.waitForResponse((response) => response.url().endsWith("/api/tokens") && response.request().method() === "GET");
  await signIn(page, "/agents");
  await tokensLoaded;
  const console = page.getByRole("region", { name: "API console" });
  await expect(console).toBeVisible();
  const name = `console ${test.info().project.name} ${Date.now()}`;

  // a failure: the server's answer to the first creation replaced by a refusal
  await page.route(
    "**/api/tokens",
    (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 409, json: { error: { code: "conflict", message: "You have 10 tokens already: revoke one first" } } })
        : route.fallback(),
    { times: 1 },
  );
  await page.getByLabel("New token").fill(name);
  await page.getByRole("button", { name: "Create token" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  const toggle = console.getByRole("button", { name: /^Console/ });
  await expect(toggle).toContainText("1 error");

  // a success whose answer carries a secret: the token is shown once on the page, never in the console
  await page.getByLabel("New token").fill(name);
  await page.getByRole("button", { name: "Create token" }).click();
  const secret = await page.locator("#token-secret").inputValue();
  expect(secret).toMatch(/^armata_ext_/);

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const calls = console.getByRole("listitem").filter({ hasText: "POST" }).filter({ hasText: "/api/tokens" });
  await expect(calls.filter({ hasText: "409" })).toHaveCount(1);
  const created = calls.filter({ hasText: "201" });
  await created.getByRole("button").click();
  await expect(created).toContainText('"secret": "••••"');
  await expect(created).not.toContainText(secret);

  await console.getByLabel("Filter API calls").fill("DELETE");
  await expect(console.getByText("No call matches the filter.")).toBeVisible();
  await console.getByRole("button", { name: /Clear/ }).click();
  await expect(console.getByText("No API calls yet.")).toBeVisible();

  // leave nothing behind (the console folded first: open, it covers the bottom of the page)
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByTestId("token-list").getByRole("listitem").filter({ hasText: name }).getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByTestId("token-list").getByText(name)).toHaveCount(0);
});

test("calls made while the page loads are recorded too", async ({ page }) => {
  await signIn(page, "/dashboard");
  await expect(page.getByTestId("current-user-email")).toHaveText(e2eUser.email);
  await page.reload();
  await expect(page.getByTestId("current-user-email")).toHaveText(e2eUser.email);
  const console = page.getByRole("region", { name: "API console" });
  await console.getByRole("button", { name: /^Console/ }).click();
  await expect(console.getByRole("listitem").filter({ hasText: "/api/auth/me" })).toContainText("200");
});
