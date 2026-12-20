import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OFFLINE_EVENT, apiRequest } from "../src/lib/api";

const offline = vi.fn();

function answer(status: number, body: string) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));
}

beforeEach(() => window.addEventListener(OFFLINE_EVENT, offline));
afterEach(() => {
  window.removeEventListener(OFFLINE_EVENT, offline);
  offline.mockClear();
  vi.unstubAllGlobals();
});

it("a 502 from the API itself (the AI provider refused) is an ordinary error with its message", async () => {
  answer(502, JSON.stringify({ detail: "LLM request failed: quota exceeded" }));
  await expect(apiRequest("/api/identify", { method: "POST" })).rejects.toThrow("LLM request failed: quota exceeded");
  expect(offline).not.toHaveBeenCalled();
});

it.each([
  [502, "<html><h1>502 Bad Gateway</h1></html>"],
  [502, ""],
  [503, JSON.stringify({ detail: "database unavailable" })],
  [504, "<html><h1>504 Gateway Time-out</h1></html>"],
])("a %i that means the server is down still reports offline", async (status, body) => {
  answer(status, body);
  await expect(apiRequest("/api/items")).rejects.toThrow("Cannot reach the Stowge server");
  expect(offline).toHaveBeenCalledTimes(1);
});
