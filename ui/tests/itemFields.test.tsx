import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ItemLocation, ItemStatus, NoImage } from "../src/components/ui/ItemFields";
import { TagChips } from "../src/components/ui/TagChips";
import { ItemsPage } from "../src/pages/ItemsPage";
import { makeTag, makeUser, mockApi, renderWithUser } from "./testUtils";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("location and status are plain values, not chips", () => {
  it("a location is text with a pin and keeps its full text as a title", () => {
    const { container } = render(<ItemLocation location="Garage" />);
    expect(screen.getByText("Garage")).toBeTruthy();
    expect(container.querySelector("svg")).toBeTruthy();
    expect(container.innerHTML).not.toMatch(/border|bg-surface/); // no chip box
    expect(screen.getByTitle("Garage")).toBeTruthy();
  });

  it("no location: nothing visible and no dash, but a screen reader hears 'No location'", () => {
    const { container } = render(<ItemLocation location={null} />);
    expect(container.textContent).toBe("No location");
    expect(container.querySelector(".sr-only")).toBeTruthy();
    expect(container.querySelector("svg")).toBeNull();
    expect(container.textContent).not.toContain("-");
  });

  it("draft and confirmed differ by icon and word, not by colour alone", () => {
    const draft = render(<ItemStatus status="draft" />);
    const draftSvg = draft.container.querySelector("svg")?.outerHTML;
    expect(draft.container.textContent).toBe("Draft");
    cleanup();
    const confirmed = render(<ItemStatus status="confirmed" />);
    expect(confirmed.container.textContent).toBe("Confirmed");
    expect(confirmed.container.querySelector("svg")?.outerHTML).not.toBe(draftSvg);
    expect(confirmed.container.innerHTML).toContain("text-success-300");
    expect(confirmed.container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("an unknown status is still shown, capitalised", () => {
    const { container } = render(<ItemStatus status="archived" />);
    expect(container.textContent).toBe("Archived");
  });

  it("tags with hideEmpty: no dash, and 'No tags' for a screen reader only", () => {
    const { container } = render(<TagChips tags={[]} hideEmpty />);
    expect(container.textContent).toBe("No tags");
    expect(container.querySelector(".sr-only")).toBeTruthy();
  });
});

describe("the Items table and the phone cards use them", () => {
  const item = (id: string, name: string, location: string | null, status: string) => ({
    id, name, description: null, tags: [], location, status, quantity: 1, created_at: "2026-01-01", thumb: null,
  });

  it("no location cell shows a dash or a chip; status shows an icon and a word", async () => {
    vi.stubGlobal("EventSource", class { addEventListener() {} removeEventListener() {} close() {} });
    mockApi({
      "GET /api/items": [item("a", "Hammer", "Shed", "confirmed"), item("b", "Drill", null, "draft")],
      "GET /api/locations": [],
      "GET /api/tags": [makeTag("t1", "Cables")],
      "PATCH /api/me": makeUser(),
    });
    renderWithUser(<ItemsPage />, makeUser(), ["/items"]);
    const drillRow = (await screen.findByText("Drill")).closest("tr") as HTMLElement;
    const cells = drillRow.querySelectorAll("td");
    const text = Array.from(cells).map((c) => c.textContent?.trim());
    expect(text).not.toContain("-");
    expect(drillRow.textContent).toContain("Draft");
    expect(drillRow.querySelector("[title]")?.getAttribute("title")).not.toBe("Shed");
    const hammerRow = screen.getByText("Hammer").closest("tr") as HTMLElement;
    expect(hammerRow.textContent).toContain("Confirmed");
    expect(hammerRow.querySelector("[title='Shed']")).toBeTruthy();
    expect(hammerRow.innerHTML).not.toMatch(/bg-surface-2 border border-border-strong rounded px-2 py-0\.5 text-muted/);
  });
});

describe("an item without a picture", () => {
  it("shows an empty grey box with a dashed outline the size of a photo, no words, hidden from screen readers", () => {
    const { container } = render(<NoImage />);
    expect(container.textContent).toBe("");
    const box = container.firstElementChild as HTMLElement;
    expect(box.getAttribute("aria-hidden")).toBe("true");
    expect(box.className).toContain("h-10 w-10");
    expect(box.className).toContain("border-dashed");
    expect(box.className).toContain("border-border-strong"); // the dashes must stay visible against the page
    expect(box.className).toContain("bg-surface-2");
    expect(box.querySelector("svg")).toBeNull();
  });

  it("the table and the phone cards use it instead of the words 'none' and 'no image'", async () => {
    vi.stubGlobal("EventSource", class { addEventListener() {} removeEventListener() {} close() {} });
    const noPic = { id: "a", name: "Bare item", description: null, tags: [], location: null, status: "draft", quantity: 1, created_at: "2026-01-01", thumb: null };
    mockApi({ "GET /api/items": [noPic], "GET /api/locations": [], "GET /api/tags": [], "PATCH /api/me": makeUser() });
    renderWithUser(<ItemsPage />, makeUser(), ["/items"]);
    const row = (await screen.findByText("Bare item")).closest("tr") as HTMLElement;
    expect(row.textContent).not.toMatch(/none|no image/i);
    expect(row.querySelector("td [aria-hidden='true'].h-10.w-10.border-dashed")).toBeTruthy();
  });
});
