import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ItemsPage } from "../src/pages/ItemsPage";
import { makeUser, mockApi, renderWithUser } from "./testUtils";

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal("EventSource", class { addEventListener() {} removeEventListener() {} close() {} });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const ROW = { id: "a", name: "Alpha", description: null, tags: [], location: null, status: "draft", quantity: 1, created_at: "2026-01-01", thumb: null };
const DETAIL = { ...ROW, location_id: null, updated_at: "2026-01-01", images: [] };

async function open() {
  const mock = mockApi({
    "GET /api/items": [ROW], "GET /api/locations": [], "GET /api/tags": [], "PATCH /api/me": makeUser(),
    "GET /api/items/a": DETAIL, "DELETE /api/items/a": {},
  });
  renderWithUser(<ItemsPage />, makeUser(), ["/items"]);
  await userEvent.click(await screen.findByText("Alpha"));
  const name = await screen.findByDisplayValue("Alpha");
  return { mock, name };
}
const rowEl = () => document.querySelector("[data-row-id='a']") as HTMLElement;

describe("Escape in the item panel", () => {
  it("in a field with nothing unsaved: focuses the row and keeps the panel open", async () => {
    const { name } = await open();
    name.focus();
    fireEvent.keyDown(name, { key: "Escape" });
    expect(document.activeElement).toBe(rowEl());
    expect(screen.getByDisplayValue("Alpha")).toBeTruthy();
  });

  it("is not blocked by the phone navigation drawer, which sits in every page as an inert dialog", async () => {
    const drawer = document.createElement("div");
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("inert", "");
    document.body.appendChild(drawer);
    const { name } = await open();
    name.focus();
    fireEvent.keyDown(name, { key: "Escape" });
    expect(document.activeElement).toBe(rowEl());
    drawer.remove();
  });

  it("leaves Escape to a dialog that is really open", async () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.appendChild(dialog);
    const { name } = await open();
    name.focus();
    fireEvent.keyDown(name, { key: "Escape" });
    expect(document.activeElement).toBe(name);
    dialog.remove();
  });

  it("outside a field: closes the panel", async () => {
    await open();
    rowEl().focus();
    fireEvent.keyDown(rowEl(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByDisplayValue("Alpha")).toBeNull());
  });

  it("with unsaved changes: asks before closing, and keeps the panel", async () => {
    const { name } = await open();
    await userEvent.type(name, "!");
    fireEvent.keyDown(name, { key: "Escape" });
    expect(await screen.findByText("Unsaved changes", { selector: "h3,h2,h4" })).toBeTruthy();
    expect(screen.getByDisplayValue("Alpha!")).toBeTruthy();
  });
});

describe("the Delete key", () => {
  it("deletes the selected item from the list", async () => {
    const { mock } = await open();
    rowEl().focus();
    fireEvent.keyDown(rowEl(), { key: "Delete" });
    await waitFor(() => expect(mock.find("DELETE", "/api/items/a").length).toBeGreaterThan(0));
  });

  it("never deletes from inside the item panel (a focused button or the picture area)", async () => {
    const { mock } = await open();
    const close = screen.getByTitle("Close");
    close.focus();
    fireEvent.keyDown(close, { key: "Delete" });
    fireEvent.keyDown(close, { key: "Backspace" });
    await new Promise((r) => setTimeout(r, 100));
    expect(mock.find("DELETE", "/api/items/a")).toHaveLength(0);
  });
});
