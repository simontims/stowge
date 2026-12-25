import { createItem, expect, searchBox, test, unique } from "./helpers";

test("the menu drawer opens and navigates", async ({ page }) => {
  await page.goto("/items");
  await page.getByRole("button", { name: "Open navigation menu" }).tap();
  const drawer = page.getByRole("dialog", { name: "Navigation" });
  // With no filters yet, the hint above the menu row links to Settings too.
  await drawer.getByRole("link", { name: "Settings" }).last().tap();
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

for (const [direction, dx, dy] of [["left", -160, 0], ["right", 160, 0], ["up", 0, -60]] as const) {
  test(`the saved message can be swiped away: ${direction}`, async ({ page }) => {
    await page.goto("/add");
    await page.getByRole("button", { name: "Continue manually" }).tap();
    await page.getByPlaceholder("Item name").fill(unique("Swipe"));
    await page.getByRole("button", { name: "Save", exact: true }).tap();
    const toast = page.locator("[data-sonner-toast]", { hasText: "Item saved" });
    await expect(toast).toHaveAttribute("data-mounted", "true");
    await page.waitForTimeout(500); // the slide-in

    // Real touch input: a slow drag, so distance and not speed decides.
    const box = (await toast.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const touch = await page.context().newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let step = 1; step <= 10; step++) {
      await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * step) / 10, y: Math.max(1, y + (dy * step) / 10) }] });
      await page.waitForTimeout(20);
    }
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    // It would leave by itself after 4 s; a swipe is quicker.
    await expect(toast).toHaveCount(0, { timeout: 1_000 });
  });
}
