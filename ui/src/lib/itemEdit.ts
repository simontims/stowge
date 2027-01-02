import { apiRequest } from "./api";
import type { ItemTag } from "./types";

/** What the edit pages (phone and wide) load, change and save. */

export interface ItemImage {
  id: string;
  thumb_url: string;
  display_url: string;
  original_url: string | null;
  is_primary: boolean;
}

/** A photo in the form. Nothing happens to the saved one before Save. */
export interface DraftImage extends ItemImage {
  is_local?: boolean;
  local_file?: File;
  rotation?: number; // 0, 90, 180, 270
}

export interface ContentsEntry {
  id: string;
  name: string;
  quantity: number;
  note: string | null;
}

export interface ItemDetail {
  id: string;
  is_deleted: boolean;
  name: string;
  description: string | null;
  tags: ItemTag[];
  location_id: string | null;
  location: string | null;
  status: string;
  quantity: number;
  created_at: string;
  updated_at: string;
  images: ItemImage[];
  contents: ContentsEntry[];
}

export interface EditForm {
  name: string;
  description: string;
  tag_ids: string[];
  location_id: string;
  status: "draft" | "confirmed";
  quantity: number;
  contents: ContentsEntry[];
}

export interface AiCandidate {
  name?: string;
  description?: string;
  confidence?: number;
  unknown?: boolean;
  evidence?: string;
}

export function toEditForm(item: ItemDetail): EditForm {
  return {
    name: item.name ?? "",
    description: item.description ?? "",
    tag_ids: (item.tags ?? []).map((tag) => tag.id),
    location_id: item.location_id ?? "",
    status: item.status === "confirmed" ? "confirmed" : "draft",
    quantity: item.quantity ?? 1,
    contents: (item.contents ?? []).map((entry) => ({
      id: entry.id,
      name: (entry.name || "").trim(),
      quantity: Math.max(1, Number.isFinite(entry.quantity) ? entry.quantity : 1),
      note: entry.note ?? null,
    })),
  };
}

/** The main photo first, as the phone pages show them. */
export function mainPhotoFirst<T extends { is_primary: boolean }>(images: T[]): T[] {
  return [...images].sort((a, b) => Number(b.is_primary) - Number(a.is_primary));
}

export function isSameForm(a: EditForm, b: EditForm): boolean {
  return (
    a.name.trim() === b.name.trim() &&
    a.description.trim() === b.description.trim() &&
    [...a.tag_ids].sort().join(",") === [...b.tag_ids].sort().join(",") &&
    a.location_id === b.location_id &&
    a.status === b.status &&
    a.quantity === b.quantity &&
    JSON.stringify(a.contents) === JSON.stringify(b.contents)
  );
}

let localIds = 0;
/** An id for something that is not saved yet. */
export function newLocalId(): string {
  localIds += 1;
  return `local-${Date.now()}-${localIds}`;
}

/** Photos just taken or chosen. Each holds an object URL, which its page must revoke. */
export function toDraftImages(files: File[]): DraftImage[] {
  return files.map((file) => {
    const url = URL.createObjectURL(file);
    return { id: newLocalId(), thumb_url: url, display_url: url, original_url: null, is_primary: false, is_local: true, local_file: file };
  });
}

export async function saveItemForm(itemId: string, form: EditForm): Promise<void> {
  await apiRequest(`/api/items/${itemId}`, {
    method: "PATCH",
    body: JSON.stringify({
      name: form.name.trim(),
      description: form.description.trim() || null,
      tag_ids: form.tag_ids,
      location_id: form.location_id || null,
      status: form.status,
      quantity: form.quantity,
      contents: form.contents.map((entry) => ({
        name: entry.name.trim(),
        quantity: Math.max(1, Number.isFinite(entry.quantity) ? entry.quantity : 1),
        note: (entry.note || "").trim() || null,
      })),
    }),
  });
}

const UPLOAD_CHUNK = 5;

/** Turned in the browser, because the server never saw the photo unturned. */
async function turnedFile(image: DraftImage): Promise<File> {
  let file = image.local_file!;
  if (!image.rotation) return file;
  const { rotateImage } = await import("./rotateImage");
  for (let turned = 0; turned < image.rotation; turned += 90) file = await rotateImage(file);
  return file;
}

/** Save the photo changes, one request at a time. `onStep` gets what is still to do after each, so that
 *  trying again after a failure does not turn or upload a photo twice. */
export async function saveItemImages(
  itemId: string,
  images: DraftImage[],
  initialImages: ItemImage[],
  onStep: (images: DraftImage[], initialImages: ItemImage[]) => void,
): Promise<void> {
  let current = images;
  let saved = initialImages;
  const step = () => onStep(current, saved);

  for (const image of current.filter((row) => !row.is_local && row.rotation)) {
    await apiRequest(`/api/images/${image.id}/rotate?direction=cw&degrees=${image.rotation}`, { method: "POST" });
    current = current.map((row) => (row.id === image.id ? { ...row, rotation: 0 } : row));
    step();
  }

  const local = current.filter((row) => row.is_local && row.local_file);
  for (let index = 0; index < local.length; index += UPLOAD_CHUNK) {
    const chunk = local.slice(index, index + UPLOAD_CHUNK);
    const body = new FormData();
    for (const [position, image] of chunk.entries()) {
      body.append("images", await turnedFile(image), image.local_file!.name || `photo${position + 1}`);
    }
    const { images: uploaded = [] } = await apiRequest<{ images?: ItemImage[] }>(`/api/items/${itemId}/images`, { method: "POST", body });
    const persisted = new Map(chunk.map((image, position) => [image.id, uploaded[position]]));
    current = current.map((row) => {
      const stored = persisted.get(row.id);
      return stored ? { ...stored, is_primary: row.is_primary } : row;
    });
    saved = [...saved, ...uploaded];
    step();
  }

  for (const image of saved.filter((row) => !current.some((kept) => kept.id === row.id))) {
    await apiRequest(`/api/images/${image.id}`, { method: "DELETE" });
    saved = saved.filter((row) => row !== image);
    step();
  }

  // Uploading and deleting can change which photo is the main one, so look before setting it.
  const main = current.find((row) => row.is_primary);
  if (!main) return;
  const stored = (await apiRequest<ItemDetail>(`/api/items/${itemId}`)).images;
  if (stored.some((row) => row.id === main.id && !row.is_primary)) {
    await apiRequest(`/api/images/${main.id}/set-primary`, { method: "POST" });
  }
}
