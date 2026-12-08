import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ItemsPage } from "../src/pages/ItemsPage";
import { makeTag, makeUser, mockApi, renderWithUser } from "./testUtils";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

beforeEach(() => {
  vi.stubGlobal("EventSource", class { addEventListener() {} removeEventListener() {} close() {} });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const ROW = { id: "i1", name: "USB lead", description: null, tags: [], location: null, status: "draft", quantity: 1, created_at: "2026-01-01", thumb: null };
const DETAIL = { ...ROW, location_id: null, updated_at: "2026-01-01", images: [] };

async function openPanel() {
  const mock = mockApi({
    "GET /api/items": [ROW],
    "GET /api/locations": [],
    "GET /api/tags": [makeTag("t1", "Cables")],
    "PATCH /api/me": makeUser(),
    "GET /api/items/i1": DETAIL,
    "PATCH /api/items/i1": DETAIL,
  });
  renderWithUser(<ItemsPage />, makeUser(), ["/items"]);
  await userEvent.click(await screen.findByText("USB lead"));
  const name = await screen.findByDisplayValue("USB lead");
  return { mock, name };
}

describe("Ctrl+S saves the open item", () => {
  it("saves from inside a field, keeps the panel open, and stops the browser's own Save page", async () => {
    const { mock, name } = await openPanel();
    await userEvent.type(name, " v2");
    const ev = new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true });
    name.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    await waitFor(() => expect(mock.find("PATCH", "/api/items/i1")).toHaveLength(1));
    expect((mock.find("PATCH", "/api/items/i1")[0].body as { name: string }).name).toBe("USB lead v2");
    // The panel stays open on the same item, so editing can go on
    await waitFor(() => expect(screen.getByRole("button", { name: /Save/ }).hasAttribute("disabled")).toBe(true));
    expect(screen.getByDisplayValue("USB lead")).toBeTruthy();
  });

  it("Cmd+S does the same on a Mac", async () => {
    const { mock, name } = await openPanel();
    await userEvent.type(name, "!");
    fireEvent.keyDown(name, { key: "S", metaKey: true });
    await waitFor(() => expect(mock.find("PATCH", "/api/items/i1")).toHaveLength(1));
  });

  it("does nothing when there is nothing to save, and leaves the browser's shortcut alone", async () => {
    const { mock, name } = await openPanel();
    const ev = new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true });
    name.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    await new Promise((r) => setTimeout(r, 100));
    expect(mock.find("PATCH", "/api/items/i1")).toHaveLength(0);
  });

  it("ignores Ctrl+Shift+S and Ctrl+Alt+S", async () => {
    const { mock, name } = await openPanel();
    await userEvent.type(name, "!");
    fireEvent.keyDown(name, { key: "s", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(name, { key: "s", ctrlKey: true, altKey: true });
    await new Promise((r) => setTimeout(r, 100));
    expect(mock.find("PATCH", "/api/items/i1")).toHaveLength(0);
  });
});
