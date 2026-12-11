import { expect, test } from "@playwright/test";
import { e2eUser, newSession, signIn } from "./user";

// Paths are relative ("login", not "/login") so they resolve under the base path in baseURL.

test("home loads", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "How small can a commander be?", level: 1 })).toBeVisible();
  // the board: the networks their owners show (#429)
  await expect(page.getByTestId("arena-board")).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in" }).first()).toBeVisible();
});

test("every page's footer says how to reach me: X and LinkedIn, in a new tab (#584)", async ({ page }) => {
  for (const path of ["./", "networks"]) {
    await page.goto(path);
    const footer = page.getByRole("contentinfo");
    await expect(footer.getByRole("heading", { name: "Contact me" })).toBeVisible();
    await expect(footer.getByRole("link", { name: /^X · @aelythe/ })).toHaveAttribute("href", "https://x.com/aelythe");
    await expect(footer.getByRole("link", { name: /^LinkedIn · paul-brie/ })).toHaveAttribute("href", "https://www.linkedin.com/in/paul-brie");
    await expect(footer.getByRole("link", { name: /^X/ })).toHaveAttribute("target", "_blank");
  }
});

test("the browser extension downloads from home, without signing in (#447)", async ({ page }) => {
  await page.goto("./");
  const link = page.getByRole("link", { name: "Download the extension" });
  await expect(link).toBeVisible();
  const response = await page.request.get((await link.getAttribute("href"))!);
  expect(response.status()).toBe(200);
  expect((await response.body()).subarray(0, 2).toString()).toBe("PK"); // a zip
});

test("the dashboard is protected: anonymous visits go to login", async ({ page }) => {
  await page.goto("dashboard");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard$/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("a session reaches the dashboard with the current user; signing out ends it for good (#434)", async ({ page }) => {
  // its own session: signing out deletes it, and the other specs share the global one
  const token = newSession(1);
  await signIn(page, "/dashboard", token);
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByTestId("current-user-email")).toHaveText(e2eUser.email);

  // reload: the session cookie alone gets the user back from /api/auth/me into the store
  await page.reload();
  await expect(page.getByTestId("current-user-email")).toHaveText(e2eUser.email);

  await page.getByRole("button", { name: "Sign out" }).locator("visible=true").click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("dashboard");
  await expect(page).toHaveURL(/\/login\?next=/);
  // a copy of the cookie is useless once signed out: the session is gone from the database
  await signIn(page, "/dashboard", token);
  await expect(page).toHaveURL(/\/login\?next=/);
});

test("the login page offers Google sign-in, keeping the return path", async ({ page }) => {
  await page.goto("login?next=%2Fdashboard%3Ftab%3D2");
  const google = page.getByRole("link", { name: "Continue with Google" });
  await expect(google).toBeVisible();
  // the only way in (#434)
  await expect(page.getByLabel("Password")).toHaveCount(0);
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
  await signIn(page, "/dashboard");
  await expect(page.getByTestId("current-user-email")).toHaveText(e2eUser.email);
  await expect(page.getByTestId("users-link")).toHaveCount(0);
  expect((await page.request.get("api/admin/users")).status()).toBe(403);
  expect((await page.goto("admin/users"))?.status()).toBe(403);
});
