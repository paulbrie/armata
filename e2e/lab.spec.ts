import { expect, test, type Page } from "@playwright/test";
import { e2eUser } from "./user";

// /lab on both devices: the trainings list, the new-training form's validation, the networks card. It doesn't
// start a training (that would queue real games for the trainer). Paths are relative so the base path is kept.

// The login rate limit is per client IP: this run gets its own address (see play.spec.ts)
const runIp = `203.0.113.${Math.floor(Math.random() * 250) + 1}`;

async function signIn(page: Page, next: string) {
  const origin = new URL(test.info().project.use.baseURL!).origin;
  await page.route(
    (url) => url.origin === origin,
    (route) => route.continue({ headers: { ...route.request().headers(), "x-real-ip": runIp } }),
  );
  await page.goto(`login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(e2eUser.email);
  await page.getByLabel("Password").fill(e2eUser.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(new RegExp(`${next.replace("/", "\\/")}$`));
}

test("lab is protected", async ({ page }) => {
  await page.goto("lab");
  await expect(page).toHaveURL(/\/login\?next=%2Flab$/);
});

test("lab lists trainings and networks, and checks a new training's settings", async ({ page }) => {
  await signIn(page, "/lab");
  await expect(page.getByRole("heading", { name: "Lab", level: 1 })).toBeVisible();
  await expect(page.getByText("Trainings", { exact: true })).toBeVisible();
  await expect(page.getByText("Kept networks")).toBeVisible();
  await expect(page.getByText("Watch a game", { exact: true })).toBeVisible();

  await page.getByLabel("Name", { exact: true }).fill("");
  await page.getByLabel("Variations", { exact: true }).fill("3");
  await page.getByRole("button", { name: "Start training" }).click();
  await expect(page.getByText("Name is required")).toBeVisible();
  await expect(page.getByText("An even number (pairs of opposite nudges)")).toBeVisible();
});

test("a game's length follows where it plays, unless typed by hand", async ({ page }) => {
  await signIn(page, "/lab");
  const length = page.getByLabel("Longest game (s)");
  const runner = page.getByLabel("Where it plays");
  await expect(length).toHaveValue("1860"); // a whole battle in the browser
  await runner.selectOption("server");
  await expect(length).toHaveValue("300"); // each decision replays the battle on the server
  await runner.selectOption("browser");
  await expect(length).toHaveValue("1860");
  await length.fill("2400");
  await runner.selectOption("server");
  await expect(length).toHaveValue("2400");
});
