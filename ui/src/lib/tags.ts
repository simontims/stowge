import { apiGetShared, apiRequest } from "./api";
import { UNTAGGED, buildShortcutFilterParams, normalizeShortcutFilter, type ShortcutFilter } from "./shortcutFilters";
import type { AiHint, CurrentUser, ItemTag, Tag } from "./types";

export { UNTAGGED };

export interface TagInput {
  name: string;
  icon?: string | null;
  color?: string | null;
  description?: string | null;
}

export function listTags(): Promise<Tag[]> {
  return apiGetShared<Tag[]>("/api/tags");
}

export function createTag(input: TagInput): Promise<Tag> {
  return apiRequest<Tag>("/api/tags", { method: "POST", body: JSON.stringify(input) });
}

export function updateTag(id: string, input: TagInput): Promise<Tag> {
  return apiRequest<Tag>(`/api/tags/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function deleteTag(id: string): Promise<{ ok: boolean; items_untagged: number }> {
  return apiRequest(`/api/tags/${id}`, { method: "DELETE" });
}

export function listHints(): Promise<AiHint[]> {
  return apiRequest<AiHint[]>("/api/hints");
}

export function createHint(input: { name: string; text: string }): Promise<AiHint> {
  return apiRequest<AiHint>("/api/hints", { method: "POST", body: JSON.stringify(input) });
}

/** The Default hint only accepts `text`; the API rejects anything else. */
export function updateHint(id: string, input: { name?: string; text: string }): Promise<AiHint> {
  return apiRequest<AiHint>(`/api/hints/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function deleteHint(id: string): Promise<{ ok: boolean }> {
  return apiRequest(`/api/hints/${id}`, { method: "DELETE" });
}

export function compareTagNames(a: { name: string }, b: { name: string }): number {
  return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
}

/** The hint the Add screen starts on: the user's saved one if it still exists, else the Default. */
export function resolveHintId(hints: readonly AiHint[], preferredId: string | null | undefined): string {
  if (preferredId && hints.some((hint) => hint.id === preferredId)) return preferredId;
  return hints.find((hint) => hint.is_default)?.id ?? "";
}

/** The sticky tag ids that still exist (a deleted tag is dropped by the server, but be safe). */
export function validTagIds(tags: readonly Pick<Tag, "id">[], ids: readonly string[] | undefined): string[] {
  const known = new Set(tags.map((tag) => tag.id));
  return (ids ?? []).filter((id) => known.has(id));
}

export function toItemTags(tags: readonly Tag[], ids: readonly string[]): ItemTag[] {
  return ids
    .map((id) => tags.find((tag) => tag.id === id))
    .filter((tag): tag is Tag => Boolean(tag))
    .map(({ id, name, icon, color }) => ({ id, name, icon, color }));
}

function newFilterId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `sc-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** True for a filter that shows a tag's items and nothing narrower (no text, status, place or quantity).
 *  Only such a filter is "the tag's filter" for the pin button on the Tags page. */
export function isPlainTagFilter(filter: ShortcutFilter, tag: Pick<Tag, "id" | "name">): boolean {
  return filter.tag_id === tag.id && [...buildShortcutFilterParams(filter, [tag]).keys()].every((key) => key === "tag");
}

export function isTagInMenu(filters: readonly ShortcutFilter[], tag: Pick<Tag, "id" | "name">): boolean {
  return filters.some((row) => row.pinned && isPlainTagFilter(row, tag));
}

/** The filter list with the tag's filter in or out of the menu. Taking it out only unpins it, so a renamed
 *  or reordered filter is not lost, and pinning again brings the same one back. Returns null when nothing changes. */
export function withTagInMenu(filters: readonly ShortcutFilter[], tag: Tag, inMenu: boolean): ShortcutFilter[] | null {
  if (isTagInMenu(filters, tag) === inMenu) return null;
  if (!inMenu) return filters.map((row) => (isPlainTagFilter(row, tag) ? { ...row, pinned: false } : row));
  const existing = filters.find((row) => isPlainTagFilter(row, tag));
  if (existing) return filters.map((row) => (row === existing ? { ...row, pinned: true } : row));
  const row = normalizeShortcutFilter({
    id: newFilterId(),
    name: tag.name,
    tag_id: tag.id,
    icon: tag.icon,
    color: tag.color,
    pinned: true,
  });
  return [...filters, row];
}

/** Pin the tag's filter to the user's menu, or take it out. Starts from the saved list, not the one on screen. */
export async function setTagInMenu(tag: Tag, inMenu: boolean): Promise<void> {
  const me = await apiRequest<CurrentUser>("/api/me");
  const current = (me.shortcut_filters || []).map((row) => normalizeShortcutFilter(row));
  const next = withTagInMenu(current, tag, inMenu);
  if (!next) return;
  await apiRequest<CurrentUser>("/api/me", { method: "PATCH", body: JSON.stringify({ shortcut_filters: next }) });
}
