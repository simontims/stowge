import type { Part } from "../pages/ItemsPage";

/** The list as it was last seen, so that Back from an item shows it at once, at the same place. */
interface SeenList {
  key: string;
  parts: Part[];
  scrollTop: number;
}

let seen: SeenList | null = null;

export function rememberList(list: SeenList | null): void {
  seen = list;
}

export function recallList(key: string): SeenList | null {
  return seen?.key === key ? seen : null;
}

/** After a delete: the list must not show the item, not even for a moment. */
export function forgetListedItem(id: string): void {
  if (seen) seen = { ...seen, parts: seen.parts.filter((part) => part.id !== id) };
}
