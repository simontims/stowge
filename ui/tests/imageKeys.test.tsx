import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ItemDetailPanel } from "../src/components/ui/ItemDetailPanel";
import type { PartDetail, PartEditForm } from "../src/pages/ItemsPage";
import { makeUser, renderWithUser } from "./testUtils";

afterEach(cleanup);

function images(n: number): PartDetail["images"] {
  return Array.from({ length: n }, (_, i) => ({
    id: `img${i + 1}`,
    thumb_url: `/t${i + 1}.jpg`,
    display_url: `/d${i + 1}.jpg`,
    original_url: null,
    is_primary: i === 0,
  }));
}

const FORM: PartEditForm = { name: "Jabra headset", description: "", location_id: "", status: "draft", quantity: 1 };

function part(n: number): PartDetail {
  return {
    id: "p1", name: "Jabra headset", description: null, tags: [], location_id: null, location: null,
    status: "draft", quantity: 1, created_at: "2026-01-01", updated_at: "2026-01-01", images: images(n),
  };
}

function setup(n: number, extra: { onRotateImage?: (id: string) => void } = {}) {
  const arrowDown = vi.fn();
  window.addEventListener("keydown", (e) => e.key === "ArrowDown" && arrowDown());
  const p = part(n);
  renderWithUser(
    <ItemDetailPanel
      selectedPart={p}
      images={p.images}
      editForm={FORM}
      detailLoading={false}
      detailError=""
      savingDetail={false}
      deletingPartFromModal={false}
      locations={[]}
      hasDirtyChanges={false}
      onEditChange={() => {}}
      onSave={async () => {}}
      onClose={() => {}}
      onConfirmDelete={() => {}}
      {...extra}
    />,
    makeUser(),
    ["/items"],
  );
  return { arrowDown };
}

const shown = () => (document.querySelector("img[alt='Jabra headset']") as HTMLImageElement).getAttribute("src");
const area = () => screen.getByRole("group", { name: "Images of Jabra headset" });

describe("item panel: Left and Right change the picture", () => {
  it("the image area is a labelled carousel and one tab stop when there is more than one image", () => {
    setup(4);
    expect(area().getAttribute("tabindex")).toBe("0");
    expect(area().getAttribute("aria-roledescription")).toBe("carousel");
  });

  it("a single image is not a tab stop and has no carousel", () => {
    setup(1);
    expect(screen.queryByRole("group", { name: /Images of/ })).toBeNull();
  });

  it("ArrowRight and ArrowLeft move between the images and wrap at the ends", () => {
    setup(3);
    expect(shown()).toBe("/d1.jpg");
    fireEvent.keyDown(area(), { key: "ArrowRight" });
    expect(shown()).toBe("/d2.jpg");
    fireEvent.keyDown(area(), { key: "ArrowRight" });
    fireEvent.keyDown(area(), { key: "ArrowRight" });
    expect(shown()).toBe("/d1.jpg"); // wrapped
    fireEvent.keyDown(area(), { key: "ArrowLeft" });
    expect(shown()).toBe("/d3.jpg"); // wrapped back
  });

  it("Home and End jump to the first and last image", () => {
    setup(4);
    fireEvent.keyDown(area(), { key: "End" });
    expect(shown()).toBe("/d4.jpg");
    fireEvent.keyDown(area(), { key: "Home" });
    expect(shown()).toBe("/d1.jpg");
  });

  it("keys pressed on the chevrons and dots work too", async () => {
    setup(3);
    const next = screen.getByRole("button", { name: "Next image" });
    next.focus();
    fireEvent.keyDown(next, { key: "ArrowRight" });
    expect(shown()).toBe("/d2.jpg");
  });

  it("ignores Left and Right with a modifier (Alt+Left is the browser's Back)", () => {
    setup(3);
    fireEvent.keyDown(area(), { key: "ArrowRight", altKey: true });
    fireEvent.keyDown(area(), { key: "ArrowRight", ctrlKey: true });
    fireEvent.keyDown(area(), { key: "ArrowRight", shiftKey: true });
    expect(shown()).toBe("/d1.jpg");
  });

  it("does not take Left and Right from the form fields: the caret keys keep working there", async () => {
    setup(3);
    const name = screen.getByDisplayValue("Jabra headset");
    fireEvent.keyDown(name, { key: "ArrowRight" });
    fireEvent.keyDown(name, { key: "ArrowLeft" });
    expect(shown()).toBe("/d1.jpg");
  });

  it("handled keys do not reach the window, but Up and Down are left alone", () => {
    const { arrowDown } = setup(3);
    const windowKeys = vi.fn();
    window.addEventListener("keydown", (e) => windowKeys(e.key));
    fireEvent.keyDown(area(), { key: "ArrowRight" });
    expect(windowKeys).not.toHaveBeenCalledWith("ArrowRight");
    fireEvent.keyDown(area(), { key: "ArrowDown" });
    expect(arrowDown).toHaveBeenCalled();
    expect(shown()).toBe("/d2.jpg"); // the earlier Right, not Down
  });

  it("announces the new picture to screen readers only after it changes", () => {
    setup(4);
    const live = within(area()).getByRole("status");
    expect(live.textContent).toBe("");
    fireEvent.keyDown(area(), { key: "ArrowRight" });
    expect(live.textContent).toBe("Image 2 of 4");
  });

  it("shows the chevrons, rotate button and an n / total counter on keyboard focus, not only on mouse hover", () => {
    setup(3, { onRotateImage: () => {} });
    for (const name of ["Previous image", "Next image"]) {
      const cls = screen.getByRole("button", { name }).className;
      expect(cls).toContain("group-focus-within:opacity-100");
      expect(cls).toContain("focus-visible:opacity-100");
    }
    expect(screen.getByTitle("Rotate 90° clockwise").className).toContain("group-focus-within:opacity-100");
    expect(area().textContent).toContain("1 / 3");
    expect(area().className).toContain("focus-visible:ring-2");
  });

  it("the buttons still work with the mouse", async () => {
    setup(3);
    await userEvent.click(screen.getByRole("button", { name: "Next image" }));
    expect(shown()).toBe("/d2.jpg");
    await userEvent.click(screen.getByRole("button", { name: "Image 3" }));
    expect(shown()).toBe("/d3.jpg");
  });
});
