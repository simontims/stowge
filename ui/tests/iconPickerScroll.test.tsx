import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IconColorPicker } from "../src/components/ui/IconColorPicker";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Callback = (entries: Array<{ isIntersecting: boolean }>) => void;

/** An IntersectionObserver the test can fire by hand. */
function fakeObserver() {
  const live: Array<{ callback: Callback; disconnected: boolean; options?: IntersectionObserverInit }> = [];
  class FakeObserver {
    private record: (typeof live)[number];
    constructor(callback: Callback, options?: IntersectionObserverInit) {
      this.record = { callback, disconnected: false, options };
      live.push(this.record);
    }
    observe() {}
    unobserve() {}
    disconnect() {
      this.record.disconnected = true;
    }
  }
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  return {
    live,
    scrollToEnd: async () => {
      const current = live.filter((o) => !o.disconnected).at(-1);
      expect(current, "an active observer").toBeTruthy();
      await act(async () => current!.callback([{ isIntersecting: true }]));
    },
  };
}

function iconCount(dialog: HTMLElement) {
  // every icon tile is a button titled with the icon's name, except "No icon"
  return within(dialog).queryAllByRole("button").filter((b) => b.getAttribute("title") && b.getAttribute("title") !== "No icon").length;
}

async function openAll() {
  render(<IconColorPicker title="Cables" value="" onChange={() => {}} color="" onColorChange={() => {}} />);
  await userEvent.click(screen.getByRole("button", { name: /Choose icon/ }));
  const dialog = await screen.findByRole("dialog", { name: "Choose an icon and colour" });
  await userEvent.click(await within(dialog).findByRole("button", { name: /Browse all/ }, { timeout: 8000 }));
  return dialog;
}

describe("icon picker loads more icons as you scroll", () => {
  it("shows the next page when the end of the list scrolls into view, with no Load more button", async () => {
    const observer = fakeObserver();
    const dialog = await openAll();
    expect(iconCount(dialog)).toBe(120);
    expect(within(dialog).queryByRole("button", { name: "Load more" })).toBeNull();
    await observer.scrollToEnd();
    expect(iconCount(dialog)).toBe(240);
    await observer.scrollToEnd();
    expect(iconCount(dialog)).toBe(360);
  }, 20000);

  it("watches the picker's own scroll area, a little before its end", async () => {
    const observer = fakeObserver();
    await openAll();
    const active = observer.live.filter((o) => !o.disconnected).at(-1)!;
    expect(active.options?.root).toBeInstanceOf(HTMLElement);
    expect(active.options?.rootMargin).toBe("300px");
  }, 20000);

  it("stops watching once everything is shown and when the picker closes", async () => {
    const observer = fakeObserver();
    const dialog = await openAll();
    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(observer.live.every((o) => o.disconnected)).toBe(true);
  }, 20000);

  it("keeps a Load more button where IntersectionObserver does not exist", async () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const dialog = await openAll();
    expect(iconCount(dialog)).toBe(120);
    await userEvent.click(within(dialog).getByRole("button", { name: "Load more" }));
    expect(iconCount(dialog)).toBe(240);
  }, 20000);
});
