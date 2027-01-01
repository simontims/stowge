import { useEffect, useMemo, useState } from "react";
import { Save, Trash2, X, ChevronLeft, ChevronRight, Star, Pencil, RotateCw } from "lucide-react";
import { useNumericField } from "../../hooks/useNumericField";
import { useSwipe } from "../../hooks/useSwipe";
import { useNavigate } from "react-router-dom";
import { buildLocationDisplayLabel } from "../../lib/locationHierarchy";
import type { PartDetail, PartEditForm } from "../../pages/ItemsPage";
import type { LocationOption } from "../../lib/types";
import { TagChips } from "./TagChips";
import { LOADING_TEXT } from "../../lib/listState";

interface ItemDetailPanelProps {
  selectedPart: PartDetail | null;
  images: PartDetail["images"];
  editForm: PartEditForm;
  detailLoading: boolean;
  detailError: string;
  savingDetail: boolean;
  deletingPartFromModal: boolean;
  locations: LocationOption[];
  hasDirtyChanges: boolean;
  onEditChange: (form: PartEditForm) => void;
  onSave: () => Promise<void>;
  onClose: () => void;
  onConfirmDelete: () => void;
  isMobile?: boolean;
  onSetPrimaryImage?: (imageId: string) => Promise<void>;
  onRotateImage?: (imageId: string) => void;
}

export function ItemDetailPanel({
  selectedPart,
  images,
  editForm,
  detailLoading,
  detailError,
  savingDetail,
  deletingPartFromModal,
  locations,
  hasDirtyChanges,
  onEditChange,
  onSave,
  onClose,
  onConfirmDelete,
  isMobile = false,
  onSetPrimaryImage,
  onRotateImage,
}: ItemDetailPanelProps) {
  const navigate = useNavigate();
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  // Spoken to screen-reader users after they change the picture ("Image 2 of 4"); empty until then, so
  // opening an item says nothing extra.
  const [imageAnnouncement, setImageAnnouncement] = useState("");
  const [settingPrimary, setSettingPrimary] = useState(false);
  const locationLabels = useMemo(() => {
    const labels = new Map<string, string>();
    for (const location of locations) {
      labels.set(location.id, buildLocationDisplayLabel(location, locations));
    }
    return labels;
  }, [locations]);
  const quantityField = useNumericField(
    editForm.quantity,
    (v) => onEditChange({ ...editForm, quantity: v }),
    { min: 0, fallback: 0 },
  );

  // Reset to primary image whenever a different item is selected
  useEffect(() => {
    const primaryIdx = images.findIndex((img) => img.is_primary);
    setActiveImageIdx(primaryIdx >= 0 ? primaryIdx : 0);
    setImageAnnouncement("");
  }, [selectedPart?.id]);

  /** Show another picture and announce it. Wraps at the ends, as the chevrons always have. */
  function showImage(index: number) {
    const count = images.length;
    if (count < 2) return;
    const next = ((index % count) + count) % count;
    setActiveImageIdx(next);
    setImageAnnouncement(`Image ${next + 1} of ${count}`);
  }

  const imageSwipe = useSwipe({
    onPrev: () => showImage(activeImageIdx - 1),
    onNext: () => showImage(activeImageIdx + 1),
  });

  // Left and Right (and Home and End) change the picture while focus is on the image area or on one of its
  // own controls. Keys typed in the form fields never get here, so the caret keys keep working there, and
  // Up and Down still move between items.
  function onImageKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "ArrowLeft") showImage(activeImageIdx - 1);
    else if (event.key === "ArrowRight") showImage(activeImageIdx + 1);
    else if (event.key === "Home") showImage(0);
    else if (event.key === "End") showImage(images.length - 1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  // Keep activeImageIdx in bounds if images are removed
  useEffect(() => {
    if (activeImageIdx >= images.length && images.length > 0) {
      setActiveImageIdx(images.length - 1);
    }
  }, [images.length, activeImageIdx]);
  return (
    <div
      data-item-panel
      className={`flex flex-col h-full w-full bg-canvas ${
        isMobile ? "fixed inset-0 z-40" : "relative"
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 p-4 flex-none bg-canvas">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {isMobile && (
            <button
              onClick={onClose}
              className="inline-flex items-center justify-center p-1.5 rounded-md border border-border-strong text-muted hover:text-heading hover:border-border-hover flex-shrink-0"
              title="Back to list"
            >
              <ChevronLeft size={14} />
            </button>
          )}
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-heading truncate">Item details</h3>
          </div>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          {selectedPart && (
            <button
              onClick={() => navigate(`/items/${selectedPart.id}/edit`)}
              disabled={savingDetail || deletingPartFromModal || detailLoading}
              className="inline-flex items-center justify-center p-1.5 rounded-md border border-border-strong text-muted hover:text-heading hover:border-border-hover disabled:bg-transparent disabled:text-disabled-fg disabled:border-disabled-border disabled:cursor-not-allowed transition-colors flex-shrink-0"
              title="Open full-page edit"
            >
              <Pencil size={14} />
            </button>
          )}
          {selectedPart && (
            <button
              onClick={onConfirmDelete}
              disabled={savingDetail || deletingPartFromModal || detailLoading}
              className="inline-flex items-center justify-center p-1.5 rounded-md border border-border-strong text-muted hover:text-danger-400 hover:border-danger-500/60 disabled:bg-transparent disabled:text-disabled-fg disabled:border-disabled-border disabled:cursor-not-allowed transition-colors flex-shrink-0"
              title="Delete item"
            >
              <Trash2 size={14} />
            </button>
          )}
          {!isMobile && (
            <button
              onClick={onClose}
              className="inline-flex items-center justify-center p-1.5 rounded-md border border-border-strong text-muted hover:text-heading hover:border-border-hover flex-shrink-0"
              title="Close"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto">
        {detailLoading && !selectedPart && (
        <div className="flex items-center justify-center py-8">
          <p className="text-sm text-muted">{LOADING_TEXT}</p>
        </div>
      )}

      {!detailLoading && detailError && (
        <div className="p-4">
          <p className="text-sm text-danger-400">{detailError}</p>
        </div>
      )}

      {selectedPart && !detailError && (
        // While the next item loads, the previous one stays on screen but is frozen (inert), so nothing can be
        // edited, saved or deleted against the wrong item and the panel does not flash.
        <div className="flex flex-col min-h-full" inert={detailLoading}>
          <div className="flex-1 p-4 space-y-4">
            {images.length > 0 && (
              <div
                className="relative group h-64 rounded-md border border-border overflow-hidden bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-focus"
                {...(images.length > 1
                  ? {
                      tabIndex: 0,
                      role: "group",
                      "aria-roledescription": "carousel",
                      "aria-label": `Images of ${selectedPart.name}`,
                      onKeyDown: onImageKeyDown,
                      ...imageSwipe,
                    }
                  : {})}
              >
                <img
                  src={images[activeImageIdx]?.display_url}
                  alt={selectedPart.name}
                  className="w-full h-full object-cover"
                  style={images[activeImageIdx]?.rotation ? { transform: `rotate(${images[activeImageIdx].rotation}deg)` } : undefined}
                />
                {images.length > 1 && (
                  <>
                    {images[activeImageIdx]?.is_primary ? (
                      <div className="absolute top-2 left-2 flex items-center gap-1 px-1.5 py-0.5 rounded bg-warning-500/90 text-on-solid text-xs font-medium pointer-events-none">
                        <Star size={10} fill="currentColor" />
                        Primary
                      </div>
                    ) : (
                      <button
                        onClick={async () => {
                          const imgId = images[activeImageIdx]?.id;
                          if (!imgId || !onSetPrimaryImage || settingPrimary) return;
                          setSettingPrimary(true);
                          try {
                            await onSetPrimaryImage(imgId);
                          } finally {
                            setSettingPrimary(false);
                          }
                        }}
                        disabled={settingPrimary}
                        className="absolute top-2 left-2 flex items-center gap-1 px-1.5 py-0.5 rounded bg-scrim/60 text-on-solid text-xs font-medium hover:bg-scrim/80 disabled:bg-disabled-bg disabled:text-disabled-fg disabled:border-disabled-border disabled:cursor-not-allowed transition-colors"
                      >
                        <Star size={10} />
                        {settingPrimary ? "Setting…" : "Make primary"}
                      </button>
                    )}
                    <button
                      onClick={() => showImage(activeImageIdx - 1)}
                      className="absolute left-1.5 top-1/2 -translate-y-1/2 p-1 rounded-full bg-scrim/50 text-on-solid opacity-0 [@media(hover:none)]:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity hover:bg-scrim/70"
                      aria-label="Previous image"
                    >
                      <ChevronLeft size={18} />
                    </button>
                    <button
                      onClick={() => showImage(activeImageIdx + 1)}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-full bg-scrim/50 text-on-solid opacity-0 [@media(hover:none)]:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity hover:bg-scrim/70"
                      aria-label="Next image"
                    >
                      <ChevronRight size={18} />
                    </button>
                    <div
                      aria-hidden="true"
                      className="absolute top-2 right-2 rounded bg-scrim/60 px-1.5 py-0.5 text-xs font-medium text-on-solid opacity-0 [@media(hover:none)]:opacity-100 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
                    >
                      {activeImageIdx + 1} / {images.length}
                    </div>
                    <span className="sr-only" role="status" aria-live="polite">
                      {imageAnnouncement}
                    </span>
                    <div className="absolute bottom-2 left-0 right-0 flex justify-center gap-1.5">
                      {images.map((_, idx) => (
                        <button
                          key={idx}
                          onClick={() => showImage(idx)}
                          className={[
                            "w-1.5 h-1.5 rounded-full transition-colors",
                            idx === activeImageIdx ? "bg-on-solid" : "bg-on-solid/40 hover:bg-on-solid/70",
                          ].join(" ")}
                          aria-label={`Image ${idx + 1}`}
                        />
                      ))}
                    </div>
                  </>
                )}
                {onRotateImage && (
                  <button
                    onClick={() => {
                      const imgId = images[activeImageIdx]?.id;
                      if (imgId) onRotateImage(imgId);
                    }}
                    className="absolute bottom-2 right-2 p-1.5 rounded bg-scrim/60 text-on-solid hover:bg-scrim/80 transition-colors opacity-0 [@media(hover:none)]:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                    title="Rotate 90° clockwise"
                  >
                    <RotateCw size={14} />
                  </button>
                )}
              </div>
            )}

            <div className="space-y-3">
              <label className="space-y-1 block">
                <span className="text-xs text-subtle uppercase tracking-wide">Name</span>
                <input
                  value={editForm.name}
                  onChange={(event) =>
                    onEditChange({ ...editForm, name: event.target.value })
                  }
                  className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-body placeholder:text-subtle focus:outline-none focus:ring-1 focus:ring-border-hover"
                  placeholder="Part name"
                />
              </label>

              <div className="space-y-1">
                <span className="text-xs text-subtle uppercase tracking-wide">Tags</span>
                <div>
                  <TagChips tags={selectedPart?.tags ?? []} emptyLabel="No tags" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="text-xs text-subtle uppercase tracking-wide">Location</span>
                  <select
                    value={editForm.location_id}
                    onChange={(event) =>
                      onEditChange({
                        ...editForm,
                        location_id: event.target.value,
                      })
                    }
                    className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-body focus:outline-none focus:ring-1 focus:ring-border-hover"
                  >
                    <option value="">No location</option>
                    {locations.map((location) => (
                      <option key={location.id} value={location.id}>
                        {locationLabels.get(location.id) || location.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 block">
                  <span className="text-xs text-subtle uppercase tracking-wide">Status</span>
                  <select
                    value={editForm.status}
                    onChange={(event) =>
                      onEditChange({
                        ...editForm,
                        status: event.target.value === "confirmed" ? "confirmed" : "draft",
                      })
                    }
                    className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-body focus:outline-none focus:ring-1 focus:ring-border-hover"
                  >
                    <option value="draft">draft</option>
                    <option value="confirmed">confirmed</option>
                  </select>
                </label>

                <label className="space-y-1 block">
                  <span className="text-xs text-subtle uppercase tracking-wide">Quantity</span>
                  <input
                    type="number"
                    min={0}
                    {...quantityField}
                    className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-body focus:outline-none focus:ring-1 focus:ring-border-hover"
                  />
                </label>
              </div>

              <label className="space-y-1 block">
                <span className="text-xs text-subtle uppercase tracking-wide">Description</span>
                <textarea
                  value={editForm.description}
                  onChange={(event) =>
                    onEditChange({ ...editForm, description: event.target.value })
                  }
                  rows={4}
                  className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-body placeholder:text-subtle focus:outline-none focus:ring-1 focus:ring-border-hover"
                  placeholder="Optional notes"
                />
              </label>

            </div>
          </div>

          {/* Footer Actions - Sticky */}
          <div className="border-t border-border p-4 bg-canvas sticky bottom-0">
            <div className="flex items-center gap-2">
              <button
                onClick={onClose}
                className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2.5 rounded-md border border-border-focus bg-surface-2 text-heading hover:bg-surface-3 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                onClick={onSave}
                disabled={!hasDirtyChanges || savingDetail}
                className={[
                  "flex-1 inline-flex items-center justify-center gap-1 px-3 py-2.5 rounded-md border transition-colors disabled:bg-disabled-bg disabled:text-disabled-fg disabled:border-disabled-border disabled:cursor-not-allowed text-sm font-semibold",
                  hasDirtyChanges
                    ? "border-success-500 bg-success-600 text-on-solid hover:bg-success-500"
                    : "border-border-strong bg-surface text-subtle",
                ].join(" ")}
              >
                <Save size={14} />
                {savingDetail ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
