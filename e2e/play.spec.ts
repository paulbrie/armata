import { expect, test, type Page } from "@playwright/test";
import { e2eUser } from "./user";

// /play and /agents on both devices: the game's frame, the decisions drawer (a side panel on desktop, a sheet
// on mobile), and the agents page's connect form. Paths are relative so the base path is kept.

// The login rate limit is per client IP (X-Real-IP, which nginx sets in production): this run gets its own address,
// so it doesn't spend the budget other specs share. Only on our origin: the game's frame must not get the header.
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

test("play is protected", async ({ page }) => {
  await page.goto("play");
  await expect(page).toHaveURL(/\/login\?next=%2Fplay$/);
});

test("play shows Armata in a frame beside the decisions", async ({ page, isMobile }) => {
  await signIn(page, "/play");
  const frame = page.getByTestId("game-frame");
  await expect(frame).toHaveAttribute("src", /^https:\/\/www\.armata\.game\/$/);
  await expect(frame).toHaveAttribute("title", "Armata");

  await page.getByRole("button", { name: "Developer (Your AIs)" }).click();
  await expect(frame).toHaveAttribute("src", /\/developer$/);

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
