import { createItem, expect, searchBox, test, unique } from "./helpers";

test("the menu drawer opens and navigates", async ({ page }) => {
  await page.goto("/items");
  await page.getByRole("button", { name: "Open navigation menu" }).tap();
  const drawer = page.getByRole("dialog", { name: "Navigation" });
  await drawer.getByRole("link", { name: "Settings" }).tap();
  await expect(page).toHaveURL(/\/settings/);
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
});

test("the list fits a 360px screen and an item opens full width", async ({ page, request }) => {
  const name = unique("Phone item");
  await createItem(request, name, { description: "A fairly long description that has to wrap on a small screen" });
  await page.goto("/items");
  await searchBox(page).fill(name);
  const card = page.locator("main").getByText(name).first();
  await expect(card).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const box = (await searchBox(page).boundingBox())!;
  expect(box.width).toBeGreaterThan(280);
  await card.tap();
  await expect(page.getByPlaceholder(/Part name|Item name/)).toHaveValue(name);
});

test("the Add page keeps its buttons on screen", async ({ page }) => {
  await page.goto("/add");
  const button = page.getByRole("button", { name: "Continue manually" });
  await expect(button).toBeInViewport();
  const box = (await button.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(780);
});
