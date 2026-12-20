import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createItem, expect, findItems, makePhoto, test, unique } from "./helpers";

/** Identify, end to end: the API's own AI libraries call a stand-in for the OpenAI API, so a
 *  library update that changes the request or the way answers are read fails here.
 *  No real provider or key is involved. E2E_AI_HOST is how the API reaches this machine, for
 *  when it runs in a container. */
const HOST = process.env.E2E_AI_HOST || "127.0.0.1";
const name = unique("Label printer");
const calls: Array<{ url: string; auth: string; body: { model: string; messages: Array<{ role: string; content: unknown }> } }> = [];
let server: Server;
let fail = false;

function read(request: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let text = "";
    request.on("data", (chunk) => (text += chunk));
    request.on("end", () => resolve(text));
  });
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  server = createServer(async (req, res) => {
    const body = JSON.parse((await read(req)) || "{}");
    calls.push({ url: req.url || "", auth: String(req.headers.authorization), body });
    res.setHeader("Content-Type", "application/json");
    if (fail) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: { message: "stand-in refusal", type: "invalid_request_error" } }));
      return;
    }
    const content = JSON.stringify({ candidates: [
      { unknown: false, name, description: "Thermal label printer.", confidence: 0.9 },
      { unknown: false, name: "Receipt printer", description: "Another guess.", confidence: 0.3 },
    ] });
    res.end(JSON.stringify({
      id: "chatcmpl-1", object: "chat.completion", created: 1, model: body.model,
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }));
  });
  await new Promise<void>((resolve) => server.listen(0, HOST === "127.0.0.1" ? HOST : "0.0.0.0", resolve));
  const created = await request.post("/api/admin/settings/ai", { data: {
    name: "Stand-in", provider: "openai", model: "gpt-4o-mini", api_key: "not-a-real-key", is_default: true,
    api_base: `http://${HOST}:${(server.address() as AddressInfo).port}/v1`,
  } });
  expect(created.ok()).toBe(true);
  expect(((await created.json()) as { validated_at?: string }).validated_at, "the key check reached the stand-in").toBeTruthy();
});

test.afterAll(async ({ request }) => {
  const { configs } = (await (await request.get("/api/admin/settings/ai")).json()) as { configs: { id: string; name: string }[] };
  for (const config of configs.filter((c) => c.name === "Stand-in")) await request.delete(`/api/admin/settings/ai/${config.id}`);
  server.close();
});

test("a photo is identified and saved with the suggested name", async ({ page, request }) => {
  calls.length = 0;
  await page.goto("/add");
  await page.locator("input[type=file][multiple]").setInputFiles(await makePhoto(page));
  await page.getByRole("button", { name: "Identify" }).click();
  await expect(page.getByPlaceholder("Item name")).toHaveValue(name);
  await expect(page.getByPlaceholder("Optional notes")).toHaveValue("Thermal label printer.");

  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe("/v1/chat/completions");
  expect(calls[0].auth).toBe("Bearer not-a-real-key");
  expect(calls[0].body.model).toBe("gpt-4o-mini");
  const user = calls[0].body.messages.find((m) => m.role === "user")!.content as Array<{ type: string; image_url?: { url: string } }>;
  expect(user.find((part) => part.type === "image_url")?.image_url?.url).toMatch(/^data:image\/jpeg;base64,\S{100}/);

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Item saved")).toBeVisible();
  expect(await findItems(request, name)).toHaveLength(1);
});

test.describe("when the provider refuses", () => {
  test.use({ allowedErrors: [/status of 502/] });
  test("the error is shown and the photo is kept", async ({ page }) => {
    fail = true;
    await page.goto("/add");
    await page.locator("input[type=file][multiple]").setInputFiles(await makePhoto(page));
    await page.getByRole("button", { name: "Identify" }).click();
    await expect(page.getByText("Error from AI Model.")).toBeVisible();
    await page.getByRole("button", { name: "More info" }).click();
    await expect(page.getByText(/stand-in refusal/)).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();
    await expect(page.getByText("1/5")).toBeVisible();
    await expect(page.getByRole("button", { name: "Identify" })).toBeEnabled();
  });

  test("a rescan shows the error on the edit page and keeps unsaved changes", async ({ page, request }) => {
    fail = true;
    const photo = await makePhoto(page);
    const stored = await request.post("/api/images/store", { multipart: { images: photo } });
    const { stored_images } = (await stored.json()) as { stored_images: unknown[] };
    const { id } = await createItem(request, unique("Rescan"), { stored_images });
    await page.goto(`/items/${id}/edit`);
    await page.getByPlaceholder("Optional notes").fill("not saved yet");
    await page.getByRole("button", { name: "Scan with AI", exact: true }).click();
    await expect(page.getByText(/stand-in refusal/)).toBeVisible();
    await expect(page.getByPlaceholder("Optional notes")).toHaveValue("not saved yet");
  });
});
