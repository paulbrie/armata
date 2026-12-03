import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// Test config, like next.config.ts: reads process.env directly (.env loaded here; an exported variable wins).
if (existsSync(".env")) process.loadEnvFile(".env");

const port = Number(process.env.E2E_PORT ?? 3022);
const basePath = (process.env.NEXT_BASE_PATH ?? "").replace(/\/+$/, "");
// trailing slash: specs use relative paths (page.goto("login")) so the base path is kept
const baseURL = `http://localhost:${port}${basePath}/`;

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  // the dev server compiles each route on its first hit, which can take a few seconds
  expect: { timeout: 15_000 },
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: `npm run dev -- -p ${port}`,
    url: `${baseURL}api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
