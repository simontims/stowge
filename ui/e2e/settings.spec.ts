import { createItem, createTag, expect, itemRow, test, unique } from "./helpers";

test("make a tag, pin it to the menu, and open it from there", async ({ page, request }) => {
  const name = unique("Kitchen");
  await page.goto("/settings?tab=tags");
  await page.getByRole("button", { name: "Add tag" }).click();
  const form = page.getByRole("dialog", { name: "Add tag" });
  await form.getByPlaceholder("Cables").fill(name);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toBeHidden();

  const tags = (await (await request.get("/api/tags")).json()) as { id: string; name: string }[];
  const item = unique("Whisk");
  await createItem(request, item, { tag_ids: [tags.find((t) => t.name === name)!.id] });

  await page.getByPlaceholder("Search tags…").fill(name);
  await itemRow(page, name).getByRole("button", { name: "Pin tag filter" }).click();
  const menu = page.getByRole("navigation", { name: "Main navigation" }).first();
  await menu.getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect(itemRow(page, item)).toBeVisible();

  await page.goto("/settings?tab=tags");
  await page.getByPlaceholder("Search tags…").fill(name);
  await itemRow(page, name).getByRole("button", { name: "Remove from menu" }).click();
  await expect(menu.getByRole("link", { name })).toBeHidden();
  await expect(itemRow(page, name).getByRole("button", { name: "Pin tag filter" })).toBeVisible();
});

test("deleting a tag keeps its items", async ({ page, request }) => {
  const tag = await createTag(request, unique("Temporary"));
  const { id } = await createItem(request, unique("Keeper"), { tag_ids: [tag.id] });
  await page.goto("/settings?tab=tags");
  await page.getByPlaceholder("Search tags…").fill(tag.name);
  await itemRow(page, tag.name).getByRole("button", { name: "Delete" }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "Delete tag" });
  await expect(dialog).toContainText("1 item will lose this tag.");
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(dialog).toBeHidden();
  const kept = (await (await request.get(`/api/items/${id}`)).json()) as { tags: unknown[] };
  expect(kept.tags).toEqual([]);
});

test("the icon picker draws icons", async ({ page }) => {
  await page.goto("/settings?tab=tags");
  await page.getByRole("button", { name: "Add tag" }).click();
  const form = page.getByRole("dialog", { name: "Add tag" });
  await form.getByRole("button", { name: /Choose icon/ }).click();
  await expect.poll(() => page.locator("svg.tabler-icon").count()).toBeGreaterThan(20);
});

test("the theme choice applies at once and survives a reload", async ({ page }) => {
  await page.goto("/items");
  await page.getByRole("button", { name: "User menu" }).click();
  const background = () => page.evaluate(() => getComputedStyle(document.querySelector("header")!).backgroundColor);
  await page.getByText("Light", { exact: true }).click();
  const light = await background();
  await page.getByText("Dark", { exact: true }).click();
  await expect.poll(background).not.toBe(light);
  const dark = await background();
  await page.reload();
  await expect(page.getByRole("button", { name: "User menu" })).toBeVisible();
  expect(await background()).toBe(dark);
});

test("the CSV export downloads the inventory", async ({ page, request }) => {
  const name = unique("Exported");
  await createItem(request, name);
  await page.goto("/system?tab=tools");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const stream = await (await download).createReadStream();
  let text = "";
  for await (const chunk of stream) text += chunk;
  expect(text).toContain(name);
});
