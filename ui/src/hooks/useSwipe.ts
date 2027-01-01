import { useEffect, useRef, useState } from "react";

/** How far a finger must travel sideways, in CSS pixels, to count as a swipe. */
const MIN_DISTANCE = 40;

function isPageZoomed(): boolean {
  return (window.visualViewport?.scale ?? 1) > 1.01;
}

/**
 * Sideways finger swipes on one element: spread the result onto it. A left swipe means "next".
 * Scrolling up and down and pinch zoom stay with the browser. While the page is zoomed in, sideways
 * movement pans the picture, so it is not a swipe.
 */
export function useSwipe({ onPrev, onNext }: { onPrev: () => void; onNext: () => void }) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const [zoomed, setZoomed] = useState(isPageZoomed);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => setZoomed(isPageZoomed());
    viewport.addEventListener("resize", update);
    return () => viewport.removeEventListener("resize", update);
  }, []);

  return {
    // Without this the browser may take a sideways swipe as its own Back or Forward gesture.
    style: { touchAction: zoomed ? "auto" : "pan-y pinch-zoom" } as React.CSSProperties,
    onTouchStart(event: React.TouchEvent) {
      // A second finger makes it a pinch: forget the swipe.
      const touch = event.touches.length === 1 && !isPageZoomed() ? event.touches[0] : null;
      start.current = touch && { x: touch.clientX, y: touch.clientY };
    },
    onTouchEnd(event: React.TouchEvent) {
      const from = start.current;
      start.current = null;
      const touch = event.changedTouches[0];
      if (!from || !touch) return;
      const dx = touch.clientX - from.x;
      const dy = touch.clientY - from.y;
      if (Math.abs(dx) < MIN_DISTANCE || Math.abs(dx) <= Math.abs(dy)) return;
      if (dx < 0) onNext();
      else onPrev();
    },
    onTouchCancel() {
      start.current = null;
    },
  };
}
