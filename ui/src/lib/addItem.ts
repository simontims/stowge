import { apiRequest } from "./api";
import type { AiHint, LocationOption, Tag } from "./types";

/** What the Add pages (phone and desktop) send and receive. */

export const MAX_PHOTOS = 5;

export interface IdentifyCandidate {
  name?: string;
  description?: string;
  evidence?: string;
  confidence?: number;
  unknown?: boolean;
}

export interface IdentifyResponse {
  llm?: {
    id?: string;
    name?: string;
    provider?: string;
    model?: string;
  };
  ai?: {
    candidates?: IdentifyCandidate[];
  };
  stored_images?: Array<Record<string, unknown>>;
}

export interface StoreImagesResponse {
  stored_images?: Array<Record<string, unknown>>;
}

export interface DiscardImagesResponse {
  requested: number;
  deleted: number;
  skipped_linked: number;
}

export interface LlmOption {
  id: string;
  name: string;
  provider: string;
  model: string;
  is_default: boolean;
  ai_max_edge: number;
  ai_quality: number;
}

export interface AiSettingsResponse {
  default_llm_id: string | null;
  configs: LlmOption[];
}

export interface AddPageBootstrapResponse {
  tags: Tag[];
  hints: AiHint[];
  locations: LocationOption[];
  ai_settings: AiSettingsResponse;
}

/** Delete uploaded photos that no item uses. Best effort: the server also cleans these up. */
export function discardStoredImages(images: Array<Record<string, unknown>> | undefined): void {
  const ids = (images ?? []).map((image) => image.id).filter((id): id is string => typeof id === "string" && id !== "");
  if (ids.length === 0) return;
  void apiRequest<DiscardImagesResponse>("/api/images/discard", {
    method: "POST",
    body: JSON.stringify({ image_ids: ids }),
  }).catch(() => {});
}
