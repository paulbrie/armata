import { expect, test } from "@playwright/test";
import { e2eUser } from "./user";

// Paths are relative ("login", not "/login") so they resolve under the base path in baseURL.

test("home loads", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "Armata", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in" }).first()).toBeVisible();
});

test("the dashboard is protected: anonymous visits go to login", async ({ page }) => {
  await page.goto("dashboard");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard$/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("a wrong password shows an error and stays on login", async ({ page }) => {
  await page.goto("login");
  await page.getByLabel("Email").fill(e2eUser.email);
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Invalid email or password");
  await expect(page).toHaveURL(/\/login$/);
});

test("login reaches the dashboard with the current user, logout leaves it", async ({ page }) => {
  await page.goto("dashboard");
  await page.getByLabel("Email").fill(e2eUser.email.toUpperCase());
  await page.getByLabel("Password").fill(e2eUser.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByTestId("current-user-email")).toHaveText(e2eUser.email);

  // reload: the session cookie alone gets the user back from /api/auth/me into the store
  await page.reload();
  await expect(page.getByTestId("current-user-email")).toHaveText(e2eUser.email);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("dashboard");
  await expect(page).toHaveURL(/\/login\?next=/);
});
