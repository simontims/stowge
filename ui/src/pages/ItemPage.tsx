import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, Loader2, MapPin, Pencil, Trash2 } from "lucide-react";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { ItemStatus } from "../components/ui/ItemFields";
import { PhotoViewer } from "../components/ui/PhotoViewer";
import { TablerIcon } from "../components/ui/TablerIcon";
import { outlinedActionButtonClasses } from "../components/ui/buttonStyles";
import { ICON_BUTTON, ROW, SCREEN, SCREEN_BAR } from "../components/ui/phoneStyles";
import { apiRequest } from "../lib/api";
import { dismissAdded, getItemDraft } from "../lib/itemDraft";
import { mainPhotoFirst, type ItemDetail } from "../lib/itemEdit";
import { showItemDeleted } from "../lib/itemEvents";
import { buildLocationDisplayLabel } from "../lib/locationHierarchy";
import { useIsPhone, useLeave } from "../lib/phone";
import { forgetListedItem } from "../lib/phoneItemList";
import type { LocationOption } from "../lib/types";

/** One item to look at, on a phone. Wider screens have the list with the item beside it, and the edit page. */
export function ItemPage() {
  const isPhone = useIsPhone();
  const { itemId = "" } = useParams<{ itemId: string }>();
  return isPhone ? <PhoneItemPage key={itemId} itemId={itemId} /> : <Navigate to={`/items/${itemId}/edit`} replace />;
}

function PhoneItemPage({ itemId }: { itemId: string }) {
  const navigate = useNavigate();
  const leave = useLeave();
  const location = useLocation();
  // The open photo is in the browser history, so that Back closes it.
  const { photo } = (location.state ?? {}) as { photo?: number };

  const [item, setItem] = useState<ItemDetail | null>(null);
  const [locationLabel, setLocationLabel] = useState("");
  const [loadError, setLoadError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiRequest<ItemDetail>(`/api/items/${itemId}`),
      apiRequest<LocationOption[]>("/api/locations").catch(() => []),
    ])
      .then(([loaded, locations]) => {
        if (cancelled) return;
        const place = locations.find((row) => row.id === loaded.location_id);
        setLocationLabel(place ? buildLocationDisplayLabel(place, locations) : loaded.location ?? "");
        setItem({ ...loaded, images: mainPhotoFirst(loaded.images) });
      })
      .catch((err: Error) => {
        if (!cancelled) setLoadError(err.message === "Not found" ? "This item is not in Stowge any more." : err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [itemId]);

  async function remove() {
    if (!item) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await apiRequest(`/api/items/${itemId}`, { method: "DELETE" });
      forgetListedItem(itemId);
      if (getItemDraft().added?.id === itemId) dismissAdded();
      showItemDeleted(itemId, item.name);
      if (mounted.current) leave("/items");
    } catch (err) {
      setDeleteError((err as Error).message || "The item was not deleted.");
      setDeleting(false);
    }
  }

  const images = item?.images ?? [];
  const viewerOpen = photo !== undefined && images.length > 0;

  return (
    <div className={SCREEN}>
      <div inert={viewerOpen} className="mx-auto flex h-full max-w-lg flex-col">
        <header className={SCREEN_BAR}>
          <button type="button" aria-label="Back" onClick={() => leave("/items")} className={`${ICON_BUTTON} text-heading`}>
            <ArrowLeft size={22} aria-hidden />
          </button>
          <span className="flex-1" />
          {item && !deleting && (
            <Link to={`/items/${itemId}/edit`} className="flex min-h-11 items-center gap-2 px-3 font-semibold text-heading">
              <Pencil size={18} aria-hidden />
              Edit
            </Link>
          )}
        </header>

        <main inert={deleting} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {loadError && <p role="alert" className="py-10 text-center text-muted">{loadError}</p>}
          {!item && !loadError && (
            <div role="status" aria-label="Loading" className="flex justify-center py-12">
              <Loader2 size={24} className="animate-spin text-subtle" aria-hidden />
            </div>
          )}
          {item && (
            <>
              <h1 className="mb-2 break-words text-[21px] font-semibold leading-tight text-heading">{item.name}</h1>

              {item.location_id ? (
                <Link to={`/items?${new URLSearchParams({ location_id: item.location_id })}`} aria-label={`Show items in ${locationLabel}`} className={ROW}>
                  <MapPin size={20} className="shrink-0 text-success-300" aria-hidden />
                  <span className="min-w-0 flex-1 break-words">{locationLabel}</span>
                  <ChevronRight size={20} className="shrink-0 text-muted" aria-hidden />
                </Link>
              ) : (
                <p className={`${ROW} !text-muted`}>
                  <MapPin size={20} className="shrink-0" aria-hidden />
                  No location
                </p>
              )}

              {images.length > 0 && (
                <PhotoStrip
                  images={images}
                  onOpen={(index) => navigate({ pathname: location.pathname, search: location.search }, { state: { photo: index } })}
                />
              )}

              {item.tags.length > 0 && (
                <ul aria-label="Tags" className="mt-3.5 flex flex-wrap gap-1.5">
                  {item.tags.map((tag) => (
                    <li key={tag.id} className="flex max-w-full items-center gap-1.5 rounded-md border border-border-strong bg-surface-2 px-2.5 py-1 text-[15px] text-body">
                      {tag.icon && <TablerIcon name={tag.icon} size={16} color={tag.color} />}
                      <span className="min-w-0 truncate">{tag.name}</span>
                    </li>
                  ))}
                </ul>
              )}

              <p className="mt-3 flex items-center gap-4 text-muted">
                Quantity {item.quantity}
                <ItemStatus status={item.status} className="text-[15px]" />
              </p>

              {item.description && <p className="mt-3 whitespace-pre-line break-words text-body">{item.description}</p>}

              {item.contents.length > 0 && (
                <section aria-labelledby="item-contents" className="mt-4">
                  <h2 id="item-contents" className="text-sm text-muted">Contents ({item.contents.length})</h2>
                  <ul className="mt-1">
                    {item.contents.map((entry) => (
                      <li key={entry.id} className="border-b border-border py-2">
                        <span className="break-words">{entry.name}</span>
                        {entry.quantity > 1 && <span className="text-muted"> × {entry.quantity}</span>}
                        {entry.note && <span className="block break-words text-sm text-muted">{entry.note}</span>}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <button
                type="button"
                disabled={deleting}
                onClick={() => void remove()}
                className={`${outlinedActionButtonClasses("danger")} mt-7 min-h-13 w-full justify-center gap-2 font-semibold`}
              >
                {deleting ? <Loader2 size={20} className="animate-spin" aria-hidden /> : <Trash2 size={20} aria-hidden />}
                Delete item
              </button>
              {deleteError && <p role="alert" className="mt-2 text-sm text-danger-300">{deleteError}</p>}
            </>
          )}
        </main>
      </div>

      {viewerOpen && (
        <PhotoViewer
          photos={images.map((image) => ({ id: image.id, url: image.display_url }))}
          startIndex={photo}
          onClose={() => navigate(-1)}
        />
      )}
    </div>
  );
}

/** One photo at a time, moved with the finger. A tap opens it full screen. */
function PhotoStrip({ images, onOpen }: { images: ItemDetail["images"]; onOpen: (index: number) => void }) {
  const [index, setIndex] = useState(0);
  return (
    <div className="relative mt-2.5">
      <div
        role="group"
        aria-label="Photos"
        onScroll={(event) => setIndex(Math.round(event.currentTarget.scrollLeft / event.currentTarget.clientWidth))}
        className="flex snap-x snap-mandatory overflow-x-auto rounded-xl [scrollbar-width:none]"
      >
        {images.map((image, position) => (
          <button
            key={image.id}
            type="button"
            aria-label={`Open photo ${position + 1}`}
            onClick={() => onOpen(position)}
            className="h-62 w-full shrink-0 snap-center snap-always bg-surface-2"
          >
            <img src={image.display_url} alt="" draggable={false} className="size-full object-cover" />
          </button>
        ))}
      </div>
      {images.length > 1 && (
        <span className="pointer-events-none absolute right-2.5 bottom-2.5 rounded-xl bg-scrim/70 px-2.5 py-0.5 text-sm text-on-solid">
          {index + 1} / {images.length}
        </span>
      )}
    </div>
  );
}
