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

const row = (id: string, name: string) => ({ id, name, description: null, tags: [], location: null, status: "draft", quantity: 1, created_at: "2026-01-01", thumb: null });
const detail = (id: string, name: string) => ({ ...row(id, name), location_id: null, updated_at: "2026-01-01", images: [] });

describe("moving between items with the keyboard", () => {
  it("keeps the previous item and the header buttons on screen, frozen, until the next one arrives", async () => {
    let release: (v: unknown) => void = () => {};
    const slow = new Promise((r) => (release = r));
    const mock = mockApi({
      "GET /api/items": [row("a", "Alpha"), row("b", "Beta")],
      "GET /api/locations": [],
      "GET /api/tags": [],
      "PATCH /api/me": makeUser(),
      "GET /api/items/a": detail("a", "Alpha"),
      "GET /api/items/b": detail("b", "Beta"),
    });
    // second item answers late
    const orig = mock.spy.getMockImplementation()!;
    mock.spy.mockImplementation(async (input, init) => {
      if (String(input).endsWith("/api/items/b")) {
        await slow;
        return new Response(JSON.stringify(detail("b", "Beta")), { status: 200 });
      }
      return orig(input, init);
    });
    renderWithUser(<ItemsPage />, makeUser(), ["/items"]);
    await userEvent.click(await screen.findByText("Alpha"));
    await screen.findByDisplayValue("Alpha");

    fireEvent.keyDown(window, { key: "ArrowDown" });
    // still showing Alpha, buttons still there (disabled), content frozen, no "Loading" blank
    await waitFor(() => expect(screen.getByTitle("Delete item").hasAttribute("disabled")).toBe(true));
    expect(screen.getByTitle("Open full-page edit")).toBeTruthy();
    expect(screen.getByDisplayValue("Alpha").closest("[inert]")).toBeTruthy();

    release(null);
    await screen.findByDisplayValue("Beta");
    expect(screen.getByTitle("Delete item").hasAttribute("disabled")).toBe(false);
    expect(screen.getByDisplayValue("Beta").closest("[inert]")).toBeNull();
    expect(mock.find("PATCH", "/api/items/a")).toHaveLength(0);
  });
});
