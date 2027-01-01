import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { discardStoredImages, MAX_PHOTOS, type IdentifyCandidate, type IdentifyResponse, type LlmOption, type StoreImagesResponse } from "./addItem";
import { apiRequest } from "./api";
import { resizeImage } from "./resizeImage";

/**
 * The item being added on a phone. It lives outside the page, so going to another page and back does
 * not lose it, and "Save + add another" can finish saving while the camera is open. It is kept in memory
 * only, for one user at a time.
 */

/** How the item was started. "Save + add another" starts the next one the same way. */
export type DraftSource = "camera" | "gallery" | "none";

export interface DraftPhoto {
  id: number;
  file: File;
  url: string;
}

interface DraftAi {
  status: "idle" | "busy" | "done" | "failed";
  /** The photos and hint of the last request, to know when asking again could give another answer. */
  sentFor: string;
  error: string;
  response: IdentifyResponse | null;
  /** The suggestion in use, or null while the user's own name is. */
  chosen: number | null;
}

export interface ItemDraft {
  key: number;
  source: DraftSource;
  photos: DraftPhoto[];
  name: string;
  /** True once the user has typed a name: the AI then only offers its own. */
  nameTyped: boolean;
  description: string;
  /** The description the AI wrote. While the field still holds it, a new answer may replace it. */
  aiDescription: string;
  quantity: number;
  status: "draft" | "confirmed";
  ai: DraftAi;
  saving: boolean;
  saveError: string;
}

/** An item that "Save + add another" is saving, or could not save. */
export interface PendingSave {
  draft: ItemDraft;
  tagIds: string[];
  locationId: string;
  failed: boolean;
}

export interface ItemDraftState {
  userId: string;
  draft: ItemDraft | null;
  pending: PendingSave[];
  /** The last item added, until the user dismisses it or the next item has a photo. */
  added: { id: string; name: string } | null;
  /** Tags for every item in this run. */
  tagIds: string[];
  /** False until the Add page has been opened once by this user. */
  started: boolean;
}

const emptyState = (userId = ""): ItemDraftState => ({ userId, draft: null, pending: [], added: null, tagIds: [], started: false });

let state = emptyState();
let nextKey = 1;
let pageOpen = false;
let identifyAbort: AbortController | null = null;
const listeners = new Set<() => void>();

function set(patch: Partial<ItemDraftState>) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

function patchDraft(key: number, patch: Partial<ItemDraft>) {
  if (state.draft?.key === key) set({ draft: { ...state.draft, ...patch } });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const revoke = (photos: DraftPhoto[]) => photos.forEach((photo) => URL.revokeObjectURL(photo.url));

export function getItemDraft(): ItemDraftState {
  return state;
}

export function useItemDraft(): ItemDraftState {
  return useSyncExternalStore(subscribe, getItemDraft);
}

export function draftHasContent(draft: ItemDraft | null): draft is ItemDraft {
  return Boolean(draft && (draft.photos.length > 0 || draft.name.trim() || draft.description.trim()));
}

/** True while closing or refreshing the tab would lose something. */
export function useUnsavedItemDraft(): boolean {
  const { draft, pending } = useItemDraft();
  return draftHasContent(draft) || pending.length > 0;
}

/** Forget everything, for example when someone else signs in. */
export function resetItemDraft(userId = ""): void {
  identifyAbort?.abort();
  identifyAbort = null;
  if (state.draft) {
    revoke(state.draft.photos);
    discardStoredImages(state.draft.ai.response?.stored_images);
  }
  state.pending.forEach((row) => revoke(row.draft.photos));
  state = emptyState(userId);
  listeners.forEach((listener) => listener());
}

/** Drop what another user left behind. */
export function claimItemDraft(userId: string): void {
  if (state.userId !== userId) resetItemDraft(userId);
}

/** The Add page opened. `resume` is for coming back to it, for example from the item just added.
 *  Otherwise a new run starts without tags. Returns true for a new run. Unfinished items always stay. */
export function openItemDraft(userId: string, resume: boolean): boolean {
  claimItemDraft(userId);
  if (state.started && (resume || draftHasContent(state.draft) || state.pending.length > 0)) return false;
  set({ tagIds: [], added: null, started: true });
  return true;
}

/** While the page is open it shows what could not be saved; otherwise a message has to. */
export function setAddPageOpen(open: boolean): void {
  pageOpen = open;
}

export function isAddPageOpen(): boolean {
  return pageOpen;
}

export function setRunTags(tagIds: string[]): void {
  set({ tagIds });
}

export function dismissAdded(): void {
  set({ added: null });
}

function newDraft(source: DraftSource): ItemDraft {
  return {
    key: nextKey++,
    source,
    photos: [],
    name: "",
    nameTyped: false,
    description: "",
    aiDescription: "",
    quantity: 1,
    status: "draft",
    ai: { status: "idle", sentFor: "", error: "", response: null, chosen: null },
    saving: false,
    saveError: "",
  };
}

export function startDraft(source: DraftSource): void {
  set({ draft: newDraft(source) });
}

export function addDraftPhotos(files: File[], source: DraftSource): void {
  if (files.length === 0) return;
  const draft = state.draft ?? newDraft(source);
  const photos = files
    .slice(0, MAX_PHOTOS - draft.photos.length)
    .map((file) => ({ id: nextKey++, file, url: URL.createObjectURL(file) }));
  set({
    draft: { ...draft, source: draft.photos.length === 0 ? source : draft.source, photos: [...draft.photos, ...photos] },
    added: null,
  });
}

export function removeDraftPhoto(id: number): void {
  const draft = state.draft;
  if (!draft) return;
  revoke(draft.photos.filter((photo) => photo.id === id));
  set({ draft: { ...draft, photos: draft.photos.filter((photo) => photo.id !== id) } });
}

/** The first photo is the item's main one. */
export function moveDraftPhotoFirst(id: number): void {
  const draft = state.draft;
  const photo = draft?.photos.find((row) => row.id === id);
  if (!draft || !photo) return;
  set({ draft: { ...draft, photos: [photo, ...draft.photos.filter((row) => row !== photo)] } });
}

export async function rotateDraftPhoto(id: number): Promise<void> {
  const photo = state.draft?.photos.find((row) => row.id === id);
  if (!photo) return;
  const { rotateImage } = await import("./rotateImage");
  const file = await rotateImage(photo.file);
  const draft = state.draft;
  // The photo may have been removed, saved or turned again meanwhile.
  if (!draft?.photos.includes(photo)) return;
  URL.revokeObjectURL(photo.url);
  const turned = { id: nextKey++, file, url: URL.createObjectURL(file) };
  set({ draft: { ...draft, photos: draft.photos.map((row) => (row === photo ? turned : row)) } });
}

export function setDraftName(name: string): void {
  const draft = state.draft;
  if (!draft) return;
  const nameTyped = name.trim() !== "";
  set({ draft: { ...draft, name, nameTyped, saveError: "", ai: { ...draft.ai, chosen: null } } });
}

export function updateDraft(patch: Partial<Pick<ItemDraft, "description" | "quantity" | "status" | "saveError">>): void {
  if (state.draft) set({ draft: { ...state.draft, ...patch } });
}

/* ---- AI ---- */

const identifyKey = (draft: ItemDraft, hintId: string) => `${draft.photos.map((photo) => photo.id).sort().join(",")}|${hintId}`;

/** True when asking the AI could give a new answer: not asked yet, failed, or other photos or hint. */
export function canIdentify(draft: ItemDraft, hintId: string): boolean {
  if (draft.photos.length === 0 || draft.ai.status === "busy") return false;
  return draft.ai.status !== "done" || draft.ai.sentFor !== identifyKey(draft, hintId);
}

/** The AI's other suggestions, with their place in its answer. */
export function otherSuggestions(draft: ItemDraft): Array<{ index: number; name: string }> {
  return (draft.ai.response?.ai?.candidates ?? [])
    .map((candidate, index) => ({ index, name: candidate.name?.trim() ?? "" }))
    .filter((row) => row.name && row.index !== draft.ai.chosen && row.name !== draft.name.trim());
}

function withSuggestion(draft: ItemDraft, candidate: IdentifyCandidate | undefined, useName: boolean): Partial<ItemDraft> {
  const patch: Partial<ItemDraft> = {};
  if (useName && candidate?.name) patch.name = candidate.name;
  if (!draft.description.trim() || draft.description === draft.aiDescription) {
    patch.description = patch.aiDescription = candidate?.description ?? "";
  }
  return patch;
}

export function pickSuggestion(index: number): void {
  const draft = state.draft;
  const candidate = draft?.ai.response?.ai?.candidates?.[index];
  if (!draft || !candidate) return;
  set({ draft: { ...draft, ...withSuggestion(draft, candidate, true), nameTyped: false, saveError: "", ai: { ...draft.ai, chosen: index } } });
}

export async function identifyDraft(llm: LlmOption, hintId: string): Promise<void> {
  const draft = state.draft;
  if (!draft || !canIdentify(draft, hintId)) return;
  const abort = new AbortController();
  identifyAbort = abort;
  const sentFor = identifyKey(draft, hintId);
  const previous = draft.ai.response;
  patchDraft(draft.key, { ai: { ...draft.ai, status: "busy", sentFor, error: "" } });

  try {
    const quality = Math.max(1, Math.min(100, llm.ai_quality ?? 85)) / 100;
    const files = await Promise.all(draft.photos.map((photo) => resizeImage(photo.file, llm.ai_max_edge ?? 1600, quality)));
    const body = new FormData();
    files.forEach((file, index) => body.append("images", file, `photo${index + 1}.jpg`));
    const query = new URLSearchParams({ mode: "three", llm_id: llm.id });
    if (hintId) query.set("hint_id", hintId);
    const response = await apiRequest<IdentifyResponse>(`/api/identify?${query}`, { method: "POST", body, signal: abort.signal });

    const current = state.draft;
    if (abort.signal.aborted || current?.key !== draft.key) {
      discardStoredImages(response.stored_images); // Nobody waits for this answer any more.
      return;
    }
    discardStoredImages(previous?.stored_images);
    const first = response.ai?.candidates?.[0];
    if (!first?.name) {
      discardStoredImages(response.stored_images);
      patchDraft(draft.key, { ai: { status: "failed", sentFor, error: "", response: null, chosen: null } });
      return;
    }
    patchDraft(draft.key, {
      ...withSuggestion(current, first, !current.nameTyped),
      ...(current.nameTyped ? {} : { saveError: "" }),
      ai: { status: "done", sentFor, error: "", response, chosen: current.nameTyped ? null : 0 },
    });
  } catch (err) {
    if (abort.signal.aborted || state.draft?.key !== draft.key) return;
    patchDraft(draft.key, { ai: { ...state.draft.ai, status: "failed", error: (err as Error).message || "" } });
  } finally {
    if (identifyAbort === abort) identifyAbort = null;
  }
}

/* ---- Saving ---- */

async function createItem({ draft, tagIds, locationId }: Omit<PendingSave, "failed">): Promise<{ id: string; name: string }> {
  const name = draft.name.trim();
  const answer = draft.ai.response;
  const candidates = answer?.ai?.candidates ?? [];
  let storedImages: Array<Record<string, unknown>> = [];
  try {
    if (draft.photos.length > 0) {
      // Upload the originals: the server applies its own image settings.
      const body = new FormData();
      draft.photos.forEach(({ file }, index) => body.append("images", file, file.name || `photo${index + 1}`));
      storedImages = (await apiRequest<StoreImagesResponse>("/api/images/store", { method: "POST", body })).stored_images ?? [];
    }
    const { id } = await apiRequest<{ id: string }>("/api/items", {
      method: "POST",
      body: JSON.stringify({
        name,
        description: draft.description,
        tag_ids: tagIds,
        status: draft.status,
        quantity: draft.quantity,
        ai_primary: answer?.ai ?? null,
        ai_alternatives: candidates.length > 1 ? { candidates: candidates.slice(1) } : null,
        ai_chosen_index: draft.ai.chosen,
        location_id: locationId || null,
        stored_images: storedImages,
      }),
    });
    revoke(draft.photos);
    discardStoredImages(answer?.stored_images); // The copies made for the AI; the item has its own.
    return { id, name };
  } catch (err) {
    discardStoredImages(storedImages);
    throw err;
  }
}

function notSavedToast(draft: ItemDraft) {
  toast.error(`“${draft.name.trim()}” was not saved`, { description: "Open Add item to try again.", duration: Infinity });
}

/** The draft without a running AI request, for when nobody will wait for the answer. */
const settled = (draft: ItemDraft): ItemDraft =>
  draft.ai.status === "busy" ? { ...draft, ai: { ...draft.ai, status: "idle" } } : draft;

/** Save and stay until it is done. Returns the new item, or null after showing why it failed. */
export async function saveDraft(locationId: string): Promise<{ id: string; name: string } | null> {
  const draft = state.draft;
  if (!draft || draft.saving) return null;
  identifyAbort?.abort();
  patchDraft(draft.key, { saving: true, saveError: "", ai: settled(draft).ai });
  try {
    const item = await createItem({ draft, tagIds: state.tagIds, locationId });
    if (state.draft?.key === draft.key) set({ draft: null, added: null });
    return item;
  } catch (err) {
    patchDraft(draft.key, { saving: false, saveError: (err as Error).message || "Save failed." });
    if (!pageOpen) notSavedToast(draft);
    return null;
  }
}

async function runPending(row: PendingSave): Promise<void> {
  const key = row.draft.key;
  const without = () => state.pending.filter((other) => other.draft.key !== key);
  try {
    const added = await createItem(row);
    if (state.pending.some((other) => other.draft.key === key)) {
      set({ pending: without(), added: state.draft?.photos.length ? null : added });
    }
  } catch {
    if (!state.pending.some((other) => other.draft.key === key)) return;
    set({ pending: state.pending.map((other) => (other.draft.key === key ? { ...other, failed: true } : other)) });
    if (!pageOpen) notSavedToast(row.draft);
  }
}

/** Save in the background and make room for the next item at once. */
export function saveDraftAndNext(locationId: string): void {
  const draft = state.draft;
  if (!draft || draft.saving) return;
  identifyAbort?.abort();
  const next = draft.photos.length === 0 ? newDraft("none") : null;
  const row = { draft: settled(draft), tagIds: state.tagIds, locationId, failed: false };
  set({ draft: next, pending: [...state.pending, row] });
  void runPending(row);
}

/** Only when the user asks: the first try may have reached the server. */
export function retryPending(key: number): void {
  const row = state.pending.find((other) => other.draft.key === key && other.failed);
  if (!row) return;
  const again = { ...row, failed: false };
  set({ pending: state.pending.map((other) => (other === row ? again : other)) });
  void runPending(again);
}

/** Take a failed item back into the form, when nothing else is being filled in. */
export function reopenPending(key: number): PendingSave | null {
  const row = state.pending.find((other) => other.draft.key === key && other.failed);
  if (!row || draftHasContent(state.draft)) return null;
  set({ draft: row.draft, tagIds: row.tagIds, pending: state.pending.filter((other) => other !== row) });
  return row;
}

/** Remove the unfinished item. `undo` brings it back and says if it could; `forget` ends that chance. */
export function discardDraft(): { undo: () => boolean; forget: () => void } {
  const draft = state.draft && settled(state.draft);
  const userId = state.userId;
  let open = draft !== null;
  identifyAbort?.abort();
  set({ draft: null });
  return {
    undo() {
      if (!open || state.userId !== userId || draftHasContent(state.draft)) return false;
      open = false;
      set({ draft });
      return true;
    },
    forget() {
      if (!open || !draft) return;
      open = false;
      revoke(draft.photos);
      discardStoredImages(draft.ai.response?.stored_images);
    },
  };
}
