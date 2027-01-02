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
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0); // a page to read
  await page.goBack();
  await expect(searchBox(page)).toHaveValue(name);
  await expect(card).toBeVisible();
});

test("Back from an item returns to the same place in a long list", async ({ page, request }) => {
  const word = unique("Scrolled");
  for (let index = 10; index < 30; index++) await createItem(request, `${word} ${index}`);
  await page.goto(`/items?q=${encodeURIComponent(word)}`);
  await expect(page.getByText("20 items")).toBeVisible();
  const list = page.getByTestId("phone-list");
  await drag(page, list, 0, -250);
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(150);
  await page.waitForTimeout(500); // the end of the scroll
  const before = await list.evaluate((element) => element.scrollTop);
  await page.locator("main").getByText(`${word} 17`).tap();
  await expect(page.getByRole("heading", { name: `${word} 17` })).toBeVisible();
  await page.goBack();
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(before);
});

test("search finds words in any order and in the contents, and the menu closes with Back", async ({ page, request }) => {
  const word = unique("Crate");
  const { id } = await createItem(request, `${word} blue`);
  const changed = await request.patch(`/api/items/${id}`, { data: { contents: [{ name: "Hex keys", quantity: 3, note: null }] } });
  expect(changed.ok()).toBe(true);
  await page.goto("/items");
  await searchBox(page).fill(`hex ${word}`);
  const row = page.locator("main").getByRole("link", { name: new RegExp(word) });
  await expect(row).toContainText("Contains: Hex keys");
  await page.getByRole("button", { name: "Open navigation menu" }).tap();
  const drawer = page.getByRole("dialog", { name: "Navigation" });
  await expect(drawer.getByRole("link", { name: "All items", exact: true })).toBeInViewport();
  await page.goBack();
  await expect(drawer.getByRole("link", { name: "All items", exact: true })).not.toBeInViewport();
  await expect(row).toBeVisible();
});

test("an item is deleted from its page, and Undo brings it back", async ({ page, request }) => {
  const name = unique("Delete me");
  await createItem(request, name);
  await page.goto(`/items?q=${encodeURIComponent(name)}`);
  const row = page.locator("main").getByRole("link", { name: new RegExp(name) });
  await row.tap();
  await page.getByRole("button", { name: "Delete item" }).tap();
  await expect(page.getByTestId("phone-list")).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.locator("[data-sonner-toast]", { hasText: "Item deleted" }).getByRole("button", { name: "Undo" }).tap();
  await expect(row).toBeVisible();
});

test("an edit with photos is saved, and Back asks before it drops changes", async ({ page, request }) => {
  await page.goto("/items");
  const stored = await request.post("/api/images/store", { multipart: { images: await makePhoto(page) } });
  const { stored_images } = (await stored.json()) as { stored_images: unknown[] };
  const name = unique("Edit me");
  const { id } = await createItem(request, name, { stored_images });
  await page.goto(`/items/${id}`);
  await page.getByRole("link", { name: "Edit" }).tap();
  const field = page.getByLabel("Name", { exact: true });
  await field.fill(`${name} two`);
  for (const label of ["Cancel", "Save"]) await expect(page.getByRole("button", { name: label, exact: true })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  await page.goBack();
  await page.getByRole("dialog", { name: "Save your changes?" }).getByRole("button", { name: "Keep editing" }).tap();
  await expect(field).toHaveValue(`${name} two`);

  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Gallery", exact: true }).first().tap();
  await (await chooser).setFiles([await makePhoto(page, "#a27")]);
  await page.getByRole("button", { name: "Open photo 2" }).tap();
  const viewer = page.getByRole("dialog", { name: "Photo" });
  await viewer.getByRole("button", { name: "Rotate" }).tap();
  await viewer.getByRole("button", { name: "Make main" }).tap();
  await page.goBack();
  await expect(viewer).toHaveCount(0);

  await page.getByRole("button", { name: "Add contents" }).tap();
  const sheet = page.getByRole("dialog", { name: "Contents" });
  await sheet.getByLabel("Name").fill("Screws");
  await sheet.getByRole("button", { name: "Done" }).tap();
  await expect(sheet).toHaveCount(0);
  await page.getByRole("button", { name: "Save", exact: true }).tap();

  await expect(page.getByRole("heading", { name: `${name} two` })).toBeVisible();
  await expect(page.getByText("Contents (1)")).toBeVisible();
  const item = (await getItem(request, id)) as unknown as { name: string; images: { is_primary: boolean }[] };
  expect(item.name).toBe(`${name} two`);
  expect(item.images.map((image) => image.is_primary).sort()).toEqual([false, true]);
  for (const action of ["Rotate", "Make main"]) { // a photo change alone
    await page.getByRole("link", { name: "Edit" }).tap();
    await page.getByRole("button", { name: "Open photo 2" }).tap();
    await viewer.getByRole("button", { name: action }).tap();
    await page.goBack();
    await expect(viewer).toHaveCount(0);
    await page.goBack();
    await page.getByRole("button", { name: "Discard changes" }).tap();
    await expect(page.getByRole("heading", { name: `${name} two` })).toBeVisible();
  }
  await page.getByRole("link", { name: "Edit" }).tap();
  await field.fill("Not this");
  await page.goBack();
  await page.getByRole("button", { name: "Discard changes" }).tap();
  await expect(page.getByRole("heading", { name: `${name} two` })).toBeVisible();
  expect((await getItem(request, id)).name).toBe(`${name} two`);
  // The new photo was turned before it was sent, and it is the main one.
  const main = page.getByRole("button", { name: "Open photo 1" }).locator("img");
  await expect.poll(() => main.evaluate((img: HTMLImageElement) => img.naturalHeight > img.naturalWidth)).toBe(true);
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

test("photos can be swiped on the item page and full screen", async ({ page, request }) => {
  await page.goto("/items");
  const stored_images: unknown[] = [];
  for (const color of ["#2a7", "#a27", "#27a"]) {
    const stored = await request.post("/api/images/store", { multipart: { images: await makePhoto(page, color) } });
    stored_images.push(...((await stored.json()) as { stored_images: unknown[] }).stored_images);
  }
  const name = unique("Swipe photos");
  await createItem(request, name, { stored_images });
  await searchBox(page).fill(name);
  await page.locator("main").getByText(name).first().tap();

  const photos = page.getByRole("button", { name: /Open photo/ });
  await expect(photos).toHaveCount(3);
  const left = async (index: number) => (await photos.nth(index).boundingBox())!.x;
  const start = await left(0);
  await drag(page, photos.first(), -200);
  await expect.poll(() => left(0)).toBeLessThan(start - 50);
  await page.waitForTimeout(400); // Chrome ignores a tap that comes within milliseconds of a swipe

  await photos.nth(1).tap();
  const viewer = page.getByRole("dialog", { name: "Photo" });
  await expect(viewer.getByRole("status")).toHaveText("2 / 3");
  await drag(page, viewer.getByRole("img"), -140);
  await expect(viewer.getByRole("status")).toHaveText("3 / 3");
  await drag(page, viewer.getByRole("img"), 140);
  await expect(viewer.getByRole("status")).toHaveText("2 / 3");
  await page.goBack();
  await expect(viewer).toHaveCount(0);
  await expect(photos).toHaveCount(3);
});
