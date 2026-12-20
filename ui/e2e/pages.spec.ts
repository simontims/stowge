import { expect, test } from "./helpers";

/** Every screen opens without an error, in both themes and at no extra width. */
const PAGES: Array<[path: string, text: string | RegExp]> = [
  ["/items", "All items"],
  ["/add", "Add item"],
  ["/recycle-bin", "Recycle bin"],
  ["/release-notes", "Release notes"],
  ["/settings", "Settings"],
  ["/settings?tab=tags", "Items can have one or more tags."],
  ["/settings?tab=hints", /AI hints/],
  ["/system", "System"],
  ["/system?tab=locations", "System"],
  ["/system?tab=ai", "System"],
  ["/system?tab=images", "System"],
  ["/system?tab=users", "System"],
  ["/system?tab=api_keys", "System"],
  ["/system?tab=tools", "Download CSV"],
];

for (const theme of ["light", "dark"] as const) {
  test(`every page opens cleanly (${theme})`, async ({ page }) => {
    test.slow();
    await page.goto("/items");
    await page.getByRole("button", { name: "User menu" }).click();
    await page.getByText(theme === "light" ? "Light" : "Dark", { exact: true }).click();
    for (const [path, text] of PAGES) {
      await test.step(path, async () => {
        await page.goto(path);
        const main = page.locator("main");
        await expect(main.getByText(text).first()).toBeVisible();
        await expect(main.getByText(/^Loading/)).toHaveCount(0);
        await expect(main.getByText(/went wrong|unable to load|failed to/i)).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      });
    }
  });
}

test("old links still land in the right place", async ({ page }) => {
  for (const [from, to] of [["/tags", /\/settings\?tab=tags/], ["/collections", /\/settings\?tab=tags/], ["/whats-new", /\/release-notes/], ["/items?collection=Camping", /\/items\?tag=Camping/]] as const) {
    await page.goto(from);
    await expect(page).toHaveURL(to);
  }
});

test("the welcome tour runs from start to finish", async ({ page }) => {
  await page.goto("/items");
  await page.getByRole("button", { name: "User menu" }).click();
  await page.getByRole("button", { name: "Welcome tour" }).click();
  const next = page.getByRole("button", { name: /^Next/ });
  const done = page.getByRole("button", { name: /^(Done|Finish|Last)/ });
  await expect(next).toBeVisible();
  for (let step = 0; step < 20 && !(await done.isVisible()); step += 1) {
    await next.click();
    await expect(next.or(done)).toBeVisible();
  }
  await done.click();
  await expect(done).toHaveCount(0);
});
