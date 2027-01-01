import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../src/App";
import { OFFLINE_EVENT, UNAUTHORIZED_EVENT, apiRequest, setConnectionRecovery } from "../src/lib/api";
import { DEFAULT_HINT, makeUser, mockApi } from "./testUtils";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }), Toaster: () => null }));

const BANNER = /Connection lost/;
const ENDED = /Your session has ended/;
const SIGNED_OUT = /You were signed out, so this did not go through/;

let serverUp = true;
let signedIn = true;

/** Answers while the server is up, and otherwise fails as the browser does without a network. */
function whenUp(value: unknown) {
  return () => {
    if (!serverUp) throw new TypeError("Failed to fetch");
    return value;
  };
}

/** As whenUp, but refused once the session has ended. */
function whenSignedIn(value: unknown) {
  return () => {
    const answer = whenUp(value)();
    return signedIn ? answer : new Response(JSON.stringify({ detail: "Not authenticated" }), { status: 401 });
  };
}

function api(extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /healthz": whenUp({}),
    "GET /api/status": whenUp({ needs_setup: false }),
    "GET /api/me": whenSignedIn(makeUser()),
    "PATCH /api/me": whenSignedIn(makeUser()),
    "GET /api/tags": whenSignedIn([]),
    "GET /api/items": whenSignedIn([]),
    "GET /api/locations": whenSignedIn([]),
    "GET /api/items/bootstrap": whenSignedIn({
      tags: [], hints: [DEFAULT_HINT], locations: [], ai_settings: { default_llm_id: null, configs: [] },
    }),
    "POST /api/items": whenSignedIn({ id: "new1" }),
    ...extra,
  });
}

/** A failed request makes the app check the server at once, instead of at the next 5 second check. */
const checkNow = () => window.dispatchEvent(new Event(OFFLINE_EVENT));

const nameField = () => screen.getByPlaceholderText("Item name") as HTMLInputElement;

async function enterItem(name: string) {
  window.history.pushState(null, "", "/add");
  render(<App />);
  await userEvent.click(await screen.findByRole("button", { name: "Continue manually" }));
  await userEvent.type(nameField(), name);
}

async function signInAs(email: string) {
  const dialog = await screen.findByRole("dialog", { name: "Sign in" });
  await userEvent.type(await within(dialog).findByLabelText("Email"), email);
  await userEvent.type(within(dialog).getByLabelText("Password"), "secret");
  await userEvent.click(within(dialog).getByRole("button", { name: "Sign in" }));
}

beforeEach(() => {
  serverUp = true;
  signedIn = true;
  vi.stubGlobal("EventSource", class { addEventListener() {} removeEventListener() {} close() {} });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.pushState(null, "", "/");
});

describe("losing the server", () => {
  it("keeps the page and what was entered, and Save works after it returns", async () => {
    const mock = api();
    await enterItem("Blue torch");
    const field = nameField();

    serverUp = false;
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(BANNER)).toBeTruthy();
    expect(nameField()).toBe(field); // The same field, not one from a reloaded page.
    expect(field.value).toBe("Blue torch");

    serverUp = true;
    checkNow();
    await waitFor(() => expect(screen.queryByText(BANNER)).toBeNull());
    expect(nameField()).toBe(field);
    expect(field.value).toBe("Blue torch");
    expect(mock.find("POST", "/api/items")).toHaveLength(1); // The failed save was not repeated by itself.

    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mock.find("POST", "/api/items")).toHaveLength(2));
    expect(mock.find("POST", "/api/items")[1].body).toMatchObject({ name: "Blue torch" });
  });

  it("shows nothing when the server answers the check after a failed request", async () => {
    const mock = api();
    await enterItem("Blip");
    const checks = mock.find("GET", "/healthz").length;
    checkNow();
    await waitFor(() => expect(mock.find("GET", "/healthz").length).toBeGreaterThan(checks));
    expect(screen.queryByText(BANNER)).toBeNull();
  });

  it("opening Stowge without a server waits for it instead of asking to sign in", async () => {
    api();
    serverUp = false;
    window.history.pushState(null, "", "/add");
    render(<App />);
    expect(await screen.findByText(BANNER)).toBeTruthy();
    expect(screen.queryByLabelText("Password")).toBeNull();

    serverUp = true;
    checkNow();
    expect(await screen.findByRole("button", { name: "Continue manually" })).toBeTruthy();
  });
});

describe("the session ends", () => {
  it("the same person signs in over the page and carries on", async () => {
    const mock = api({ "POST /api/login": () => { signedIn = true; return makeUser(); } });
    await enterItem("Red drill");
    const field = nameField();

    signedIn = false;
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(ENDED)).toBeTruthy();
    expect(field.closest("[inert]")).toBeTruthy();

    await signInAs("a@example.com");
    await waitFor(() => expect(screen.queryByText(ENDED)).toBeNull());
    expect(nameField()).toBe(field);
    expect(field.value).toBe("Red drill");
    expect(field.closest("[inert]")).toBeNull();
    // The page says what to do now, not the server's "Not authenticated".
    expect(screen.getByText(SIGNED_OUT)).toBeTruthy();
    expect(screen.queryByText("Not authenticated")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mock.find("POST", "/api/items")).toHaveLength(2));
    await waitFor(() => expect(screen.queryByText(SIGNED_OUT)).toBeNull());
  });

  it("a wrong password still shows the server's answer on the sign-in form", async () => {
    api({ "POST /api/login": () => new Response(JSON.stringify({ detail: "Invalid credentials" }), { status: 401 }) });
    await enterItem("Red drill");
    signedIn = false;
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await signInAs("a@example.com");
    const dialog = screen.getByRole("dialog", { name: "Sign in" });
    expect(await within(dialog).findByText("Invalid credentials")).toBeTruthy();
  });

  it("another person gets a fresh start", async () => {
    api({ "POST /api/login": () => { signedIn = true; return makeUser({ id: "u2", email: "b@example.com" }); } });
    await enterItem("Private thing");

    signedIn = false;
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await signInAs("b@example.com");
    await waitFor(() => expect(window.location.pathname).toBe("/items"));
    expect(screen.queryByPlaceholderText("Item name")).toBeNull();
    expect(screen.queryByDisplayValue("Private thing")).toBeNull();
  });
});

describe("requests while a problem passes", () => {
  afterEach(() => setConnectionRecovery(null));

  function recovery() {
    const server = vi.fn(async () => { serverUp = true; });
    const signIn = vi.fn(async () => { signedIn = true; });
    setConnectionRecovery({ server, signIn });
    return { server, signIn };
  }

  it("a GET waits for the server, then answers", async () => {
    const mock = api({ "GET /api/tags": whenSignedIn(["ok"]) });
    const { server } = recovery();
    serverUp = false;
    await expect(apiRequest("/api/tags")).resolves.toEqual(["ok"]);
    expect(server).toHaveBeenCalledTimes(1);
    expect(mock.find("GET", "/api/tags")).toHaveLength(2);
  });

  it("a GET waits for sign-in, then answers", async () => {
    api({ "GET /api/tags": whenSignedIn(["ok"]) });
    const { signIn } = recovery();
    const unauthorized = vi.fn();
    window.addEventListener(UNAUTHORIZED_EVENT, unauthorized, { once: true });
    signedIn = false;
    await expect(apiRequest("/api/tags")).resolves.toEqual(["ok"]);
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });

  it("a GET that keeps failing gives up after three attempts", async () => {
    const mock = api();
    setConnectionRecovery({ server: async () => {}, signIn: async () => {} });
    serverUp = false;
    await expect(apiRequest("/api/tags")).rejects.toThrow("Cannot reach the Stowge server");
    expect(mock.find("GET", "/api/tags")).toHaveLength(3);
  });

  it("a change is never repeated by itself, because the first one may have arrived", async () => {
    const mock = api();
    const { server } = recovery();
    serverUp = false;
    await expect(apiRequest("/api/items", { method: "POST", body: "{}" })).rejects.toThrow("Cannot reach the Stowge server");
    expect(server).not.toHaveBeenCalled();
    expect(mock.find("POST", "/api/items")).toHaveLength(1);
  });
});
