import { expect, test } from "@playwright/test";
import { e2eUser } from "./user";

// Paths are relative ("login", not "/login") so they resolve under the base path in baseURL.

test("home loads", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "How small can a commander be?", level: 1 })).toBeVisible();
  // the board: the networks their owners show (#429)
  await expect(page.getByTestId("arena-board")).toBeVisible();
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

test("the login page offers Google sign-in, keeping the return path", async ({ page }) => {
  await page.goto("login?next=%2Fdashboard%3Ftab%3D2");
  const google = page.getByRole("link", { name: "Continue with Google" });
  await expect(google).toBeVisible();
  expect(await google.getAttribute("href")).toMatch(/\/api\/auth\/google\?next=%2Fdashboard%3Ftab%3D2$/);
});

test("a failed Google sign-in comes back to login with its message", async ({ page }) => {
  // no OAuth flow cookie: the callback refuses and redirects
  await page.goto("api/auth/callback/google?code=x&state=y");
  await expect(page).toHaveURL(/\/login\?error=google_expired$/);
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Google sign-in took too long");
});

test("a sign-in waiting for the admin says so, as news (#430)", async ({ page }) => {
  await page.goto("login?error=access_pending");
  await expect(page.getByRole("main").getByRole("status")).toContainText("Your request to join was sent to the admin");
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
});

test("the Users page is for admins only (#430)", async ({ page }) => {
  await page.goto("login");
  await page.getByLabel("Email").fill(e2eUser.email);
  await page.getByLabel("Password").fill(e2eUser.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByTestId("users-link")).toHaveCount(0);
  expect((await page.request.get("api/admin/users")).status()).toBe(403);
  expect((await page.goto("admin/users"))?.status()).toBe(403);
});
