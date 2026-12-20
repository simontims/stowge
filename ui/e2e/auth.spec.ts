import { expect, test } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] }, allowedErrors: [/status of 401/] });

test("a wrong password is refused and the app stays locked", async ({ page }) => {
  await page.goto("/settings");
  await page.getByLabel("Email").fill("nobody@example.com");
  await page.locator("input[type=password]").fill("wrong-password");
  await page.locator("form button[type=submit]").click();
  await expect(page.locator("form")).toContainText(/invalid|incorrect|unauthor/i);
  await expect(page.getByRole("button", { name: "User menu" })).toHaveCount(0);
});

test("signing in and logging out", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL || "admin@example.com");
  await page.locator("input[type=password]").fill(process.env.E2E_PASSWORD || "Browser-tests-1");
  await page.locator("form button[type=submit]").click();
  await page.getByRole("button", { name: "User menu" }).click();
  await page.getByRole("button", { name: "Logout" }).click();
  await expect(page.getByLabel("Email")).toBeVisible();
  expect((await page.request.get("/api/me")).status()).toBe(401);
});
