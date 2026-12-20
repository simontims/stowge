import { test as setup, expect } from "@playwright/test";
import { AUTH_FILE } from "../playwright.config";

const email = process.env.E2E_EMAIL || "admin@example.com";
const password = process.env.E2E_PASSWORD || "Browser-tests-1";

setup("first run or sign in, then dismiss the welcome", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Email")).toBeVisible();

  if (await page.getByRole("heading", { name: "Welcome to Stowge" }).isVisible()) {
    await page.getByLabel("Firstname").fill("Test");
    await page.getByLabel("Lastname").fill("Admin");
    await page.getByLabel("Email").fill(email);
    const passwords = page.locator("input[type=password]");
    await passwords.nth(0).fill(password);
    await passwords.nth(1).fill(password);
  } else {
    await page.getByLabel("Email").fill(email);
    await page.locator("input[type=password]").fill(password);
  }
  await page.locator("form button[type=submit]").click();
  await expect(page.getByRole("button", { name: "User menu" })).toBeVisible();

  // Shown once per user, so an instance used before may go straight to the list.
  const { whats_new } = (await (await page.request.get("/api/me")).json()) as { whats_new?: { welcome_pending?: boolean } };
  if (whats_new?.welcome_pending) {
    const welcome = page.getByRole("dialog", { name: "Welcome to Stowge" });
    await expect(welcome).toBeVisible();
    await welcome.getByRole("button", { name: "Close" }).click();
    await expect(welcome).toBeHidden();
    await expect.poll(async () => (await (await page.request.get("/api/me")).json()).whats_new.welcome_pending).toBe(false);
  }
  await page.request.post("/api/me/whats-new/seen", { data: {} });
  await page.context().storageState({ path: AUTH_FILE });
});
