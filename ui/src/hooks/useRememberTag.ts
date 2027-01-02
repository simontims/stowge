import { useEffect, useRef } from "react";
import { useDebounce } from "./useDebounce";
import { apiRequest } from "../lib/api";
import { UNTAGGED } from "../lib/tags";

/** Saves the tag the list was last filtered by: Stowge opens there after the next sign-in. */
export function useRememberTag(tagFilter: string): void {
  // Waits a moment, so that quick changes are one request.
  const tag = useDebounce(tagFilter, 300);
  const saved = useRef<string | null>(null);

  useEffect(() => {
    if (saved.current === null || saved.current === tag) {
      saved.current = tag;
      return;
    }
    saved.current = tag;
    void apiRequest("/api/me", {
      method: "PATCH",
      body: JSON.stringify({ last_open_tag: tag === UNTAGGED ? null : tag || null }),
    }).catch(() => {});
  }, [tag]);
}
