import { expect, test as base, type APIRequestContext, type Page } from "@playwright/test";

/** A page that fails its test when the app throws or logs an error. */
export const test = base.extend<{ allowedErrors: RegExp[] }>({
  allowedErrors: [[], { option: true }],
  page: async ({ page, allowedErrors }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(`uncaught: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(`console: ${message.text()}`);
    });
    await use(page);
    expect(errors.filter((e) => !allowedErrors.some((allowed) => allowed.test(e)))).toEqual([]);
  },
});
export { expect };

let counter = 0;
/** A name no other test, worker or earlier run uses. */
export function unique(prefix: string): string {
  counter += 1;
  return `${prefix} ${Date.now().toString(36)}${process.pid.toString(36)}${counter}`;
}

async function json<T>(response: Awaited<ReturnType<APIRequestContext["get"]>>): Promise<T> {
  expect(response.ok(), `${response.url()} answered ${response.status()}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}

export async function createTag(request: APIRequestContext, name: string) {
  return json<{ id: string; name: string }>(await request.post("/api/tags", { data: { name } }));
}

export async function createItem(request: APIRequestContext, name: string, extra: Record<string, unknown> = {}) {
  return json<{ id: string }>(
    await request.post("/api/items", { data: { name, description: "", status: "draft", quantity: 1, tag_ids: [], stored_images: [], ...extra } }),
  );
}

export async function getItem(request: APIRequestContext, id: string) {
  return json<{ name: string; description: string | null; status: string; quantity: number; tags: { name: string }[]; images: { id: string }[] }>(
    await request.get(`/api/items/${id}`),
  );
}

export async function findItems(request: APIRequestContext, q: string) {
  const body = await json<{ id: string; name: string }[] | { items: { id: string; name: string }[] }>(
    await request.get(`/api/items?q=${encodeURIComponent(q)}`),
  );
  return Array.isArray(body) ? body : body.items;
}

export const searchBox = (page: Page) => page.getByPlaceholder("Search items, locations, tags…");
export const itemRow = (page: Page, name: string) => page.locator("tbody tr").filter({ hasText: name });

/** A real, decodable photo, drawn in the browser. */
export async function makePhoto(page: Page, color = "#2a7"): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const base64 = await page.evaluate((fill) => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 480;
    const context = canvas.getContext("2d")!;
    context.fillStyle = fill;
    context.fillRect(0, 0, 640, 480);
    context.fillStyle = "#fff";
    context.fillRect(40, 40, 200, 120);
    return canvas.toDataURL("image/jpeg", 0.9).split(",")[1];
  }, color);
  return { name: "photo.jpg", mimeType: "image/jpeg", buffer: Buffer.from(base64, "base64") };
}
