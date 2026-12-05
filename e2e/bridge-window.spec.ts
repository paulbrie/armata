import { expect, test, type Page } from "@playwright/test";
import { e2eUser } from "./user";

// The bridge's floating window (#416): shown on every page while this tab is paired; dragged by its title, folded,
// moved with the arrow keys, and where the person left it after a reload. Paths are relative (the base path).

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

test("the bridge's floating window: on every page while paired, moved, folded, kept where it was put", async ({ page }) => {
  await signIn(page, "/lab");
  const floating = page.getByTestId("bridge-window");
  await expect(floating).toHaveCount(0);

  const card = page.locator("div[data-slot=card]").filter({ has: page.getByText("Bridge", { exact: true }) });
  await card.getByRole("button", { name: "Connect", exact: true }).click();
  const code = (await card.getByTestId("bridge-code").textContent())!.trim();
  await expect(floating).toContainText("Waiting for an agent");

  const claim = await page.request.post("api/lab/agent/claim", { headers: { "x-real-ip": runIp }, data: { code, agent: "Window probe" } });
  expect(claim.status()).toBe(201);
  const auth = { "x-real-ip": runIp, authorization: `Bearer ${(await claim.json()).agentToken}` };
  await expect(floating).toContainText("Window probe");
  await page.request.post("api/lab/agent/command", { headers: auth, data: { type: "say", text: "Hello in the window" } });
  await expect(floating.getByRole("list", { name: "The bridge's latest steps" })).toContainText("Hello in the window");

  // fold and unfold
  await floating.getByRole("button", { name: "Fold the bridge window" }).click();
  await expect(floating.getByRole("list", { name: "The bridge's latest steps" })).toBeHidden();
  await floating.getByRole("button", { name: "Unfold the bridge window" }).click();
  await expect(floating.getByRole("list", { name: "The bridge's latest steps" })).toBeVisible();

  // dragged by its title to the top-left
  const before = (await floating.boundingBox())!;
  const title = floating.getByText("Bridge", { exact: true });
  const grab = (await title.boundingBox())!;
  await page.mouse.move(grab.x + 5, grab.y + 5);
  await page.mouse.down();
  await page.mouse.move(grab.x - (before.x - 20) + 5, grab.y - (before.y - 30) + 5, { steps: 8 });
  await page.mouse.up();
  const moved = (await floating.boundingBox())!;
  expect(Math.abs(moved.x - 20)).toBeLessThan(4);
  expect(Math.abs(moved.y - 30)).toBeLessThan(4);

  // the arrow keys move it too
  await floating.getByRole("button", { name: /Move the bridge window/ }).press("ArrowRight");
  expect(Math.round((await floating.boundingBox())!.x)).toBe(Math.round(moved.x) + 16);

  // another page, after a reload: still paired, still where it was, folded as left
  await floating.getByRole("button", { name: "Fold the bridge window" }).click();
  await page.goto("dashboard");
  await page.reload();
  await expect(floating).toContainText("Window probe");
  const after = (await floating.boundingBox())!;
  expect(Math.abs(after.x - (moved.x + 16))).toBeLessThan(4);
  expect(Math.abs(after.y - moved.y)).toBeLessThan(4);
  await expect(floating.getByRole("button", { name: "Unfold the bridge window" })).toBeVisible();

  // Home puts it back in its corner; disconnecting (on /lab) takes it away
  await floating.getByRole("button", { name: /Move the bridge window/ }).press("Home");
  const corner = (await floating.boundingBox())!;
  expect(corner.x).toBeGreaterThan(after.x);
  await page.goto("lab");
  await card.getByRole("button", { name: "Disconnect" }).click();
  await expect(floating).toHaveCount(0);
});
