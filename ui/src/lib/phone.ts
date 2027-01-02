import { useState } from "react";
import { useNavigate } from "react-router-dom";

/** Phones have their own Add, list and item pages. Decided when a page opens: turning the phone or opening
 *  the keyboard must not swap a page that is in use. */
export function useIsPhone(): boolean {
  return useState(() => window.innerWidth < 768)[0];
}

/** How many of this app's pages are behind the current one. */
function pagesBehind(): number {
  return (window.history.state as { idx?: number } | null)?.idx ?? 0;
}

/** Go back `steps` history entries, or to `fallback` when the app was opened on this page. */
export function useLeave() {
  const navigate = useNavigate();
  return (fallback: string, steps = 1) => {
    if (pagesBehind() >= steps) navigate(-steps);
    else navigate(fallback, { replace: true });
  };
}
