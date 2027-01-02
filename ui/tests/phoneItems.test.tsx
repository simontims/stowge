import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import App from "../src/App";
import { resetItemDraft } from "../src/lib/itemDraft";
import { rememberList } from "../src/lib/phoneItemList";
import { DEFAULT_HINT, makeTag, makeUser, mockApi, type RecordedCall } from "./testUtils";

vi.mock("../src/lib/rotateImage", () => ({ rotateImage: vi.fn(async (file: File) => new File(["turned"], `t-${file.name}`)) }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }), Toaster: () => null }));

const TAGS = [makeTag("t1", "Cables"), makeTag("t2", "Tools"), makeTag("t3", "Attic")];
const chip = ({ id, name }: { id: string; name: string }) => ({ id, name, icon: null, color: null });
const LOCATIONS = [{ id: "l1", name: "Garage" }, { id: "l2", name: "Attic box" }];

const row = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, name, description: null, tags: [], location: null, status: "draft", quantity: 1, created_at: "2026-01-01", thumb: null, contents_match: null, ...extra,
});
const ROWS = [
  row("i1", "Blue box", { location: "Garage", tags: TAGS.map(chip), status: "confirmed" }),
  row("i2", "Drill", { description: "A cordless one with a long keyless chuck" }),
];
const image = (id: string, main: boolean) => ({ id, thumb_url: `/t/${id}`, display_url: `/d/${id}`, original_url: null, is_primary: main });
const DETAIL = {
  ...row("i1", "Blue box"), is_deleted: false, description: "Old tin", tags: [chip(TAGS[0])], location_id: "l1", location: "Garage", status: "confirmed",
  quantity: 2, updated_at: "2026-01-02", images: [image("p1", false), image("p2", true)], contents: [{ id: "c1", name: "Fuses", quantity: 5, note: "10 A" }],
};

function api(extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /healthz": {},
    "GET /api/status": { needs_setup: false },
    "GET /api/me": makeUser(),
    "PATCH /api/me": makeUser(),
    "GET /api/tags": TAGS,
    "GET /api/locations": LOCATIONS,
    "GET /api/items": ({ path }: RecordedCall) => (path.includes("q=") ? ROWS.slice(1) : ROWS),
    "GET /api/items/i1": DETAIL,
    "PATCH /api/items/i1": { ok: true },
    "DELETE /api/items/i1": { ok: true },
    "POST /api/items/i1/restore": { ok: true },
    "GET /api/items/bootstrap": {
      tags: TAGS, hints: [DEFAULT_HINT], locations: LOCATIONS, ai_settings: { default_llm_id: "m", configs: [{ id: "m", name: "M", is_default: true }] },
    },
    ...extra,
  });
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => userEvent.click(button(name));
const url = () => window.location.pathname + window.location.search;
const back = () => act(async () => { window.history.back(); await new Promise((done) => setTimeout(done, 20)); });
const photo = (name: string) => new File(["x"], name, { type: "image/jpeg" });
const give = (input: "Camera" | "Gallery", ...files: File[]) => fireEvent.change(screen.getByLabelText(input), { target: { files } });
const listCalls = (mock: ReturnType<typeof api>) => mock.find("GET", "/api/items").map((call) => call.path);

/** Opens an address from a page that Back can return to. */
function openApp(path: string) {
  window.history.pushState({ idx: 0, key: "first" }, "", "/release-notes");
  window.history.pushState({ idx: 1, key: `k${Math.random()}` }, "", path);
  return render(<App />);
}

let events: Record<string, (event: Event) => void> = {};

beforeEach(() => {
  let urls = 0;
  window.innerWidth = 360;
  URL.createObjectURL = vi.fn(() => `blob:${++urls}`);
  URL.revokeObjectURL = vi.fn();
  events = {};
  vi.stubGlobal("EventSource", class {
    addEventListener(name: string, handler: (event: Event) => void) { events[name] = handler; }
    removeEventListener() {}
    close() {}
  });
});

afterEach(() => {
  cleanup();
  resetItemDraft();
  rememberList(null);
  vi.restoreAllMocks();
  vi.mocked(toast).mockClear();
  vi.mocked(toast.success).mockClear();
  vi.unstubAllGlobals();
  window.innerWidth = 1024;
  window.history.pushState(null, "", "/");
});

describe("phone item list", () => {
  it("shows the place, two tags and a count, and a status only when confirmed", async () => {
    api();
    openApp("/items");
    const box = await screen.findByRole("link", { name: /Blue box/ });
    expect(box.getAttribute("href")).toBe("/items/i1");
    expect(box.textContent).toContain("Garage");
    expect(within(box).getAllByTestId("tag-chip")).toHaveLength(2);
    expect(box.textContent).toContain("+1");
    expect(box.textContent).toContain("Confirmed");
    expect(screen.getByRole("link", { name: /Drill/ }).textContent).not.toContain("Draft");
    expect(screen.getByText("2 items")).toBeTruthy();
    expect(within(screen.getByRole("banner")).getByRole("heading", { name: "All items" })).toBeTruthy();
  });

  it("searches after a pause, says why an item was found, and Back ends the search", async () => {
    const mock = api();
    openApp("/items");
    await screen.findByText("2 items");
    await userEvent.type(screen.getByLabelText("Search items"), "chuck drill");
    await screen.findByText("1 item");
    expect(url()).toBe("/items?q=chuck+drill");
    expect(listCalls(mock)).toEqual(["/api/items", "/api/items?q=chuck+drill"]);
    expect([...document.querySelectorAll("mark")].map((mark) => mark.textContent)).toEqual(["Drill", "chuck"]);

    await back();
    await screen.findByText("2 items");
    expect(url()).toBe("/items");
    expect((screen.getByLabelText("Search items") as HTMLInputElement).value).toBe("");
  });

  it("opening an item straight after typing keeps the search for Back", async () => {
    api();
    openApp("/items");
    await screen.findByText("2 items");
    await userEvent.type(screen.getByLabelText("Search items"), "drill");
    await userEvent.click(screen.getByRole("link", { name: /Blue box/ })); // the answer is not here yet
    await screen.findByRole("heading", { name: "Blue box" });
    await back();
    expect(url()).toBe("/items?q=drill");
    expect(((await screen.findByLabelText("Search items")) as HTMLInputElement).value).toBe("drill");
  });

  it("clearing the search leaves no extra step for Back", async () => {
    api();
    openApp("/items");
    await screen.findByText("2 items");
    await userEvent.type(screen.getByLabelText("Search items"), "drill");
    await screen.findByText("1 item");
    await click("Clear search");
    await screen.findByText("2 items");
    expect(window.history.state.idx).toBe(1);
  });

  it("filters by a tag from the sheet. Back closes the sheet, and later undoes the filter", async () => {
    const mock = api();
    openApp("/items");
    await screen.findByText("2 items");
    await click("Tag: any");
    await screen.findByRole("dialog", { name: "Show tag" });
    await back();
    expect(screen.queryByRole("dialog", { name: "Show tag" })).toBeNull();
    expect(url()).toBe("/items");

    await click("Tag: any");
    await userEvent.click(within(screen.getByRole("dialog", { name: "Show tag" })).getByRole("button", { name: "Tools" }));
    await waitFor(() => expect(url()).toBe("/items?tag=Tools"));
    await waitFor(() => expect(listCalls(mock).at(-1)).toBe("/api/items?tag=Tools"));
    expect(screen.getAllByRole("link", { name: "Add item" }).at(-1)!.getAttribute("href")).toBe("/add?tag=Tools");
    await back();
    expect(url()).toBe("/items");
  });

  it("a place shows its name as the title, with Clear", async () => {
    const mock = api();
    openApp("/items?location_id=l1");
    await screen.findByRole("heading", { name: "Garage" });
    expect(listCalls(mock)).toEqual(["/api/items?location_id=l1"]);
    await click("Clear");
    await screen.findByRole("heading", { name: "All items" });
    expect(url()).toBe("/items");
  });

  it("offers to search everywhere when a filter hides the matches", async () => {
    api({ "GET /api/items": ({ path }: RecordedCall) => (path.includes("tag=") ? [] : ROWS) });
    openApp("/items?q=drill&tag=Tools");
    await screen.findByText("No items match “drill” in Tools.");
    await click("Search all items");
    await screen.findByText("2 items");
    expect(url()).toBe("/items?q=drill");
  });

  it("says when the list is cut off", async () => {
    api({ "GET /api/items": Array.from({ length: 200 }, (_, index) => row(`n${index}`, `Item ${index}`)) });
    openApp("/items");
    expect(await screen.findByText("First 200 items")).toBeTruthy();
  });

  it("shows a failed load with Try again, not as an empty list", async () => {
    let broken = true;
    api({ "GET /api/items": () => (broken ? new Response(JSON.stringify({ detail: "Database is locked" }), { status: 500 }) : ROWS) });
    openApp("/items");
    expect((await screen.findByRole("alert")).textContent).toContain("Database is locked");
    expect(screen.queryByText(/No items/)).toBeNull();
    broken = false;
    await click("Try again");
    await screen.findByText("2 items");
  });

  it("reloads when an item changes somewhere else", async () => {
    let rows = ROWS;
    api({ "GET /api/items": () => rows });
    openApp("/items");
    await screen.findByText("2 items");
    rows = ROWS.slice(1);
    act(() => events.items_changed(new MessageEvent("items_changed", { data: "{}" })));
    await screen.findByText("1 item");
  });

  it("Back from an item shows the same place in the list at once", async () => {
    const mock = api();
    openApp("/items");
    await screen.findByText("2 items");
    const scroller = screen.getByTestId("phone-list");
    scroller.scrollTop = 321;
    fireEvent.scroll(scroller);
    await userEvent.click(screen.getByRole("link", { name: /Blue box/ }));
    await screen.findByRole("heading", { name: "Blue box" });
    const before = listCalls(mock).length;
    mock.spy.mockImplementationOnce(() => new Promise(() => {})); // the next answer never comes
    window.history.back();
    await waitFor(() => expect(screen.getByTestId("phone-list").scrollTop).toBe(321));
    expect(screen.getByRole("link", { name: /Drill/ })).toBeTruthy();
    expect(listCalls(mock).length).toBeGreaterThanOrEqual(before);
  });
});

describe("phone menu", () => {
  it("Back closes the menu and stays on the page; a link takes the menu's place in the history", async () => {
    api();
    openApp("/items");
    await screen.findByText("2 items");
    const menu = () => screen.queryByRole("dialog", { name: "Navigation" });
    const isOpen = () => document.querySelector("[aria-label='Navigation']")!.hasAttribute("inert") === false;
    await click("Open navigation menu");
    expect(isOpen()).toBe(true);
    await back();
    expect(isOpen()).toBe(false);
    expect(url()).toBe("/items");
    expect(window.history.state.idx).toBe(1);

    await click("Open navigation menu");
    await click("Close navigation");
    await waitFor(() => expect(window.history.state.idx).toBe(1));
    expect(isOpen()).toBe(false);

    await click("Open navigation menu");
    await userEvent.click(within(menu()!).getByRole("link", { name: "Recycle bin" }));
    await waitFor(() => expect(url()).toBe("/recycle-bin"));
    expect(window.history.state.idx).toBe(2);
    await back();
    expect(url()).toBe("/items");
    expect(isOpen()).toBe(false);
  });
});

describe("phone item page", () => {
  it("shows the item to read: place first, the main photo first, contents", async () => {
    api();
    openApp("/items/i1");
    await screen.findByRole("heading", { name: "Blue box" });
    expect(screen.getByRole("link", { name: "Show items in Garage" }).getAttribute("href")).toBe("/items?location_id=l1");
    expect(screen.getAllByRole("button", { name: /Open photo/ }).map((row) => row.querySelector("img")!.getAttribute("src"))).toEqual(["/d/p2", "/d/p1"]);
    expect(screen.getByText("Contents (1)")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    await click("Open photo 2");
    const viewer = await screen.findByRole("dialog", { name: "Photo" });
    expect(within(viewer).getByRole("status").textContent).toBe("2 / 2");
    expect(within(viewer).queryByRole("button", { name: "Remove" })).toBeNull();
    await back();
    expect(screen.queryByRole("dialog", { name: "Photo" })).toBeNull();
    expect(url()).toBe("/items/i1");
  });

  it("Delete goes back with Undo, and the item is gone from the list at once", async () => {
    let rows = ROWS;
    const mock = api({ "GET /api/items": () => rows });
    openApp("/items");
    await userEvent.click(await screen.findByRole("link", { name: /Blue box/ }));
    await screen.findByRole("heading", { name: "Blue box" });
    rows = ROWS.slice(1);
    await click("Delete item");
    await screen.findByText("1 item");
    expect(screen.queryByText("Blue box")).toBeNull();
    const [message, options] = vi.mocked(toast).mock.calls[0] as unknown as [string, { action: { onClick: () => void } }];
    expect(message).toBe("Item deleted");
    rows = ROWS;
    act(() => options.action.onClick());
    await screen.findByText("2 items");
    expect(mock.find("POST", "/api/items/i1/restore")).toHaveLength(1);
  });

  it("a refused delete stays on the item and says so", async () => {
    api({ "DELETE /api/items/i1": () => new Response(JSON.stringify({ detail: "Disk full" }), { status: 400 }) });
    openApp("/items/i1");
    await screen.findByRole("heading", { name: "Blue box" });
    await click("Delete item");
    expect((await screen.findByRole("alert")).textContent).toBe("Disk full");
    expect((button("Delete item") as HTMLButtonElement).disabled).toBe(false);
  });

  it("says so when the item does not exist", async () => {
    api({ "GET /api/items/i1": () => new Response(JSON.stringify({ detail: "Not found" }), { status: 404 }) });
    openApp("/items/i1");
    expect((await screen.findByRole("alert")).textContent).toBe("This item is not in Stowge any more.");
  });

  it("on a wide screen the address opens the edit page", async () => {
    window.innerWidth = 1280;
    api();
    openApp("/items/i1");
    await screen.findByRole("button", { name: "Save changes" });
    expect(url()).toBe("/items/i1/edit");
  });
});

describe("phone edit page", () => {
  const nameField = () => screen.getByLabelText("Name") as HTMLInputElement;
  const body = (mock: ReturnType<typeof api>) => mock.find("PATCH", "/api/items/i1").at(-1)?.body as Record<string, unknown>;

  async function openEdit() {
    openApp("/items/i1");
    await userEvent.click(await screen.findByRole("link", { name: "Edit" }));
    await screen.findByLabelText("Name");
  }

  it("without changes, Back, Cancel and Save all just leave", async () => {
    const mock = api();
    await openEdit();
    await back();
    await waitFor(() => expect(url()).toBe("/items/i1"));
    for (const name of ["Cancel", "Save"]) {
      await userEvent.click(await screen.findByRole("link", { name: "Edit" }));
      await screen.findByLabelText("Name");
      await click(name);
      await waitFor(() => expect(url()).toBe("/items/i1"));
      expect(window.history.state.idx).toBe(1);
    }
    expect(mock.find("PATCH", "/api/items/i1")).toHaveLength(0);
  });

  it("saves every field in one request and goes back one step to the item", async () => {
    const mock = api();
    await openEdit();
    await userEvent.clear(nameField());
    await userEvent.type(nameField(), "Red box");
    await click("Garage");
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Location" })).getByRole("button", { name: "Attic box" }));
    await screen.findByRole("button", { name: "Attic box" });
    await click("Remove tag Cables");
    await click("Add tags");
    const sheet = await screen.findByRole("dialog", { name: "Tags" });
    await userEvent.click(within(sheet).getByRole("button", { name: "Tools" }));
    await userEvent.click(within(sheet).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Tags" })).toBeNull());
    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "7" } });
    await userEvent.selectOptions(screen.getByLabelText("Status"), "draft");
    await click("Save");
    await waitFor(() => expect(url()).toBe("/items/i1"));
    expect(window.history.state.idx).toBe(1);
    expect(body(mock)).toEqual({
      name: "Red box", description: "Old tin", tag_ids: ["t2"], location_id: "l2", status: "draft", quantity: 7,
      contents: [{ name: "Fuses", quantity: 5, note: "10 A" }],
    });
  });

  it("Back with changes asks first; Keep editing keeps them, Discard leaves without saving", async () => {
    const mock = api();
    await openEdit();
    await userEvent.type(nameField(), "!");
    for (let time = 0; time < 2; time += 1) {
      window.history.back();
      await screen.findByRole("dialog", { name: "Save your changes?" });
      await click("Keep editing");
      expect(nameField().value).toBe("Blue box!");
      expect(url()).toBe("/items/i1/edit");
    }
    window.history.back();
    await userEvent.click(await screen.findByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(url()).toBe("/items/i1"));
    expect(window.history.state.idx).toBe(1);
    expect(mock.find("PATCH", "/api/items/i1")).toHaveLength(0);
  });

  it.each(["Rotate", "Make main", "Remove"])("Back asks after only a photo change: %s", async (action) => {
    const mock = api();
    await openEdit();
    await waitFor(() => expect(window.history.state.usr).toEqual({ guard: true }));
    const entry = window.history.state.key;
    await click("Open photo 2");
    await click(action);
    await click("Close photo");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Photo" })).toBeNull());
    // No new entry after closing the photo: Chrome's Back button would skip the page.
    expect(window.history.state.key).toBe(entry);
    window.history.back();
    await screen.findByRole("dialog", { name: "Save your changes?" });
    await waitFor(() => expect(window.history.state.key).toBe(entry));
    await click("Discard changes");
    await waitFor(() => expect(url()).toBe("/items/i1"));
    expect(window.history.state.idx).toBe(1);
    expect(mock.calls.filter((call) => call.method !== "GET" && call.path.includes("/images/"))).toEqual([]);
  });

  it("leaves for the item when the app was opened on the edit page", async () => {
    api();
    window.history.pushState({ idx: 0, key: "only" }, "", "/items/i1/edit");
    render(<App />);
    await screen.findByLabelText("Name");
    await waitFor(() => expect(window.history.state.idx).toBe(1));
    await click("Cancel");
    await waitFor(() => expect(url()).toBe("/items/i1"));
    expect(window.history.state.idx).toBe(0);
  });

  it("Back with changes that were undone by hand does not ask", async () => {
    api();
    await openEdit();
    await userEvent.type(nameField(), "!{Backspace}");
    await back();
    await waitFor(() => expect(url()).toBe("/items/i1"));
  });

  it("keeps the changes when saving fails", async () => {
    api({ "PATCH /api/items/i1": () => new Response(JSON.stringify({ detail: "Disk full" }), { status: 400 }) });
    await openEdit();
    await userEvent.type(nameField(), "!");
    await click("Save");
    expect((await screen.findByRole("alert")).textContent).toBe("Disk full");
    expect(nameField().value).toBe("Blue box!");
    await userEvent.clear(nameField());
    await click("Save");
    expect(await screen.findByText("Type a name first")).toBeTruthy();
  });

  it("a photo is turned and sent once, also when a later step fails and is tried again", async () => {
    let refuse = true;
    const mock = api({
      "POST /api/images/p1/rotate": { ok: true },
      "POST /api/items/i1/images": { images: [image("p3", false)] },
      "DELETE /api/images/p2": () => (refuse ? new Response(JSON.stringify({ detail: "Busy" }), { status: 400 }) : { ok: true }),
      "POST /api/images/p3/set-primary": { ok: true },
      "GET /api/items/i1": () => ({ ...DETAIL, images: mock?.find("POST", "/api/items/i1/images").length ? [...DETAIL.images, image("p3", false)] : DETAIL.images }),
    });
    await openEdit();
    await click("Open photo 2"); // p1, because the main photo is shown first
    await click("Rotate");
    await back();
    await click("Open photo 1");
    await click("Remove");
    await back();
    give("Camera", photo("new.jpg"));
    await click("Open photo 2");
    await click("Make main");
    await back();

    await click("Save");
    expect((await screen.findByRole("alert")).textContent).toBe("Busy");
    refuse = false;
    await click("Save");
    await waitFor(() => expect(url()).toBe("/items/i1"));
    expect(mock.find("POST", "/api/images/p1/rotate").map((call) => call.path)).toEqual(["/api/images/p1/rotate?direction=cw&degrees=90"]);
    expect(mock.find("POST", "/api/items/i1/images")).toHaveLength(1);
    expect(mock.find("DELETE", "/api/images/p2")).toHaveLength(2);
    expect(mock.find("POST", "/api/images/p3/set-primary")).toHaveLength(1);
    expect(mock.find("PATCH", "/api/items/i1")).toHaveLength(0);
  });

  it("contents are added, changed and removed; a row without a name is dropped", async () => {
    const mock = api();
    await openEdit();
    await click("Add contents");
    await screen.findByRole("dialog", { name: "Contents" });
    await back();
    expect(screen.queryByText("No name yet")).toBeNull();

    await click("Add contents");
    await userEvent.type(within(await screen.findByRole("dialog", { name: "Contents" })).getByLabelText("Name"), "Torch");
    await click("Done");
    await click(/Fuses/);
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Contents" })).getByRole("button", { name: "Remove from contents" }));
    await waitFor(() => expect(screen.queryByText("Fuses")).toBeNull());
    await click("Save");
    await waitFor(() => expect(body(mock)?.contents).toEqual([{ name: "Torch", quantity: 1, note: null }]));
  });

  it("the AI answer is offered, and only used on a tap", async () => {
    const mock = api({ "POST /api/items/i1/rescan": { mode: "one", ai: { name: "Toolbox", description: "Old tin" } } });
    await openEdit();
    expect(mock.find("POST", "/api/items/i1/rescan")).toHaveLength(0);
    await click("Identify with AI");
    await screen.findByText("Toolbox");
    expect(nameField().value).toBe("Blue box");
    expect(screen.queryByText("Suggested description")).toBeNull(); // the same as it is now
    await click("Use this name");
    expect(nameField().value).toBe("Toolbox");
  });
});
