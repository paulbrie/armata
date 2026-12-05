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
  // red at the game's default level unless picked (#413)
  await expect(page.locator("#training-difficulty")).toHaveValue("medium");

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

test("the cores a browser trains on: picked on the form, remembered, not asked for the server", async ({ page }) => {
  await signIn(page, "/lab");
  const cores = page.locator("#training-cores");
  await expect(cores).toBeVisible();
  const options = await cores.locator("option").count();
  await cores.selectOption("1");
  await page.reload();
  await expect(cores).toHaveValue("1");
  if (options > 1) {
    await cores.selectOption(String(options));
    await expect(page.getByText(/all of them, this page may stutter/).first()).toBeVisible();
  }
  await page.getByLabel("Where it plays").selectOption("server");
  await expect(cores).toHaveCount(0);
  await page.getByText("More settings").click();
  await expect(page.getByLabel("Games at once")).toBeVisible();
});

test("a stopped training goes on for as many more generations as asked", async ({ page }) => {
  await signIn(page, "/lab");
  const csrf = (await page.context().cookies()).find((cookie) => cookie.name === "armata_csrf")!.value;
  const headers = { "x-csrf-token": csrf, "x-real-ip": runIp };
  const name = `e2e more ${Date.now()}`;
  // a browser training no tab plays: stopped at once, nothing queued for the trainer
  const created = await page.request.post("api/trainings", { headers, data: { name, config: {}, runner: "browser" } });
  expect(created.ok()).toBe(true);
  const { training } = (await created.json()) as { training: { id: string } };
  try {
    expect((await page.request.post(`api/trainings/${training.id}/actions`, { headers, data: { action: "stop" } })).ok()).toBe(true);
    await page.reload();
    await page.getByRole("button", { name }).click();
    const more = page.getByLabel("More generations", { exact: true });
    await expect(more).toHaveValue("10");
    const form = page.locator("form", { has: more });
    for (const [typed, error] of [["0", "At least 1"], ["1001", "At most 1000"], ["2.5", "A whole number"]]) {
      await more.fill(typed);
      await form.getByRole("button", { name: "Train in this browser" }).click();
      await expect(form.getByText(error)).toBeVisible();
    }
  } finally {
    await page.request.delete(`api/trainings/${training.id}`, { headers });
  }
});

test("watching a game has a page of its own, so the lab's page doesn't move while it plays", async ({ page }) => {
  await signIn(page, "/lab");
  await page.getByRole("link", { name: "Watch a game" }).click();
  await expect(page).toHaveURL(/\/lab\/watch$/);
  await expect(page.getByRole("heading", { name: "Watch a game", level: 1 })).toBeVisible();
  await expect(page.getByLabel("Map (seed)")).toBeVisible();
  await page.getByRole("link", { name: "← Lab" }).click();
  await expect(page).toHaveURL(/\/lab$/);
});

test("the watch page is protected", async ({ page }) => {
  await page.goto("lab/watch");
  await expect(page).toHaveURL(/\/login\?next=%2Flab%2Fwatch$/);
});
