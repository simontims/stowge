import { defineConfig, devices } from "@playwright/test";

/** Browser tests against the real API and the built UI.
 *
 *  By default e2e/serve.mjs starts both on a throwaway database. To test an already running
 *  instance (a container, say), set E2E_BASE_URL, plus E2E_EMAIL and E2E_PASSWORD if it already
 *  has an account. The tests create and delete data: never point them at an inventory you care about. */
const PORT = Number(process.env.E2E_PORT || 18130);
const external = process.env.E2E_BASE_URL;

export const AUTH_FILE = "test-results/.auth/user.json";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  timeout: 30_000,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    actionTimeout: 10_000,
    baseURL: external || `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "desktop",
      testIgnore: /phone\.spec\.ts/,
      dependencies: ["setup"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, storageState: AUTH_FILE },
    },
    {
      name: "phone",
      testMatch: /phone\.spec\.ts/,
      dependencies: ["setup"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, storageState: AUTH_FILE },
    },
  ],
  webServer: external
    ? undefined
    : {
        command: "node e2e/serve.mjs",
        url: `http://127.0.0.1:${PORT}/healthz`,
        env: { E2E_PORT: String(PORT) },
        reuseExistingServer: false,
        timeout: 60_000,
        gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
      },
});
