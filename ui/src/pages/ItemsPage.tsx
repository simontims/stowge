import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useDebounce } from "../hooks/useDebounce";
import { useLatestRequest } from "../hooks/useLatestRequest";
import { countLabel, emptyListMessage } from "../lib/listState";
import { Package, Plus } from "lucide-react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { PageHeader } from "../components/ui/PageHeader";
import { ListToolbar } from "../components/ui/ListToolbar";
import { DataTable, type Column } from "../components/ui/DataTable";
import { ItemDetailPanel } from "../components/ui/ItemDetailPanel";
import { TablePaneLayout } from "../components/ui/TablePaneLayout";
import { solidActionButtonClasses } from "../components/ui/buttonStyles";
import { RECONNECTED_EVENT, apiRequest } from "../lib/api";
import { MIN_NAME_LENGTH, minimumLengthMessage } from "../lib/constraints";
import { buildCenteredExcerpt, splitMatchSegments } from "../lib/itemSearch";
import { useBeforeUnload } from "../lib/useBeforeUnload";
import { type ItemTag, type LocationOption, type Tag } from "../lib/types";
import { UNTAGGED, listTags } from "../lib/tags";
import { usePinnedFilters } from "../lib/usePinnedFilters";
import { buildShortcutFilterSearch, isShortcutFilterActive } from "../lib/shortcutFilters";
import { ItemLocation, ItemStatus, NoImage } from "../components/ui/ItemFields";
import { TagChips } from "../components/ui/TagChips";
import { imageStateSignature } from "../lib/format";

const MOBILE_BREAKPOINT = 1024; // lg breakpoint
const DELETE_TOAST_TIMEOUT_MS = 5000;
const ITEMS_SSE_DEBOUNCE_MS = 250;

interface Part {
  id: string;
  name: string;
  description: string | null;
  tags: ItemTag[];
  location: string | null;
  status: string;
  quantity: number;
  contents_count?: number;
  created_at: string;
  thumb: string | null;
  actions?: never;
}

interface ItemsChangedEventPayload {
  action?: string;
  item_id?: string;
  part_id?: string;
}

export interface PartDetail {
  id: string;
  name: string;
  description: string | null;
  tags: ItemTag[];
  location_id: string | null;
  location: string | null;
  status: string;
  quantity: number;
  created_at: string;
  updated_at: string;
  images: Array<{
    id: string;
    thumb_url: string;
    display_url: string;
    original_url: string | null;
    is_primary: boolean;
    rotation?: number;
  }>;
}

export interface PartEditForm {
  name: string;
  description: string;
  location_id: string;
  status: "draft" | "confirmed";
  quantity: number;
}


const EMPTY_EDIT_FORM: PartEditForm = {
  name: "",
  description: "",
  location_id: "",
  status: "draft",
  quantity: 1,
};

function toEditForm(part: PartDetail): PartEditForm {
  return {
    name: part.name ?? "",
    description: part.description ?? "",
    location_id: part.location_id ?? "",
    status: part.status === "confirmed" ? "confirmed" : "draft",
    quantity: part.quantity ?? 1,
  };
}

function isSameForm(a: PartEditForm, b: PartEditForm): boolean {
  return (
    a.name.trim() === b.name.trim() &&
    a.description.trim() === b.description.trim() &&
    a.location_id === b.location_id &&
    a.status === b.status &&
    a.quantity === b.quantity
  );
}


type ItemSortKey = "name" | "tags" | "location" | "status";

function renderHighlightedText(value: string, query: string, keyPrefix: string): ReactNode {
  const segments = splitMatchSegments(value, query);
  return (
    <>
      {segments.map((segment, index) =>
        segment.matched ? (
          <mark
            key={`${keyPrefix}-${index}`}
            className="rounded-sm bg-warning-300/15 px-0.5 text-warning-100"
          >
            {segment.text}
          </mark>
        ) : (
          <span key={`${keyPrefix}-${index}`}>{segment.text}</span>
        )
      )}
    </>
  );
}

function renderItemNameContent(
  row: Part,
  query: string,
  excerptLength: number,
  keyPrefix: string,
  showContentsBadge: boolean = false,
): ReactNode {
  const descriptionExcerpt = buildCenteredExcerpt(row.description, query, excerptLength);
  const contentsCount = row.contents_count || 0;
  const nameLine = (
    <div className="flex items-center gap-1.5 min-w-0">
      <span className="break-words font-medium text-body min-w-0">
        {renderHighlightedText(row.name, query, `${keyPrefix}-name`)}
      </span>
      {showContentsBadge && contentsCount > 0 ? (
        <span
          className="inline-flex shrink-0 items-center gap-1 rounded border border-border-strong bg-surface px-2 py-0.5 text-[11px] text-muted"
          title={`${contentsCount} contents entries`}
        >
          <Package size={10} />
          {contentsCount}
        </span>
      ) : null}
    </div>
  );

  if (!descriptionExcerpt) {
    return (
      <div className="flex min-h-[2.5rem] items-center">
        {nameLine}
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-1">
      {nameLine}
      {descriptionExcerpt ? (
        <div className="break-words text-xs leading-5 text-subtle">
          {renderHighlightedText(descriptionExcerpt, query, `${keyPrefix}-description`)}
        </div>
      ) : null}
    </div>
  );
}

function matchesActiveTagFilter(part: Part, tag?: string): boolean {
  if (!tag) return true;
  const tags = part.tags ?? [];
  if (tag === UNTAGGED) return tags.length === 0;
  return tags.some((entry) => entry.name.toLowerCase() === tag.toLowerCase());
}

/** Tag names in the order the server sorts by: alphabetical, so the first one is the sort value. */
function tagNames(part: Pick<Part, "tags">): string[] {
  return (part.tags ?? []).map((tag) => tag.name);
}

function matchesActiveSearch(part: Part, q?: string): boolean {
  const term = (q || "").trim().toLowerCase();
  if (!term) return true;
  return [part.name, part.description || "", tagNames(part).join(" "), part.location || "", part.status]
    .some((value) => value.toLowerCase().includes(term));
}

function compareParts(a: Part, b: Part, sortKey?: ItemSortKey, sortDir?: "asc" | "desc"): number {
  const key: ItemSortKey = sortKey && ["name", "tags", "location", "status"].includes(sortKey) ? sortKey : "name";
  const dir = sortDir === "desc" ? -1 : 1;
  const valueOf = (part: Part) => (key === "tags" ? tagNames(part)[0] : (part[key] as string | null)) || "";
  const left = valueOf(a).toLowerCase();
  const right = valueOf(b).toLowerCase();
  // Untagged items go last when sorting by tags, in either direction.
  if (key === "tags" && (!left || !right) && left !== right) return left ? -1 : 1;
  return left.localeCompare(right) * dir;
}

/** Identity of an item-list query: the same fields loadParts sends, so a result can be matched to the screen. */
function itemsQueryKey(params: {
  q?: string;
  tag?: string;
  status?: string;
  siteId?: string;
  areaId?: string;
  locationId?: string;
  quantityMin?: string;
  quantityMax?: string;
  sortKey?: string;
  sortDir?: string;
}): string {
  return JSON.stringify([
    params.q?.trim() ?? "",
    params.tag ?? "",
    params.status ?? "",
    params.siteId ?? "",
    params.areaId ?? "",
    params.locationId ?? "",
    params.quantityMin ?? "",
    params.quantityMax ?? "",
    params.sortKey ?? "",
    params.sortDir ?? "",
  ]);
}

export function ItemsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState(() => searchParams.get("q") ?? "");

  // Sync search when ?q= param changes (e.g. navigating from topbar search)
  const qParam = searchParams.get("q") ?? "";
  useEffect(() => { setSearch(qParam); }, [qParam]);
  const [parts, setParts] = useState<Part[]>([]);
  const [loading, setLoading] = useState(true); // loads on mount: until that answers, the list is unknown, not empty
  // The query (search, filters, sort) that `parts` is the successful answer to. "No items" may only
  // be shown when this equals the query on screen: until then the list is unknown, not empty.
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const beginRequest = useLatestRequest();
  const [error, setError] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<ItemSortKey>("name");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");

  // Debounced search value — used when building API requests
  const debouncedSearch = useDebounce(search, 300);

  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [selectedPart, setSelectedPart] = useState<PartDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [editForm, setEditForm] = useState<PartEditForm>(EMPTY_EDIT_FORM);
  const [initialEditForm, setInitialEditForm] = useState<PartEditForm>(EMPTY_EDIT_FORM);
  const [draftImages, setDraftImages] = useState<PartDetail["images"]>([]);
  const [initialImageSignature, setInitialImageSignature] = useState("");
  const [savingDetail, setSavingDetail] = useState(false);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [tagOptions, setTagOptions] = useState<Tag[]>([]);

  const [unsavedPromptOpen, setUnsavedPromptOpen] = useState(false);
  const [deletingPartFromModal, setDeletingPartFromModal] = useState(false);

  const tableRef = useRef<HTMLTableElement>(null);
  const skipNextItemsChangedRef = useRef(0);
  const sseReloadTimerRef = useRef<number | null>(null);
  const selectedPartIdRef = useRef<string | null>(null);

  const [windowWidth, setWindowWidth] = useState<number>(
    typeof window !== "undefined" ? window.innerWidth : MOBILE_BREAKPOINT
  );

  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const isMobile = windowWidth < MOBILE_BREAKPOINT;

  const tagFilter = searchParams.get("tag")?.trim() || "";
  const statusFilter = searchParams.get("status")?.trim() || "";
  const siteIdFilter = searchParams.get("site_id")?.trim() || "";
  const areaIdFilter = searchParams.get("area_id")?.trim() || "";
  const locationIdFilter = searchParams.get("location_id")?.trim() || "";
  const quantityMinFilter = searchParams.get("quantity_min")?.trim() || "";
  const quantityMaxFilter = searchParams.get("quantity_max")?.trim() || "";
  const isUntaggedFilter = tagFilter === UNTAGGED;
  const tagLabel = isUntaggedFilter ? "No tag" : tagFilter;
  // When the view is exactly a pinned filter, the page is titled with that filter's name (a
  // filter built from search, area or location has no tag name to show).
  const { pinned: pinnedFilters, tags: filterTags } = usePinnedFilters();
  const activeFilterName = useMemo(
    () =>
      pinnedFilters.find(
        (row) => buildShortcutFilterSearch(row, filterTags) !== "" && isShortcutFilterActive(row, searchParams.toString(), filterTags),
      )?.name ?? "",
    [pinnedFilters, filterTags, searchParams],
  );
  const activeTagOption = useMemo(
    () => tagOptions.find((option) => option.name.toLowerCase() === tagFilter.toLowerCase()) ?? null,
    [tagFilter, tagOptions]
  );

  // Debounced tag filter — reduces write traffic on PATCH /api/me
  const debouncedTagFilter = useDebounce(tagFilter, 300);

  const tagFilterSavedRef = useRef<string | null>(null);
  selectedPartIdRef.current = selectedPartId;

  useEffect(() => {
    if (tagFilterSavedRef.current === null) {
      tagFilterSavedRef.current = debouncedTagFilter;
      return;
    }
    if (debouncedTagFilter === tagFilterSavedRef.current) return;
    tagFilterSavedRef.current = debouncedTagFilter;
    const debouncedIsUntagged = debouncedTagFilter === UNTAGGED;
    void apiRequest("/api/me", {
      method: "PATCH",
      body: JSON.stringify({ last_open_tag: debouncedIsUntagged ? null : (debouncedTagFilter || null) }),
    }).catch(() => {});
  }, [debouncedTagFilter]);

  function changeTagFilter(value: string) {
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set("tag", value);
        else next.delete("tag");
        return next;
      },
      { replace: true }
    );
  }

  const hasDirtyChanges = useMemo(() => {
    if (selectedPartId === null) return false;
    const formDirty = !isSameForm(editForm, initialEditForm);
    const imageDirty = imageStateSignature(draftImages) !== initialImageSignature;
    return formDirty || imageDirty;
  }, [draftImages, editForm, initialEditForm, initialImageSignature, selectedPartId]);
  useBeforeUnload(hasDirtyChanges);

  useEffect(() => {
    void loadLocations();
    void loadTagOptions();
  }, []);

  // Reload items whenever debounced search, tag filter, or sort changes
  useEffect(() => {
    void loadParts({
      q: debouncedSearch,
      tag: tagFilter,
      status: statusFilter,
      siteId: siteIdFilter,
      areaId: areaIdFilter,
      locationId: locationIdFilter,
      quantityMin: quantityMinFilter,
      quantityMax: quantityMaxFilter,
      sortKey,
      sortDir: sortDirection,
    });
  }, [
    debouncedSearch,
    tagFilter,
    statusFilter,
    siteIdFilter,
    areaIdFilter,
    locationIdFilter,
    quantityMinFilter,
    quantityMaxFilter,
    sortKey,
    sortDirection,
  ]);

  // Keep a ref to current load params so the SSE handler always uses fresh values
  const loadParamsRef = useRef({
    q: debouncedSearch,
    tag: tagFilter,
    status: statusFilter,
    siteId: siteIdFilter,
    areaId: areaIdFilter,
    locationId: locationIdFilter,
    quantityMin: quantityMinFilter,
    quantityMax: quantityMaxFilter,
    sortKey,
    sortDir: sortDirection,
  });
  loadParamsRef.current = {
    q: debouncedSearch,
    tag: tagFilter,
    status: statusFilter,
    siteId: siteIdFilter,
    areaId: areaIdFilter,
    locationId: locationIdFilter,
    quantityMin: quantityMinFilter,
    quantityMax: quantityMaxFilter,
    sortKey,
    sortDir: sortDirection,
  };

  function showDeletedToast(id: string, name: string) {
    toast("Item deleted", {
      description: name,
      duration: DELETE_TOAST_TIMEOUT_MS,
      action: {
        label: "Undo",
        onClick: () => {
          void undoDelete(id, name);
        },
      },
    });
  }

  useEffect(() => {
    const navState = location.state as { deletedItemId?: string; deletedItemName?: string } | null;
    if (!navState?.deletedItemId) {
      return;
    }

    showDeletedToast(navState.deletedItemId, navState.deletedItemName || "Item");
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
  }, [location.pathname, location.search, location.state, navigate]);

  useEffect(() => {
    let source: EventSource;

    const onItemsChanged = (event: Event) => {
      if (skipNextItemsChangedRef.current > 0) {
        skipNextItemsChangedRef.current -= 1;
        return;
      }

      let payload: ItemsChangedEventPayload | null = null;
      const message = event as MessageEvent;
      if (typeof message.data === "string" && message.data.trim()) {
        try {
          payload = JSON.parse(message.data) as ItemsChangedEventPayload;
        } catch {
          payload = null;
        }
      }

      const action = (payload?.action || "").toLowerCase();
      const itemId = String(payload?.item_id || payload?.part_id || "").trim();

      if (action === "deleted" && itemId) {
        setParts((current) => current.filter((part) => part.id !== itemId));
        setSelectedPartId((current) => (current === itemId ? null : current));
        setSelectedPart((current) => (current?.id === itemId ? null : current));
        if (selectedPartIdRef.current === itemId) {
          setDetailLoading(false);
          setDetailError("This item was deleted in another session.");
        }
        return;
      }

      if (sseReloadTimerRef.current !== null) {
        window.clearTimeout(sseReloadTimerRef.current);
      }
      sseReloadTimerRef.current = window.setTimeout(() => {
        sseReloadTimerRef.current = null;
        void loadParts({ ...loadParamsRef.current, background: true });
      }, ITEMS_SSE_DEBOUNCE_MS);
    };

    const connect = () => {
      source = new EventSource("/api/events/items");
      source.addEventListener("items_changed", onItemsChanged);
      source.onerror = () => {
        // Keep page usable if stream is unavailable; manual refresh still works.
      };
    };

    const disconnect = () => {
      source.removeEventListener("items_changed", onItemsChanged);
      source.close();
    };

    // The browser gives up on a stream that was refused (signed out, server restarting), and changes
    // made meanwhile were missed. An open item is left alone: it may have unsaved edits.
    const onReconnected = () => {
      disconnect();
      connect();
      void loadParts({ ...loadParamsRef.current, background: true });
    };

    connect();
    window.addEventListener(RECONNECTED_EVENT, onReconnected);

    return () => {
      window.removeEventListener(RECONNECTED_EVENT, onReconnected);
      if (sseReloadTimerRef.current !== null) {
        window.clearTimeout(sseReloadTimerRef.current);
      }
      disconnect();
    };
  }, []);

  async function loadParts(params?: {
    q?: string;
    tag?: string;
    status?: string;
    siteId?: string;
    areaId?: string;
    locationId?: string;
    quantityMin?: string;
    quantityMax?: string;
    sortKey?: ItemSortKey;
    sortDir?: "asc" | "desc";
    background?: boolean;
  }) {
    const background = params?.background ?? false;
    const isLatest = beginRequest();
    const key = itemsQueryKey(params ?? {});

    if (!background) {
      setLoading(true);
      setError("");
    }
    try {
      const qs = new URLSearchParams();
      if (params?.q?.trim()) qs.set("q", params.q.trim());
      if (params?.tag) qs.set("tag", params.tag);
      if (params?.status) qs.set("status", params.status);
      if (params?.siteId) qs.set("site_id", params.siteId);
      if (params?.areaId) qs.set("area_id", params.areaId);
      if (params?.locationId) qs.set("location_id", params.locationId);
      if (params?.quantityMin) qs.set("quantity_min", params.quantityMin);
      if (params?.quantityMax) qs.set("quantity_max", params.quantityMax);
      if (params?.sortKey) qs.set("sort_by", params.sortKey);
      if (params?.sortDir) qs.set("sort_dir", params.sortDir);
      const url = `/api/items${qs.size ? `?${qs.toString()}` : ""}`;
      const data = await apiRequest<Part[]>(url);
      // A slower, older answer must not replace the answer to the query now on screen.
      if (isLatest()) {
        setParts(data);
        setLoadedKey(key);
      }
    } catch (err) {
      if (isLatest()) {
        setError((err as Error).message || "Failed to load parts.");
        setParts([]);
        setLoadedKey(null);
      }
    } finally {
      if (isLatest()) {
        setLoading(false);
      }
    }
  }

  async function loadLocations() {
    try {
      const data = await apiRequest<LocationOption[]>("/api/locations");
      setLocations(data || []);
    } catch {
      setLocations([]);
    }
  }

  async function loadTagOptions() {
    try {
      setTagOptions((await listTags()) || []);
    } catch {
      setTagOptions([]);
    }
  }

  async function deletePart(partId: string): Promise<boolean> {
    setDeleteError("");
    setDeletingId(partId);
    const partName = parts.find((part) => part.id === partId)?.name ?? "Item";
    try {
      await apiRequest(`/api/items/${partId}`, { method: "DELETE" });
      skipNextItemsChangedRef.current += 1;
      setParts((current) => current.filter((part) => part.id !== partId));
      showDeletedToast(partId, partName);
      return true;
    } catch (err) {
      setDeleteError((err as Error).message || "Failed to delete part.");
      return false;
    } finally {
      setDeletingId(null);
    }
  }

  async function deletePartFromModal() {
    if (!selectedPartId) return;
    const partName = selectedPart?.name ?? "Item";
    setDeletingPartFromModal(true);
    try {
      await apiRequest(`/api/items/${selectedPartId}`, { method: "DELETE" });
      skipNextItemsChangedRef.current += 1;
      setParts((current) => current.filter((part) => part.id !== selectedPartId));
      showDeletedToast(selectedPartId, partName);
      closeModalNow();
    } catch (err) {
      setDetailError((err as Error).message || "Failed to delete item.");
    } finally {
      setDeletingPartFromModal(false);
    }
  }

  async function undoDelete(itemId: string, itemName: string) {
    setDeleteError("");
    try {
      const restored = await apiRequest<{ ok: boolean; item?: Part }>(`/api/items/${itemId}/restore`, { method: "POST" });
      skipNextItemsChangedRef.current += 1;
      toast.success("Item restored", { description: itemName });

      const restoredItem = restored?.item;
      const params = loadParamsRef.current;

      if (!restoredItem) {
        await loadParts({ ...params, background: true });
        return;
      }

      const matchesView =
        matchesActiveTagFilter(restoredItem, params.tag) &&
        matchesActiveSearch(restoredItem, params.q);

      setParts((current) => {
        const withoutExisting = current.filter((part) => part.id !== restoredItem.id);

        if (!matchesView) {
          return withoutExisting;
        }

        const next = [...withoutExisting, restoredItem];
        next.sort((a, b) => compareParts(a, b, params.sortKey, params.sortDir));
        return next.slice(0, 200);
      });

      if (matchesView) {
        void openPartModal(restoredItem.id);
        requestAnimationFrame(() => {
          const el = tableRef.current?.querySelector<HTMLTableRowElement>(`[data-row-id="${restoredItem.id}"]`);
          el?.scrollIntoView({ block: "nearest" });
        });
      }
    } catch (err) {
      setDeleteError((err as Error).message || "Failed to restore item.");
      toast.error("Unable to restore item");
    }
  }

  // Moving up and down the list keeps the previous item on screen (frozen) until the next one arrives, so the
  // panel does not blank and redraw on every key press. Only the newest request may fill the panel.
  const openSeqRef = useRef(0);
  async function openPartModal(partId: string) {
    const seq = ++openSeqRef.current;
    setSelectedPartId(partId);
    setDetailError("");
    setDetailLoading(true);
    try {
      const detail = await apiRequest<PartDetail>(`/api/items/${partId}`);
      if (seq !== openSeqRef.current) return;
      const mapped = toEditForm(detail);
      setSelectedPart(detail);
      setEditForm(mapped);
      setInitialEditForm(mapped);
      setDraftImages(detail.images);
      setInitialImageSignature(imageStateSignature(detail.images));
    } catch (err) {
      if (seq !== openSeqRef.current) return;
      setSelectedPart(null);
      setDetailError((err as Error).message || "Failed to load part details.");
    } finally {
      if (seq === openSeqRef.current) setDetailLoading(false);
    }
  }

  function closeModalNow() {
    openSeqRef.current += 1;
    setSelectedPartId(null);
    setSelectedPart(null);
    setDetailError("");
    setDetailLoading(false);
    setSavingDetail(false);
    setEditForm(EMPTY_EDIT_FORM);
    setInitialEditForm(EMPTY_EDIT_FORM);
    setDraftImages([]);
    setInitialImageSignature("");
    setUnsavedPromptOpen(false);
  }

  function requestCloseModal() {
    if (hasDirtyChanges) {
      setUnsavedPromptOpen(true);
      return;
    }
    closeModalNow();
  }

  async function savePartChanges(): Promise<boolean> {
    if (!selectedPartId || !selectedPart) return false;
    if (!hasDirtyChanges) return true;

    const formDirty = !isSameForm(editForm, initialEditForm);
    const imageDirty = imageStateSignature(draftImages) !== initialImageSignature;

    const trimmedName = editForm.name.trim();
    if (formDirty && trimmedName.length < MIN_NAME_LENGTH) {
      setDetailError(minimumLengthMessage("Name"));
      return false;
    }

    setSavingDetail(true);
    setDetailError("");
    try {
      if (formDirty) {
        await apiRequest(`/api/items/${selectedPartId}`, {
          method: "PATCH",
          body: JSON.stringify({
            name: trimmedName,
            description: editForm.description.trim() || null,
            location_id: editForm.location_id || null,
            status: editForm.status,
            quantity: editForm.quantity,
          }),
        });
        skipNextItemsChangedRef.current += 1;
      }

      if (imageDirty) {
        // Apply pending rotations
        const rotatedImages = draftImages.filter((img) => img.rotation);
        for (const img of rotatedImages) {
          await apiRequest(`/api/images/${img.id}/rotate?direction=cw&degrees=${img.rotation}`, {
            method: "POST",
          });
        }

        const desiredPrimary = draftImages.find((img) => img.is_primary)?.id || null;
        if (desiredPrimary) {
          await apiRequest(`/api/images/${desiredPrimary}/set-primary`, { method: "POST" });
          skipNextItemsChangedRef.current += 1;
        }
      }

      const refreshed = await apiRequest<PartDetail>(`/api/items/${selectedPartId}`);
      const refreshedForm = toEditForm(refreshed);

      setSelectedPart(refreshed);
      setDraftImages(refreshed.images);
      setInitialImageSignature(imageStateSignature(refreshed.images));
      setEditForm(refreshedForm);
      setInitialEditForm(refreshedForm);
      const newPrimaryImage = refreshed.images.find((img) => img.is_primary) || refreshed.images[0];
      setParts((current) =>
        current.map((p) =>
          p.id === refreshed.id
            ? {
                ...p,
                name: refreshed.name,
                tags: refreshed.tags,
                location: refreshed.location,
                status: refreshed.status,
                quantity: refreshed.quantity,
                thumb: newPrimaryImage?.thumb_url ?? null,
              }
            : p
        )
      );
      return true;
    } catch (err) {
      setDetailError((err as Error).message || "Failed to save changes.");
      return false;
    } finally {
      setSavingDetail(false);
    }
  }

  async function handleUnsavedSave() {
    const ok = await savePartChanges();
    if (!ok) return;

    setUnsavedPromptOpen(false);
    closeModalNow();
  }

  async function handleSetPrimaryImage(imageId: string) {
    setDraftImages((prev) => prev.map((img) => ({ ...img, is_primary: img.id === imageId })));
  }

  function handleRotateImage(imageId: string) {
    setDraftImages((prev) =>
      prev.map((img) =>
        img.id === imageId
          ? { ...img, rotation: ((img.rotation || 0) + 90) % 360 }
          : img
      )
    );
  }

  function handleUnsavedDiscard() {
    setUnsavedPromptOpen(false);
    closeModalNow();
  }

  function handleUnsavedCancel() {
    setUnsavedPromptOpen(false);
  }

  function handleSort(nextKey: ItemSortKey) {
    if (sortKey === nextKey) {
      setSortDirection((current) => (current === "asc" ? "desc" : "asc"));
      return;
    }
    setSortKey(nextKey);
    setSortDirection("asc");
  }

  /** What the Save button does: save the open item, then close the panel when it worked. */
  async function saveAndClose() {
    const ok = await savePartChanges();
    if (ok) {
      closeModalNow();
    }
  }

  // Ctrl+S (Cmd+S on a Mac) saves the open item from any field and keeps the panel open, so editing can go on;
  // the Save button saves and closes. It keeps the browser from offering to save the page, and does nothing
  // when there is nothing to save or a save is running.
  const saveShortcutRef = useRef<() => void>(() => {});
  saveShortcutRef.current = () => void savePartChanges();
  const canSaveByKey = !isMobile && selectedPartId !== null && hasDirtyChanges && !savingDetail && !detailLoading && !unsavedPromptOpen;
  useEffect(() => {
    if (!canSaveByKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "s") return;
      e.preventDefault();
      saveShortcutRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canSaveByKey]);

  useEffect(() => {
    if (isMobile) return;
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const tag = target.tagName;
      const inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      // Escape is two steps. In a field with nothing unsaved it only leaves the field, handing the keyboard back
      // to the list (the row is focused, the panel stays open, Up and Down work). Anywhere else it closes the
      // panel, asking first if there are unsaved changes. Dialogs and menus that handle Escape themselves win.
      if (e.key === "Escape") {
        if (e.defaultPrevented || !selectedPartId || unsavedPromptOpen) return;
        // The phone navigation drawer is always in the page (inert while closed), so only an open dialog counts
        if (document.querySelector("[role=dialog]:not([inert])")) return;
        e.preventDefault();
        if (inField && !hasDirtyChanges) {
          const row = tableRef.current?.querySelector<HTMLElement>(`[data-row-id="${selectedPartId}"]`);
          row?.focus({ preventScroll: true });
          return;
        }
        requestCloseModal();
        return;
      }

      if (inField) return;

      if (e.key === "Delete" || e.key === "Backspace") {
        // Never from inside the item panel or a dialog (a focused button or the picture area must not delete)
        if (target.closest?.("[data-item-panel], [role=dialog], [contenteditable=true]")) return;
        if (!selectedPartId) return;
        const currentIdx = parts.findIndex((r) => r.id === selectedPartId);
        if (currentIdx < 0) return;
        const row = parts[currentIdx];
        if (!row || deletingId === row.id) return;

        let nextRowId: string | null = null;
        if (parts.length > 1) {
          const nextIdx = currentIdx < parts.length - 1 ? currentIdx + 1 : currentIdx - 1;
          nextRowId = parts[nextIdx]?.id ?? null;
        }

        e.preventDefault();
        void (async () => {
          const deleted = await deletePart(row.id);
          if (!deleted) return;

          if (nextRowId) {
            await openPartModal(nextRowId);
            requestAnimationFrame(() => {
              const el = tableRef.current?.querySelector<HTMLTableRowElement>(`[data-row-id="${nextRowId}"]`);
              el?.scrollIntoView({ block: "nearest" });
            });
            return;
          }

          closeModalNow();
        })();
        return;
      }

      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      if (parts.length === 0) return;
      const currentIdx = selectedPartId ? parts.findIndex((r) => r.id === selectedPartId) : -1;
      let nextIdx: number;
      if (e.key === "ArrowDown") {
        if (currentIdx >= parts.length - 1) return;  // already at bottom
        nextIdx = currentIdx + 1;
      } else {
        if (currentIdx <= 0) return;  // already at top or nothing selected
        nextIdx = currentIdx - 1;
      }
      const nextRow = parts[nextIdx];
      if (!nextRow || deletingId === nextRow.id) return;
      void openPartModal(nextRow.id);
      requestAnimationFrame(() => {
        const el = tableRef.current?.querySelector<HTMLTableRowElement>(`[data-row-id="${nextRow.id}"]`);
        el?.scrollIntoView({ block: "nearest" });
      });
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [isMobile, parts, selectedPartId, deletingId, hasDirtyChanges, unsavedPromptOpen]);

  // Description excerpt length on desktop. The Name column takes the width that is left, so this is
  // a fixed length (the text wraps inside the cell).
  const desktopDescriptionExcerptLength = 64;

  const mobileDescriptionExcerptLength = 44;
  const activeResultQuery = debouncedSearch;

  const columns = useMemo<Column<Part>[]>(
    () => [
      {
        key: "thumb",
        header: "Image",
        className: "w-20",
        width: "5.5rem",
        render: (row) =>
          row.thumb ? (
            <img
              src={row.thumb}
              alt={row.name}
              width={40}
              height={40}
              loading="lazy"
              decoding="async"
              className="w-10 h-10 object-cover rounded border border-border"
            />
          ) : (
            <NoImage />
          ),
      },
      {
        key: "name",
        header: "Name",
        sortable: true,
                render: (row) => renderItemNameContent(row, activeResultQuery, desktopDescriptionExcerptLength, `desktop-${row.id}`, true),
      },
      {
        key: "tags",
        header: "Tags",
        sortable: true,
        width: "13rem",
        render: (row) => <TagChips tags={row.tags} hideEmpty />,
      },
      {
        key: "location",
        header: "Location",
        sortable: true,
        width: "10rem",
        render: (row) => <ItemLocation location={row.location} />,
      },
      {
        key: "status",
        header: "Status",
        sortable: true,
        width: "8rem",
        render: (row) => <ItemStatus status={row.status} />,
      },
      {
        key: "quantity",
        header: "Qty",
        width: "4.5rem",
        render: (row) => (
          <span className="text-sm text-secondary">{row.quantity}</span>
        ),
      },
    ],
    [activeResultQuery, desktopDescriptionExcerptLength]
  );

  // The list on screen answers the query on screen (search is compared undebounced, so the wait
  // for the debounce counts as loading too).
  const currentKey = itemsQueryKey({
    q: search,
    tag: tagFilter,
    status: statusFilter,
    siteId: siteIdFilter,
    areaId: areaIdFilter,
    locationId: locationIdFilter,
    quantityMin: quantityMinFilter,
    quantityMax: quantityMaxFilter,
    sortKey,
    sortDir: sortDirection,
  });
  const resultsCurrent = loadedKey === currentKey;

  // Loading until the answer to the query on screen has arrived; a failed load shows its error.
  const showLoading = loading || (!resultsCurrent && !error);
  const emptyMessage = emptyListMessage({
    loading: showLoading,
    error,
    search,
    noun: "items",
    none: tagFilter
      ? isUntaggedFilter
        ? "No untagged items."
        : `No items tagged ${tagLabel}.`
      : "No items yet. Add your first one above.",
    noMatch: tagFilter ? `No items tagged ${tagLabel} match your search.` : "No items match your search.",
  });

  return (
    <div className="space-y-5 h-full flex flex-col">
      <PageHeader
        title={activeFilterName || tagLabel || "All items"}
      />

      <TablePaneLayout
        variant="aside"
        rightVisible={selectedPartId !== null}
        splitClassName="flex-1 min-h-0 flex flex-col lg:flex-row gap-0 overflow-hidden"
        leftPaneClassName="min-w-0 flex-1 flex flex-col min-h-0"
        rightWrapperClassName={
          isMobile
            ? "fixed inset-0 z-40 w-full"
            : "hidden lg:flex lg:w-96"
        }
        rightPaneClassName=""
        left={
          <>
            {/* Left side: Table (always visible on desktop, hidden when detail open on mobile) */}
            <div
              className={`flex-1 min-h-0 flex flex-col overflow-hidden ${
                isMobile && selectedPartId ? "hidden" : ""
              }`}
            >
              <div
                className="space-y-4 flex-1 min-h-0 flex flex-col overflow-hidden"
              >
                <ListToolbar
                  search={search}
                  onSearchChange={setSearch}
                  placeholder="Search items, locations, tags…"
                  loading={loading}
                  action={
                    <>
                      <select
                        aria-label="Filter by tag"
                        value={tagFilter}
                        onChange={(event) => changeTagFilter(event.target.value)}
                        className="bg-canvas border border-border-strong rounded-md px-2 py-1.5 text-sm text-body outline-none focus:border-border-focus min-w-0 flex-1 sm:flex-none max-w-[10rem] sm:max-w-[10rem]"
                      >
                        <option value="">Any tag</option>
                        <option value={UNTAGGED}>Untagged</option>
                        {tagOptions.map((option) => (
                          <option key={option.id} value={option.name}>{option.name}</option>
                        ))}
                        {tagFilter && !isUntaggedFilter && !activeTagOption && (
                          <option value={tagFilter}>{tagFilter}</option>
                        )}
                      </select>
                      <button
                        onClick={() => {
                          if (!tagFilter || isUntaggedFilter) {
                            navigate("/add");
                            return;
                          }
                          navigate({
                            pathname: "/add",
                            search: new URLSearchParams({ tag: activeTagOption?.name ?? tagFilter }).toString(),
                          });
                        }}
                        className={`${solidActionButtonClasses("positive")} px-3 py-1.5`}
                      >
                        <Plus size={14} />
                        Add item
                      </button>
                    </>
                  }
                />

                {deleteError && <p className="text-sm text-danger-400">{deleteError}</p>}

                <div className={`flex-1 min-h-0 ${isMobile ? "overflow-y-auto" : ""}`}>
                  {isMobile ? (
                    <div className="pr-1">
                      {parts.length === 0 ? (
                        <div className="border border-border rounded-lg p-6 text-sm text-subtle text-center">
                          {emptyMessage}
                        </div>
                      ) : (
                        <div className="space-y-2 pb-2">
                          {parts.map((row) => {
                            const isDeleting = deletingId === row.id;
                            return (
                              <article
                                key={row.id}
                                className="rounded-lg border border-border bg-canvas p-2.5"
                              >
                                <div className="flex items-start gap-2.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isDeleting) return;
                                      void openPartModal(row.id);
                                    }}
                                    className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                                  >
                                    {row.thumb ? (
                                      <img
                                        src={row.thumb}
                                        alt={row.name}
                                        width={56}
                                        height={56}
                                        loading="lazy"
                                        decoding="async"
                                        className="h-14 w-14 shrink-0 rounded border border-border object-cover"
                                      />
                                    ) : (
                                      <NoImage className="h-14 w-14" />
                                    )}
                                    <div className="min-w-0 flex-1">
                                      <div className="min-w-0">
                                        <div className="text-sm font-semibold text-heading">
                                          {renderItemNameContent(row, activeResultQuery, mobileDescriptionExcerptLength, `mobile-${row.id}`, true)}
                                        </div>
                                      </div>
                                      <TagChips tags={row.tags} hideEmpty small />
                                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1">
                                        <ItemLocation location={row.location} className="text-xs" />
                                        <ItemStatus status={row.status} className="text-xs" />
                                      </div>
                                    </div>
                                  </button>
                                </div>
                              </article>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="min-h-0 h-full overflow-y-auto [scrollbar-gutter:stable] lg:border-r lg:border-border lg:pr-4">
                      <DataTable
                        fixedLayout
                        minTableWidth="52rem"
                        columns={columns}
                        rows={parts}
                        keyField="id"
                        emptyMessage={emptyMessage}
                        sortKey={sortKey}
                        sortDirection={sortDirection}
                        onSort={(key) => handleSort(key as ItemSortKey)}
                        activeRowId={selectedPartId ?? undefined}
                        tableRef={tableRef}
                        onRowClick={(row) => {
                          if (deletingId === row.id) return;
                          void openPartModal(row.id);
                        }}
                      />
                      <p className="text-xs text-faint text-right pt-1">
                        {countLabel(showLoading, parts.length, "item")}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        }
        right={
          <ItemDetailPanel
            selectedPart={selectedPart}
            images={draftImages}
            editForm={editForm}
            detailLoading={detailLoading}
            detailError={detailError}
            savingDetail={savingDetail}
            deletingPartFromModal={deletingPartFromModal}
            locations={locations}
            hasDirtyChanges={hasDirtyChanges}
            onEditChange={setEditForm}
            onSave={saveAndClose}
            onClose={requestCloseModal}
            onConfirmDelete={deletePartFromModal}
            isMobile={isMobile}
            onSetPrimaryImage={handleSetPrimaryImage}
            onRotateImage={handleRotateImage}
          />
        }
      />

      {/* Unsaved changes dialog */}
      {unsavedPromptOpen && (
        <div className="fixed inset-0 z-[70] bg-scrim/70 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md rounded-xl border border-border bg-surface shadow-2xl p-4 space-y-3"
          >
            <h3 className="text-sm font-semibold text-heading">Unsaved changes</h3>
            <p className="text-sm text-secondary">
              You have unsaved changes. Do you want to save before leaving this item?
            </p>
            <div className="pt-1 flex items-center justify-end gap-2">
              <button
                onClick={handleUnsavedCancel}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-border-strong text-secondary hover:text-heading hover:border-border-hover"
              >
                Cancel
              </button>
              <button
                onClick={handleUnsavedDiscard}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-danger-500/70 text-danger-300 bg-danger-950/30 hover:text-danger-200 hover:bg-danger-900/30"
              >
                Discard
              </button>
              <button
                onClick={() => void handleUnsavedSave()}
                disabled={savingDetail}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-success-500/70 bg-success-950/30 text-success-300 hover:text-success-200 disabled:bg-transparent disabled:text-disabled-fg disabled:cursor-not-allowed disabled:border-disabled-border"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

