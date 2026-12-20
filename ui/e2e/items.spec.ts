import { createItem, createTag, expect, findItems, getItem, itemRow, makePhoto, searchBox, test, unique } from "./helpers";

test("add an item by hand with a photo and a tag", async ({ page, request }) => {
  const tag = await createTag(request, unique("Tools"));
  const name = unique("Torque wrench");
  await page.goto(`/add?tag=${encodeURIComponent(tag.name)}`);
  await expect(page.getByText(tag.name)).toBeVisible();

  await page.locator("input[type=file][multiple]").setInputFiles(await makePhoto(page));
  await page.getByRole("button", { name: "Continue manually" }).click();
  await page.getByPlaceholder("Item name").fill(name);
  await page.getByPlaceholder("Optional notes").fill("Half inch drive");
  await page.locator("input[type=number]").fill("3");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Item saved")).toBeVisible();

  const [found] = await findItems(request, name);
  const item = await getItem(request, found.id);
  expect(item).toMatchObject({ name, description: "Half inch drive", quantity: 3 });
  expect(item.tags.map((t) => t.name)).toEqual([tag.name]);
  expect(item.images).toHaveLength(1);

  // The picture is really served and decoded, not a broken image.
  await page.goto("/items");
  await searchBox(page).fill(name);
  const thumb = itemRow(page, name).locator("img").first();
  await expect(thumb).toBeVisible();
  await expect.poll(() => thumb.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
});

test("search narrows the list, and says so when nothing matches", async ({ page, request }) => {
  const [wanted, other] = [unique("Soldering iron"), unique("Garden hose")];
  await createItem(request, wanted);
  await createItem(request, other);
  await page.goto("/items");
  await searchBox(page).fill(wanted);
  await expect(itemRow(page, wanted)).toBeVisible();
  await expect(itemRow(page, other)).toHaveCount(0);
  await searchBox(page).fill(unique("nothing"));
  await expect(itemRow(page, wanted)).toHaveCount(0);
  await expect(page.getByText(/No items match/i)).toBeVisible();
});

test("a tag link shows only the items with that tag", async ({ page, request }) => {
  const tag = await createTag(request, unique("Camping"));
  const [tagged, plain] = [unique("Tent"), unique("Desk lamp")];
  await createItem(request, tagged, { tag_ids: [tag.id] });
  await createItem(request, plain);
  await page.goto(`/items?tag=${encodeURIComponent(tag.name)}`);
  await expect(page.getByRole("heading", { name: tag.name })).toBeVisible();
  await expect(itemRow(page, tagged)).toBeVisible();
  await expect(itemRow(page, plain)).toHaveCount(0);
});

test("edit in the side panel: Ctrl+S saves in place, Escape steps out", async ({ page, request }) => {
  const name = unique("Drill");
  const { id } = await createItem(request, name);
  await page.goto("/items");
  await searchBox(page).fill(name);
  await itemRow(page, name).click();
  const panel = page.locator("[data-item-panel]");
  const notes = panel.getByPlaceholder("Optional notes");
  await notes.fill("Keyless chuck");
  await notes.press("Control+s");
  await expect(panel.getByRole("button", { name: "Save" })).toBeDisabled();
  await expect(notes).toBeFocused();
  expect((await getItem(request, id)).description).toBe("Keyless chuck");

  await page.keyboard.press("Escape"); // from the field to the row
  await expect(panel).toBeVisible();
  await expect(itemRow(page, name)).toBeFocused();
  await page.keyboard.press("Escape"); // and then out of the panel
  await expect(panel).toBeHidden();
});

test("closing the panel with unsaved changes asks first", async ({ page, request }) => {
  const name = unique("Level");
  const { id } = await createItem(request, name);
  await page.goto("/items");
  await searchBox(page).fill(name);
  await itemRow(page, name).click();
  const panel = page.locator("[data-item-panel]");
  await panel.getByPlaceholder("Optional notes").fill("not to be kept");
  await panel.getByTitle("Close").click();
  const prompt = page.getByRole("dialog").filter({ hasText: "Unsaved changes" });
  await prompt.getByRole("button", { name: "Discard" }).click();
  await expect(panel).toBeHidden();
  expect((await getItem(request, id)).description || "").toBe("");
});

test("the full edit page saves every field", async ({ page, request }) => {
  const tag = await createTag(request, unique("Electrical"));
  const { id } = await createItem(request, unique("Multimeter"));
  const renamed = unique("Clamp meter");
  await page.goto(`/items/${id}/edit`);
  await page.getByPlaceholder("Item name").fill(renamed);
  await page.getByLabel("Status").selectOption("confirmed");
  await page.getByLabel("Quantity").fill("7");
  await page.getByRole("combobox", { name: "Tags" }).fill(tag.name);
  await page.getByRole("option", { name: tag.name }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(async () => (await getItem(request, id)).name).toBe(renamed);
  const saved = await getItem(request, id);
  expect(saved).toMatchObject({ status: "confirmed", quantity: 7 });
  expect(saved.tags.map((t) => t.name)).toEqual([tag.name]);
});

test("delete, undo, delete again and restore from the recycle bin", async ({ page, request }) => {
  const name = unique("Old charger");
  const { id } = await createItem(request, name);
  const remove = async () => {
    await page.goto("/items");
    await searchBox(page).fill(name);
    await itemRow(page, name).click();
    await page.locator("[data-item-panel]").getByTitle("Delete item").click();
    const confirm = page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true });
    await confirm.or(page.getByText("Item deleted")).first().waitFor();
    if (await confirm.isVisible()) await confirm.click();
    await expect(page.getByText("Item deleted")).toBeVisible();
    await expect(itemRow(page, name)).toHaveCount(0);
  };
  await remove();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(itemRow(page, name)).toBeVisible();

  await remove();
  await page.goto("/recycle-bin");
  await page.getByPlaceholder("Search recycle bin…").fill(name);
  await itemRow(page, name).getByRole("button", { name: "Restore" }).click();
  await expect(page).toHaveURL(new RegExp(`/items/${id}/edit`));
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page).toHaveURL(/recycle-bin/);
  await page.getByPlaceholder("Search recycle bin…").fill(name);
  await expect(page.getByText("No deleted items match your search.").or(page.getByText("Recycle bin is empty."))).toBeVisible();
  expect((await getItem(request, id)).name).toBe(name);
});

test("an item added elsewhere appears without a reload", async ({ page, request }) => {
  const name = unique("Live update");
  const stream = page.waitForResponse((r) => r.url().includes("/api/events/items"));
  await page.goto("/items");
  await searchBox(page).fill(name);
  await stream;
  await expect(page.getByText(/No items match/i)).toBeVisible();
  await createItem(request, name);
  await expect(itemRow(page, name)).toBeVisible();
});
