import { useCallback, useRef } from "react";
import { apiRequest } from "../lib/api";
import { useCurrentUser, useSetCurrentUser } from "../lib/UserContext";
import type { CurrentUser } from "../lib/types";

/** Saves fields of the user's profile in the background. Returns the save function. A failed save is
 *  ignored: a remembered choice is never worth stopping the user for. */
export function useSavePreferences() {
  const currentUser = useCurrentUser();
  const setCurrentUser = useSetCurrentUser();
  // Debounced saves finish after the render that scheduled them; merge into the latest user.
  const userRef = useRef(currentUser);
  userRef.current = currentUser;
  const setUserRef = useRef(setCurrentUser);
  setUserRef.current = setCurrentUser;

  return useCallback(async (body: Partial<CurrentUser>) => {
    try {
      const saved = await apiRequest<CurrentUser>("/api/me", { method: "PATCH", body: JSON.stringify(body) });
      // Keep UserContext in step with what was saved, so leaving Add and coming back starts from the
      // latest choices. Only the keys this request sent: a late answer must not roll other fields back.
      const fromSaved = (saved && saved.id === userRef.current.id ? saved : {}) as Record<string, unknown>;
      const mine = Object.fromEntries(Object.entries(body).map(([key, value]) => [key, key in fromSaved ? fromSaved[key] : value]));
      const merged = { ...userRef.current, ...mine } as CurrentUser;
      userRef.current = merged; // two saves can finish before the next render
      setUserRef.current(merged);
    } catch {
      // Best effort.
    }
  }, []);
}
