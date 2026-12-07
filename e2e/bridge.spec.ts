import { expect, test, type Page } from "@playwright/test";
import { e2eUser } from "./user";

// /lab's bridge (#415): the tab shows a code, an "agent" (this test, over HTTP) claims it and works in the tab;
// every command shows in the tab's log, and Disconnect ends the agent's token. It runs no training or test (those
// need Armata's engine from www.armata.game). Paths are relative so the base path is kept.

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

test("an agent pairs with the lab tab, works in it, and is cut off by Disconnect", async ({ page }) => {
  await signIn(page, "/lab");
  const card = page.locator("div[data-slot=card]").filter({ has: page.getByText("Bridge", { exact: true }) });
  await card.getByRole("button", { name: "Connect" }).click();
  const code = (await card.getByTestId("bridge-code").textContent())!.trim();
  expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  const headers = { "x-real-ip": runIp };
  const claim = await page.request.post("api/lab/agent/claim", { headers, data: { code, agent: "E2E agent" } });
  expect(claim.status()).toBe(201);
  const { agentToken } = await claim.json();
  const auth = { ...headers, authorization: `Bearer ${agentToken}` };
  await expect(card.getByText("Paired with")).toContainText("E2E agent");

  const command = async (data: object) => {
    const response = await page.request.post("api/lab/agent/command", { headers: auth, data });
    expect(response.status(), await response.text()).toBe(200);
    return (await response.json()).data;
  };
  await expect.poll(async () => (await (await page.request.get("api/lab/agent/status", { headers: auth })).json()).connected).toBe(true);
  expect(await command({ type: "state" })).toMatchObject({ training: null, cores: expect.any(Number) });
  await command({ type: "say", text: "Hello from the e2e agent" });
  await command({ type: "trainings" });
  // the steps show in the floating bridge window only (the card keeps its size)
  const log = page.getByRole("list", { name: "The bridge's latest steps" });
  await expect(log).toContainText("Hello from the e2e agent");
  await expect(log).toContainText("Looked at the trainings");

  // Enter sends (on a phone the floating bridge window may sit over the card's Send button)
  await card.getByLabel("Tell the agent").fill("Hello back");
  await card.getByLabel("Tell the agent").press("Enter");
  await expect(log).toContainText("Hello back");
  const events = await (await page.request.get("api/lab/agent/events?after=0", { headers: auth })).json();
  expect(events.events.map((event: { text: string }) => event.text)).toContain("Hello back");

  await card.getByRole("button", { name: "Disconnect" }).click();
  await expect(card.getByRole("button", { name: "Connect", exact: true })).toBeVisible();
  expect((await page.request.get("api/lab/agent/status", { headers: auth })).status()).toBe(401);
});
