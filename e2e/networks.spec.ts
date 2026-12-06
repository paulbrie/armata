import { expect, test, type Page } from "@playwright/test";
import { e2eUser } from "./user";

// The public /networks page (#416): anyone sees the exposed tiny nets and gets the player module; signed in, your
// own networks to pick from. Paths are relative (the base path).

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

test("anyone opens /networks: the exposed list, the module and how to run it, an invitation to sign in", async ({ page }) => {
  await page.goto("networks");
  await expect(page.getByRole("heading", { name: "Tiny nets for Armata" })).toBeVisible();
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
