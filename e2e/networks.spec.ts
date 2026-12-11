import { expect, test, type Page } from "@playwright/test";
import { signIn as signInAs } from "./user";

// The public /networks page (#416): anyone sees the exposed tiny nets and gets the player module; signed in, your
// own networks to pick from. Paths are relative (the base path).

const runIp = `203.0.113.${Math.floor(Math.random() * 250) + 1}`;

async function signIn(page: Page, next: string) {
  const origin = new URL(test.info().project.use.baseURL!).origin;
  await page.route(
    (url) => url.origin === origin,
    (route) => route.continue({ headers: { ...route.request().headers(), "x-real-ip": runIp } }),
  );
  await signInAs(page, next);
  await expect(page).toHaveURL(new RegExp(`${next.replace("/", "\\/")}$`));
}

test("anyone opens /networks: the exposed list, the module and how to run it, an invitation to sign in", async ({ page }) => {
  await page.goto("networks");
  await expect(page.getByRole("heading", { name: "Networks for Armata" })).toBeVisible();
  await expect(page.getByTestId("exposed-networks")).toBeVisible();
  await expect(page.getByRole("link", { name: "armata-tnn.mjs" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in", exact: true }).last()).toBeVisible();
  await expect(page.getByTestId("my-networks")).toHaveCount(0);

  const player = await page.request.get("tnn/armata-tnn.mjs");
  expect(player.status()).toBe(200);
  expect(await player.text()).toContain("createTnnPlayer");
  const list = await page.request.get("api/public/networks");
  expect(list.status()).toBe(200);
  expect(await list.json()).toEqual({ networks: expect.any(Array) });
});

test("signed in, /networks lists your own networks to choose from", async ({ page }) => {
  await signIn(page, "/networks");
  await expect(page.getByTestId("my-networks")).toBeVisible();
  await expect(page.getByTestId("my-networks")).toContainText("Tick the ones to show on this page");
});

test("every card pops out into its own window, and comes back (#866)", async ({ page, context }) => {
  await page.goto("networks");
  await expect(page.getByTestId("exposed-networks")).toBeVisible();
  for (const title of ["Battlegroups", "Networks", "Run one"])
    await expect(page.getByRole("button", { name: `Pop ${title} out into its own window` })).toBeVisible();

  // two at once (the first may take the browser's picture-in-picture, the second a popup)
  const [battlegroups] = await Promise.all([
    context.waitForEvent("page"),
    page.getByRole("button", { name: "Pop Battlegroups out into its own window" }).click(),
  ]);
  const [run] = await Promise.all([context.waitForEvent("page"), page.getByRole("button", { name: "Pop Run one out into its own window" }).click()]);
  await expect(battlegroups.getByTestId("battlegroups")).toBeVisible();
  await expect(run.getByRole("link", { name: "armata-tnn.mjs" })).toBeVisible();
  await expect(page.getByTestId("battlegroups")).toHaveCount(0);
  await expect(page.getByTestId("popped-out")).toHaveCount(2);

  // back from inside its window, or by closing it
  await battlegroups.getByRole("button", { name: "Back in the page" }).click();
  await run.close();
  await expect(page.getByTestId("popped-out")).toHaveCount(0);
  await expect(page.getByTestId("battlegroups")).toBeVisible();
  await expect(page.getByRole("link", { name: "armata-tnn.mjs" })).toBeVisible();
});
