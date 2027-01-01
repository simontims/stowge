import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import App from "../src/App";
import { claimItemDraft, getItemDraft, openItemDraft, resetItemDraft, setRunTags } from "../src/lib/itemDraft";
import { DEFAULT_HINT, makeTag, makeUser, mockApi } from "./testUtils";

vi.mock("../src/lib/resizeImage", () => ({ resizeImage: async (file: File) => file }));
vi.mock("../src/lib/rotateImage", () => ({ rotateImage: async (file: File) => new File(["turned"], file.name) }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }), Toaster: () => null }));

const LLM = { id: "llm1", name: "GPT", provider: "openai", model: "x", is_default: true, ai_max_edge: 1600, ai_quality: 85 };
const PARTS = { id: "h2", name: "Parts", text: "Electronic parts", is_default: false };
const LOCATIONS = [{ id: "l1", name: "Garage" }, { id: "l2", name: "Attic" }];
const TAGS = [makeTag("t1", "Cables", { item_count: 3 }), makeTag("t2", "Tools")];
const ANSWER = {
  ai: { candidates: [{ name: "Drill", description: "A drill." }, { name: "Screwdriver", description: "A screwdriver." }] },
  stored_images: [{ id: "ai-copy" }],
};
const refuse = (detail: string) => new Response(JSON.stringify({ detail }), { status: 400 });

function api(extra: Record<string, unknown> = {}, boot: Record<string, unknown> = {}) {
  let count = 0;
  return mockApi({
    "GET /healthz": {},
    "GET /api/status": { needs_setup: false },
    "GET /api/me": makeUser(),
    "PATCH /api/me": ({ body }: { body: unknown }) => makeUser(body as Record<string, unknown>),
    "GET /api/tags": TAGS,
    "GET /api/items": [],
    "GET /api/locations": LOCATIONS,
    "GET /api/items/bootstrap": {
      tags: TAGS, hints: [DEFAULT_HINT, PARTS], locations: LOCATIONS, ai_settings: { default_llm_id: "llm1", configs: [LLM] }, ...boot,
    },
    "POST /api/identify": ANSWER,
    "POST /api/images/store": () => ({ stored_images: [{ id: `img${++count}` }] }),
    "POST /api/images/discard": { requested: 1, deleted: 1, skipped_linked: 0 },
    "POST /api/items": () => ({ id: `new${++count}` }),
    ...extra,
  });
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => userEvent.click(button(name));
const nameField = () => screen.getByLabelText("Name") as HTMLInputElement;
const photo = (name = "a.jpg") => new File(["x"], name, { type: "image/jpeg" });
const give = (input: "Camera" | "Gallery", ...files: File[]) => fireEvent.change(screen.getByLabelText(input), { target: { files } });
const savedBodies = (mock: ReturnType<typeof api>) => mock.find("POST", "/api/items").map((call) => call.body as Record<string, unknown>);

/** Opens Add from the item list, as a user does. */
async function openAdd(path = "/add") {
  window.history.pushState({ idx: 0, key: "list" }, "", "/items");
  window.history.pushState({ idx: 1, key: `add${Math.random()}` }, "", path);
  const view = render(<App />);
  await screen.findByRole("button", { name: "Take photo" });
  await waitFor(() => expect((button("Choose location") as HTMLButtonElement).disabled).toBe(false));
  return view;
}

const sheetClosed = (name: string) => waitFor(() => expect(screen.queryByRole("dialog", { name })).toBeNull());
const startAgain = () => screen.findByRole("button", { name: "Take photo" });

beforeEach(() => {
  let urls = 0;
  window.innerWidth = 360;
  URL.createObjectURL = vi.fn(() => `blob:${++urls}`);
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal("EventSource", class { addEventListener() {} removeEventListener() {} close() {} });
});

afterEach(() => {
  cleanup();
  resetItemDraft();
  vi.restoreAllMocks();
  vi.mocked(toast).mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.unstubAllGlobals();
  window.innerWidth = 1024;
  window.history.pushState(null, "", "/");
});

describe("phone Add page: saving", () => {
  it("Save stores the photo and the item, and goes back to where Add was opened", async () => {
    const mock = api();
    await openAdd();
    give("Camera", photo());
    await userEvent.type(await screen.findByLabelText("Name"), "Torch");
    await click("Save");
    await waitFor(() => expect(window.location.pathname).toBe("/items"));
    expect(savedBodies(mock)).toEqual([expect.objectContaining({
      name: "Torch", status: "draft", quantity: 1, tag_ids: [], location_id: null, stored_images: [{ id: "img1" }], ai_primary: null, ai_chosen_index: null,
    })]);
    expect(toast.success).toHaveBeenCalledWith("Item saved", { description: "Torch" });
    expect(toast).not.toHaveBeenCalled(); // nothing unfinished was left
    expect(mock.find("POST", "/api/identify")).toHaveLength(0);
  });

  it("does not save without a name", async () => {
    const mock = api();
    await openAdd();
    await click("No photo");
    await click("Save");
    expect(screen.getByRole("alert").textContent).toBe("Type a name first");
    await userEvent.type(nameField(), "x");
    expect(screen.queryByRole("alert")).toBeNull();
    await click("Save + add another");
    expect(screen.getByRole("alert").textContent).toMatch(/at least 2 characters/);
    expect(savedBodies(mock)).toEqual([]);
  });

  it("a refused Save keeps the form and removes the uploaded photo", async () => {
    const mock = api({ "POST /api/items": () => refuse("Disk full") });
    await openAdd();
    give("Camera", photo());
    await userEvent.type(await screen.findByLabelText("Name"), "Torch");
    await click("Save");
    expect((await screen.findByText("Disk full")).getAttribute("role")).toBe("alert");
    expect(nameField().value).toBe("Torch");
    expect(screen.getByRole("button", { name: "Open photo 1" })).toBeTruthy();
    expect(mock.find("POST", "/api/images/discard").map((call) => call.body)).toEqual([{ image_ids: ["img1"] }]);
  });

  it("saves description, quantity and status, also straight from the quantity field", async () => {
    const mock = api();
    await openAdd();
    await click("No photo");
    await userEvent.type(nameField(), "Screws");
    await click("Description, quantity and status");
    await userEvent.type(screen.getByLabelText("Description"), "M4");
    await userEvent.selectOptions(screen.getByLabelText("Status"), "confirmed");
    await userEvent.clear(screen.getByLabelText("Quantity"));
    await userEvent.type(screen.getByLabelText("Quantity"), "25");
    await click("Save + add another");
    await waitFor(() => expect(savedBodies(mock)).toHaveLength(1));
    expect(savedBodies(mock)[0]).toMatchObject({ name: "Screws", description: "M4", quantity: 25, status: "confirmed" });
    expect(screen.queryByLabelText("Quantity")).toBeNull(); // closed again for the next item
  });
});

describe("phone Add page: Save + add another", () => {
  it("after a camera photo opens the camera again, and keeps tags and location", async () => {
    const mock = api();
    await openAdd("/add?tag=cables");
    await screen.findByRole("button", { name: "Remove tag Cables" });
    await click("Choose location");
    await click("Garage");
    await screen.findByRole("button", { name: "Garage" });
    give("Camera", photo());
    await userEvent.type(await screen.findByLabelText("Name"), "First");
    const camera = vi.spyOn(screen.getByLabelText("Camera") as HTMLInputElement, "click");
    const gallery = vi.spyOn(screen.getByLabelText("Gallery") as HTMLInputElement, "click");
    await click("Save + add another");
    expect(camera).toHaveBeenCalledTimes(1);
    expect(gallery).not.toHaveBeenCalled();
    await startAgain();
    expect(await screen.findByRole("button", { name: "Added First" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove tag Cables" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Garage" })).toBeTruthy();

    give("Camera", photo("b.jpg"));
    await userEvent.type(await screen.findByLabelText("Name"), "Second");
    expect(screen.queryByText("Added First")).toBeNull(); // the next item has begun
    await click("Save + add another");
    await screen.findByRole("button", { name: "Added Second" });
    expect(savedBodies(mock).map((body) => [body.name, body.tag_ids, body.location_id])).toEqual([
      ["First", ["t1"], "l1"], ["Second", ["t1"], "l1"],
    ]);
  });

  it("a save that ends after the next photo does not show the Added line", async () => {
    let finish = (_: unknown) => {};
    const mock = api({ "POST /api/items": () => new Promise((resolve) => { finish = resolve; }) });
    await openAdd();
    give("Camera", photo());
    await userEvent.type(await screen.findByLabelText("Name"), "First");
    await click("Save + add another");
    await startAgain();
    give("Camera", photo("b.jpg"));
    await screen.findByLabelText("Name");
    await waitFor(() => expect(savedBodies(mock)).toHaveLength(1));
    await act(async () => finish({ id: "late" }));
    await waitFor(() => expect(getItemDraft().pending).toHaveLength(0));
    expect(screen.queryByText("Added First")).toBeNull();
  });

  it("after the gallery opens the gallery again", async () => {
    api();
    await openAdd();
    give("Gallery", photo());
    await userEvent.type(await screen.findByLabelText("Name"), "First");
    const gallery = vi.spyOn(screen.getByLabelText("Gallery") as HTMLInputElement, "click");
    await click("Save + add another");
    expect(gallery).toHaveBeenCalledTimes(1);
  });

  it("after No photo gives an empty form with the cursor in Name, and never asks for a photo", async () => {
    api();
    await openAdd();
    const camera = vi.spyOn(screen.getByLabelText("Camera") as HTMLInputElement, "click");
    await click("No photo");
    expect(document.activeElement).toBe(nameField());
    await userEvent.type(nameField(), "First");
    await click("Save + add another");
    expect(nameField().value).toBe("");
    expect(document.activeElement).toBe(nameField());
    expect(camera).not.toHaveBeenCalled();
  });

  it("the Added line goes away with the cross or a swipe, and returns with the next item", async () => {
    api();
    await openAdd();
    await click("No photo");
    for (const [name, dismiss] of [
      ["First", () => fireEvent.click(button("Dismiss"))],
      ["Second", () => {
        const line = button("Added Second");
        fireEvent.touchStart(line, { touches: [{ clientX: 200, clientY: 50 }] });
        fireEvent.touchEnd(line, { changedTouches: [{ clientX: 60, clientY: 52 }] });
      }],
    ] as const) {
      await userEvent.type(nameField(), name);
      await click("Save + add another");
      await screen.findByRole("button", { name: `Added ${name}` });
      dismiss();
      expect(screen.queryByText(`Added ${name}`)).toBeNull();
    }
  });

  it("an item that was refused can be tried again or edited, and is never repeated by itself", async () => {
    let full = true;
    const mock = api({ "POST /api/items": () => (full ? refuse("Disk full") : { id: "ok" }) });
    await openAdd();
    await click("No photo");
    await userEvent.type(nameField(), "First");
    await click("Save + add another");
    expect(await screen.findByText("“First” was not saved.")).toBeTruthy();
    expect(savedBodies(mock)).toHaveLength(1);

    await userEvent.type(nameField(), "Second");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull(); // it would replace the item in the form
    await userEvent.clear(nameField());
    await click("Edit");
    expect(nameField().value).toBe("First");
    expect(screen.queryByText("“First” was not saved.")).toBeNull();
    await click("Save + add another");
    await screen.findByText("“First” was not saved.");

    full = false;
    await click("Try again");
    await screen.findByRole("button", { name: "Added First" });
    expect(savedBodies(mock)).toHaveLength(3);
    expect(screen.queryByText("“First” was not saved.")).toBeNull();
  });
});

describe("phone Add page: AI", () => {
  it("runs only on the button, with all photos and the chosen hint", async () => {
    const mock = api();
    await openAdd();
    expect(screen.queryByText("AI hint")).toBeNull();
    give("Camera", photo());
    await screen.findByText("Sends this photo to your AI service");
    give("Camera", photo("b.jpg"));
    expect(screen.getByText("Sends these photos to your AI service")).toBeTruthy();
    await click(/^AI hint/);
    await click(/^Parts/);
    await waitFor(() => expect(button(/^AI hint/).textContent).toContain("Parts"));
    expect(mock.find("PATCH", "/api/me").map((call) => call.body)).toEqual([{ preferred_add_hint_id: "h2" }]);
    expect(mock.find("POST", "/api/identify")).toHaveLength(0);

    await click("Identify with AI");
    await waitFor(() => expect(nameField().value).toBe("Drill"));
    const [call] = mock.find("POST", "/api/identify");
    expect(call.path).toContain("hint_id=h2");
    const sent = mock.spy.mock.calls.find(([url]) => String(url).startsWith("/api/identify"))![1]!.body as FormData;
    expect(sent.getAll("images")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /Identify/ })).toBeNull();

    // Another suggestion, and then saved as the chosen one.
    await click("Screwdriver");
    expect(nameField().value).toBe("Screwdriver");
    expect(button("Drill")).toBeTruthy();
    await click("Save");
    await waitFor(() => expect(savedBodies(mock)).toHaveLength(1));
    expect(savedBodies(mock)[0]).toMatchObject({
      name: "Screwdriver", description: "A screwdriver.", ai_chosen_index: 1, ai_primary: ANSWER.ai, ai_alternatives: { candidates: [ANSWER.ai.candidates[1]] },
    });
    await waitFor(() => expect(mock.find("POST", "/api/images/discard").map((c) => c.body)).toEqual([{ image_ids: ["ai-copy"] }]));
  });

  it("keeps a typed name and offers its own; a new photo or hint allows asking again", async () => {
    api();
    await openAdd();
    give("Camera", photo());
    await userEvent.type(await screen.findByLabelText("Name"), "My drill");
    await click("Identify with AI");
    await screen.findByText("Or is it one of these?");
    expect(nameField().value).toBe("My drill");
    expect(button("Drill")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Identify again" })).toBeNull();
    give("Camera", photo("b.jpg"));
    expect(button("Identify again")).toBeTruthy();
  });

  it("a failure says so and can be tried again", async () => {
    let fail = true;
    api({ "POST /api/identify": () => (fail ? refuse("Key refused") : ANSWER) });
    await openAdd();
    give("Camera", photo());
    await click("Identify with AI");
    expect(await screen.findByText("Couldn’t identify this.")).toBeTruthy();
    expect(screen.getByText("Key refused")).toBeTruthy();
    fail = false;
    await click("Try again");
    await waitFor(() => expect(nameField().value).toBe("Drill"));
  });

  it("an answer that comes after Save + add another does not touch the next item", async () => {
    let answer!: (value: Response) => void;
    const mock = api();
    const original = mock.spy.getMockImplementation()!;
    mock.spy.mockImplementation((input, init) =>
      String(input).startsWith("/api/identify") ? new Promise((resolve) => { answer = resolve; }) : original(input, init));
    await openAdd();
    give("Camera", photo());
    await userEvent.type(await screen.findByLabelText("Name"), "Mine");
    await click("Identify with AI");
    await screen.findByText("Identifying…");
    await click("Save + add another");
    await startAgain();
    give("Camera", photo("b.jpg"));
    await screen.findByLabelText("Name");
    answer(new Response(JSON.stringify(ANSWER), { status: 200 }));
    await waitFor(() => expect(mock.find("POST", "/api/images/discard")).toHaveLength(1));
    expect(nameField().value).toBe("");
    expect(button("Identify with AI")).toBeTruthy();
  });

  it("shows nothing about AI without a model, and no hint row with only the Default hint", async () => {
    api({}, { ai_settings: { default_llm_id: null, configs: [] } });
    const first = await openAdd();
    give("Camera", photo());
    await screen.findByLabelText("Name");
    expect(screen.queryByText(/AI/)).toBeNull();
    first.unmount();
    resetItemDraft();
    vi.restoreAllMocks();

    api({}, { hints: [DEFAULT_HINT] });
    await openAdd();
    give("Camera", photo());
    await screen.findByRole("button", { name: "Identify with AI" });
    expect(screen.queryByText("AI hint")).toBeNull();
  });
});

describe("phone Add page: Back and unfinished items", () => {
  it("Back closes one thing at a time and keeps the item; the start screen offers it again", async () => {
    api();
    await openAdd();
    give("Camera", photo());
    await userEvent.type(await screen.findByLabelText("Name"), "Torch");
    await click("Add tags");
    await screen.findByRole("dialog", { name: "Tags" });
    window.history.back();
    await sheetClosed("Tags");
    expect(nameField().value).toBe("Torch");

    await click("Back");
    const card = await screen.findByRole("region", { name: "Unfinished item" });
    expect(within(card).getByText("Torch")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Take photo" })).toBeNull();

    await click("Back");
    await waitFor(() => expect(window.location.pathname).toBe("/items"));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Unfinished item kept", expect.anything()));
    const options = vi.mocked(toast).mock.calls[0][1] as unknown as { action: { onClick: () => void } };
    options.action.onClick();
    expect((await screen.findByLabelText("Name") as HTMLInputElement).value).toBe("Torch");
    await click("Back");
    expect(await screen.findByRole("button", { name: "Continue" })).toBeTruthy();
  });

  it("Discard removes the item and Undo brings it back", async () => {
    api();
    await openAdd();
    give("Camera", photo());
    await userEvent.type(await screen.findByLabelText("Name"), "Torch");
    await click("Discard");
    await startAgain();
    const options = vi.mocked(toast).mock.calls.find(([text]) => text === "Item discarded")![1] as unknown as { action: { onClick: () => void }; onDismiss: () => void };
    options.action.onClick();
    options.onDismiss();
    expect((await screen.findByLabelText("Name") as HTMLInputElement).value).toBe("Torch");
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  });

  it("warns before the tab closes only while something is not saved", async () => {
    api();
    await openAdd();
    const closing = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(closing()).toBe(false);
    await click("No photo");
    await userEvent.type(nameField(), "Torch");
    expect(closing()).toBe(true);
    await userEvent.clear(nameField());
    expect(closing()).toBe(false);
  });

  it("turning the phone sideways keeps the page and the item", async () => {
    api();
    await openAdd();
    await click("No photo");
    await userEvent.type(nameField(), "Torch");
    const field = nameField();
    window.innerWidth = 800;
    fireEvent(window, new Event("resize"));
    expect(nameField()).toBe(field);
    expect(field.value).toBe("Torch");
  });

  it("an unfinished item never reaches another user", async () => {
    api();
    const view = await openAdd();
    await click("No photo");
    await userEvent.type(nameField(), "Private");
    view.unmount();
    vi.restoreAllMocks();
    api({ "GET /api/me": makeUser({ id: "u2" }) });
    window.history.pushState(null, "", "/items");
    render(<App />);
    await waitFor(() => expect(getItemDraft()).toMatchObject({ userId: "u2", draft: null }));
  });
});

describe("phone Add page: photos", () => {
  it("can be made the main one, turned and removed; five at most", async () => {
    api();
    await openAdd();
    give("Gallery", ...["a", "b", "c", "d", "e", "f"].map((name) => photo(`${name}.jpg`)));
    await screen.findByLabelText("Name");
    const names = () => getItemDraft().draft!.photos.map((row) => row.file.name[0]).join("");
    expect(names()).toBe("abcde");
    expect(screen.queryByRole("button", { name: "Add photo" })).toBeNull();

    await click("Open photo 2");
    expect(await screen.findByText("2 / 5")).toBeTruthy();
    await click("Make main");
    expect(names()).toBe("bacde");
    expect(screen.getByText("1 / 5")).toBeTruthy();
    await click("Rotate");
    await waitFor(() => expect(getItemDraft().draft!.photos[0].file.size).toBe("turned".length));
    await click("Remove");
    expect(names()).toBe("acde");
    await click("Close photo");
    await sheetClosed("Photo");
    expect(button("Add photo")).toBeTruthy();
  });
});

describe("phone Add page: tags", () => {
  const MANY = Array.from({ length: 12 }, (_, i) => makeTag(`m${i}`, `Tag ${String.fromCharCode(97 + i)}`, { item_count: i }));

  it("a long list has the often used ones first, can be searched, and can make a new tag", async () => {
    const mock = api({ "POST /api/tags": makeTag("new", "Zebra") }, { tags: MANY });
    await openAdd();
    await click("No photo");
    await click("Add tags");
    const sheet = await screen.findByRole("dialog", { name: "Tags" });
    const often = within(sheet).getByRole("region", { name: "Often used" });
    expect(within(often).getAllByRole("button").map((row) => row.textContent)).toEqual(["Tag l", "Tag k", "Tag j", "Tag i", "Tag h"]);
    await userEvent.click(within(often).getByRole("button", { name: "Tag k" }));
    expect(within(often).getByRole("button", { name: "Tag k" }).getAttribute("aria-pressed")).toBe("true");

    const search = within(sheet).getByLabelText("Find or create a tag");
    await userEvent.type(search, "tag a");
    expect(within(sheet).queryByText(/Create/)).toBeNull();
    await userEvent.clear(search);
    await userEvent.type(search, "Zebra");
    await userEvent.click(within(sheet).getByRole("button", { name: "Create “Zebra”" }));
    await waitFor(() => expect(getItemDraft().tagIds).toEqual(["m10", "new"]));
    expect(mock.find("POST", "/api/tags")[0].body).toEqual({ name: "Zebra" });
    await click("Done");
    await sheetClosed("Tags");
    expect(button("Remove tag Zebra")).toBeTruthy();
    await click("Remove tag Tag k");
    expect(getItemDraft().tagIds).toEqual(["new"]);
  });

  it("the first visit is a new run, also when the page is opened by its address; coming back is not", () => {
    claimItemDraft("u1"); // the app does this before the page's own code has loaded
    expect(openItemDraft("u1", true)).toBe(true);
    setRunTags(["t1"]);
    expect(openItemDraft("u1", true)).toBe(false);
    expect(getItemDraft().tagIds).toEqual(["t1"]);
    expect(openItemDraft("u1", false)).toBe(true);
    expect(getItemDraft().tagIds).toEqual([]);
  });

  it("tags are not kept for the next visit, the location is", async () => {
    api({ "GET /api/me": makeUser({ preferred_add_tag_ids: ["t2"], preferred_add_location_id: "l2" }) });
    window.history.pushState(null, "", "/add");
    render(<App />);
    expect(await screen.findByRole("button", { name: "Attic" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Remove tag/ })).toBeNull();
  });
});
