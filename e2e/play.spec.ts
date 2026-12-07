import { expect, test, type Page } from "@playwright/test";
import { signIn as signInAs } from "./user";

// /play and /agents on both devices: the way to the game on armata.game (no iframe since #451), the decisions
// drawer (a side panel on desktop, a sheet on mobile), and the agents page's connect form. Paths are relative so the base path is kept.

// Rate limits are per client IP (X-Real-IP, which nginx sets in production): this run gets its own address,
// so it doesn't spend the budget other specs share. Only on our origin.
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

test("play is protected", async ({ page }) => {
  await page.goto("play");
  await expect(page).toHaveURL(/\/login\?next=%2Fplay$/);
});

test("play sends you to start a game on armata.game, beside the decisions (#451: no iframe)", async ({ page, isMobile }) => {
  await signIn(page, "/play");
  await expect(page.getByRole("heading", { name: "Start a game on Armata", level: 1 })).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  const game = page.getByRole("link", { name: "Open Armata" });
  await expect(game).toHaveAttribute("href", /^https:\/\/www\.armata\.game\/$/);
  await expect(game).toHaveAttribute("target", "_blank");
  await expect(page.getByRole("link", { name: /Developer page/ })).toHaveAttribute("href", /^https:\/\/www\.armata\.game\/developer$/);

  if (isMobile) {
    // dispatched, not clicked: in dev, Next's indicator pill (bottom-left, fixed) sits over the sheet's opener
    await page.getByRole("button", { name: /^Decisions \(\d+\)/ }).dispatchEvent("click");
    const sheet = page.getByRole("dialog", { name: "Decisions" });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId("decision-list").or(sheet.getByRole("link", { name: "Connect an AI" }))).toBeVisible();
    await sheet.getByRole("button", { name: "Close decisions" }).click();
    await expect(sheet).toBeHidden();
  } else {
    const panel = page.getByRole("complementary", { name: "Decisions" });
    await expect(panel.getByTestId("decision-list").or(panel.getByRole("link", { name: "Connect an AI" }))).toBeVisible();
    await panel.getByRole("button", { name: "Hide decisions" }).click();
    await expect(page.getByRole("button", { name: "Show decisions" })).toBeVisible();
  }
});

test("agents hydrates cleanly and validates a credential before connecting", async ({ page }) => {
  const hydration: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /hydrat|didn't match/i.test(message.text())) hydration.push(message.text());
  });
  await signIn(page, "/agents");
  await page.reload(); // a server-rendered load, hydrated by the client (#404)
  await expect(page.getByRole("heading", { name: "Agents", level: 1 })).toBeVisible();
  await page.getByLabel("Credential").fill("not-a-credential");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText("A credential is 32 hexadecimal digits")).toBeVisible();
  expect(hydration).toEqual([]);
});
