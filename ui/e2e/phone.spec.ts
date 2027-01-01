import type { Locator, Page } from "@playwright/test";
import { createItem, createTag, expect, findItems, getItem, makePhoto, searchBox, test, unique } from "./helpers";

/** Real touch input: a slow drag from the middle of the target, so distance and not speed decides. */
async function drag(page: Page, target: Locator, dx: number, dy = 0) {
  const box = (await target.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const touch = await page.context().newCDPSession(page);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let step = 1; step <= 10; step++) {
    await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * step) / 10, y: Math.max(1, y + (dy * step) / 10) }] });
    await page.waitForTimeout(20);
  }
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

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

test("items are added one after another without photos, and Back leaves in single steps", async ({ page, request }) => {
  await page.goto("/items");
  await page.getByRole("button", { name: "Open navigation menu" }).tap();
  await page.getByRole("dialog", { name: "Navigation" }).getByRole("link", { name: "Add item" }).tap();
  for (const label of ["Take photo", "From gallery", "No photo"]) {
    await expect(page.getByRole("button", { name: label })).toBeInViewport({ ratio: 1 });
  }
  await page.getByRole("button", { name: "No photo" }).tap();
  const name = page.getByLabel("Name", { exact: true });
  const first = unique("First in a run");
  await expect(name).toBeFocused();
  await name.fill(first);
  for (const label of ["Discard", "Save", "Save + add another"]) {
    await expect(page.getByRole("button", { name: label, exact: true })).toBeInViewport({ ratio: 1 });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const addAnother = page.getByRole("button", { name: "Save + add another" });
  const save = page.getByRole("button", { name: "Save", exact: true });
  const top = async (button: typeof save) => (await button.boundingBox())!.y;
  expect(await top(addAnother)).toBe(await top(save)); // side by side
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  expect(await top(addAnother)).toBeGreaterThan(await top(save)); // large text: one above the other
  expect(await addAnother.evaluate((button) => button.scrollWidth <= button.clientWidth)).toBe(true);
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  await addAnother.tap();
  await expect(name).toHaveValue("");
  await expect(name).toBeFocused();
  const added = page.getByRole("button", { name: `Added ${first}` });
  await expect(added).toBeVisible();
  await drag(page, added, -140);
  await expect(added).toHaveCount(0);
  expect(await findItems(request, first)).toHaveLength(1);

  await name.fill("Left behind");
  await page.goBack();
  await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
  await page.goBack();
  await expect(searchBox(page)).toBeVisible();
  await page.locator("[data-sonner-toast]", { hasText: "Unfinished item kept" }).getByRole("button", { name: "Open" }).tap();
  await expect(name).toHaveValue("Left behind");
  await page.getByRole("button", { name: "Discard" }).tap();
  await expect(page.getByRole("button", { name: "Take photo" })).toBeVisible();
});

test("a link to Add with a tag starts with that tag", async ({ page, request }) => {
  const tag = await createTag(request, unique("Linked"));
  await page.goto(`/add?tag=${encodeURIComponent(tag.name)}`);
  await expect(page.getByRole("button", { name: `Remove tag ${tag.name}` })).toBeVisible();
});

test("photos, a new tag and the next photo in a run", async ({ page, request }) => {
  await page.goto("/add");
  const photo = await makePhoto(page);
  const second = await makePhoto(page, "#a27");
  let chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "From gallery" }).tap();
  await (await chooser).setFiles([photo, second]);
  await page.getByRole("button", { name: "Open photo 1" }).tap();
  const viewer = page.getByRole("dialog", { name: "Photo" });
  await expect(viewer.getByRole("status")).toHaveText("1 / 2");
  await drag(page, viewer.getByRole("img"), -140);
  await expect(viewer.getByRole("status")).toHaveText("2 / 2");
  await page.waitForTimeout(400); // Chrome ignores a tap that comes within milliseconds of a swipe
  await viewer.getByRole("button", { name: "Rotate" }).tap();
  await expect.poll(() => viewer.getByRole("img").evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([480, 640]);
  await page.goBack();
  await expect(viewer).toHaveCount(0);

  const tag = unique("Run tag");
  await page.getByRole("button", { name: "Add tags" }).tap();
  const sheet = page.getByRole("dialog", { name: "Tags" });
  await sheet.getByLabel("Find or create a tag").fill(tag);
  await sheet.getByRole("button", { name: `Create “${tag}”` }).tap();
  await sheet.getByRole("button", { name: "Done" }).tap();
  const name = unique("With photos");
  await page.getByLabel("Name", { exact: true }).fill(name);
  chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Save + add another" }).tap();
  const next = await chooser; // the gallery again
  await expect(page.getByRole("button", { name: `Added ${name}` })).toBeVisible();
  await next.setFiles([photo]);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("");
  await expect(page.getByRole("button", { name: `Added ${name}` })).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Remove tag ${tag}` })).toBeVisible();

  const [{ id }] = await findItems(request, name);
  const item = await getItem(request, id);
  expect(item.images).toHaveLength(2);
  expect(item.tags.map((row) => row.name)).toEqual([tag]);
});

for (const [direction, dx, dy] of [["left", -160, 0], ["right", 160, 0], ["up", 0, -60]] as const) {
  test(`the saved message can be swiped away: ${direction}`, async ({ page }) => {
    await page.goto("/add");
    await page.getByRole("button", { name: "No photo" }).tap();
    await page.getByLabel("Name", { exact: true }).fill(unique("Swipe"));
    await page.getByRole("button", { name: "Save", exact: true }).tap();
    const toast = page.locator("[data-sonner-toast]", { hasText: "Item saved" });
    await expect(toast).toHaveAttribute("data-mounted", "true");
    await page.waitForTimeout(500); // the slide-in

    await drag(page, toast, dx, dy);
    // It would leave by itself after 4 s; a swipe is quicker.
    await expect(toast).toHaveCount(0, { timeout: 1_000 });
  });
}

test("photos can be swiped in the item panel and full screen", async ({ page, request }) => {
  await page.goto("/items");
  const stored_images: unknown[] = [];
  for (const color of ["#2a7", "#a27", "#27a"]) {
    const stored = await request.post("/api/images/store", { multipart: { images: await makePhoto(page, color) } });
    stored_images.push(...((await stored.json()) as { stored_images: unknown[] }).stored_images);
  }
  const name = unique("Swipe photos");
  const { id } = await createItem(request, name, { stored_images });
  await searchBox(page).fill(name);
  await page.locator("main").getByText(name).first().tap();

  const panel = page.getByRole("group", { name: `Images of ${name}` });
  await expect(panel).toContainText("1 / 3");
  await drag(page, panel, -140);
  await expect(panel).toContainText("2 / 3");
  await drag(page, panel, 140);
  await expect(panel).toContainText("1 / 3");
  await drag(page, panel, 0, -100); // scrolling the page is not a swipe
  await expect(panel).toContainText("1 / 3");

  await page.goto(`/items/${id}/edit`);
  await page.getByTitle("View full size").first().tap();
  const photo = page.getByAltText(`${name} full view`);
  await expect(page.getByText("1 / 3")).toBeVisible();
  await drag(page, photo, -140);
  await expect(page.getByText("2 / 3")).toBeVisible();
  await drag(page, photo, 140);
  await expect(page.getByText("1 / 3")).toBeVisible();
});
