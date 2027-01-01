import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useSwipe } from "../src/hooks/useSwipe";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup() {
  const onPrev = vi.fn();
  const onNext = vi.fn();
  function Box() {
    return <div data-testid="box" {...useSwipe({ onPrev, onNext })} />;
  }
  render(<Box />);
  const box = screen.getByTestId("box");
  const swipe = (dx: number, dy = 0) => {
    fireEvent.touchStart(box, { touches: [{ clientX: 200, clientY: 200 }] });
    fireEvent.touchEnd(box, { touches: [], changedTouches: [{ clientX: 200 + dx, clientY: 200 + dy }] });
  };
  return { onPrev, onNext, box, swipe };
}

describe("useSwipe", () => {
  it("left is next and right is previous", () => {
    const { onPrev, onNext, swipe } = setup();
    swipe(-80, 20);
    expect([onPrev.mock.calls.length, onNext.mock.calls.length]).toEqual([0, 1]);
    swipe(80, -20);
    expect([onPrev.mock.calls.length, onNext.mock.calls.length]).toEqual([1, 1]);
  });

  it("ignores a tap, a small movement and a scroll up or down", () => {
    const { onPrev, onNext, swipe } = setup();
    swipe(0);
    swipe(-20);
    swipe(-60, 150);
    expect(onPrev).not.toHaveBeenCalled();
    expect(onNext).not.toHaveBeenCalled();
  });

  it("ignores a pinch and a touch the browser took over", () => {
    const { onPrev, onNext, box } = setup();
    const a = { clientX: 200, clientY: 200 };
    const end = { touches: [], changedTouches: [{ clientX: 50, clientY: 200 }] };
    fireEvent.touchStart(box, { touches: [a] });
    fireEvent.touchStart(box, { touches: [a, { clientX: 250, clientY: 200 }] });
    fireEvent.touchEnd(box, end);
    fireEvent.touchStart(box, { touches: [a] });
    fireEvent.touchCancel(box);
    fireEvent.touchEnd(box, end);
    expect(onPrev).not.toHaveBeenCalled();
    expect(onNext).not.toHaveBeenCalled();
  });

  it("leaves sideways movement to the browser while the page is zoomed in", () => {
    vi.stubGlobal("visualViewport", Object.assign(new EventTarget(), { scale: 2 }));
    const { onNext, box, swipe } = setup();
    swipe(-80);
    expect(onNext).not.toHaveBeenCalled();
    expect(box.style.touchAction).toBe("auto");
  });
});
