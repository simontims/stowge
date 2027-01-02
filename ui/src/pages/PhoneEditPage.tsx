import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Camera, ChevronRight, Images, Loader2, MapPin, Plus, Sparkles, X } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { BottomSheet } from "../components/ui/BottomSheet";
import { LocationSheet, TagSheet } from "../components/ui/PhoneSheets";
import { PhotoViewer } from "../components/ui/PhotoViewer";
import { outlinedActionButtonClasses, solidActionButtonClasses } from "../components/ui/buttonStyles";
import { CHIP, FIELD, ICON_BUTTON, LABEL, PHOTO_TILE, ROW, SCREEN, SCREEN_BAR, SCREEN_FOOTER } from "../components/ui/phoneStyles";
import { useNumericField } from "../hooks/useNumericField";
import type { AddPageBootstrapResponse } from "../lib/addItem";
import { apiRequest } from "../lib/api";
import { MIN_NAME_LENGTH, minimumLengthMessage } from "../lib/constraints";
import { imageStateSignature } from "../lib/format";
import {
  isSameForm, mainPhotoFirst, newLocalId, saveItemForm, saveItemImages, toDraftImages, toEditForm,
  type AiCandidate, type ContentsEntry, type DraftImage, type EditForm, type ItemDetail, type ItemImage,
} from "../lib/itemEdit";
import { buildLocationDisplayLabel } from "../lib/locationHierarchy";
import { useLeave } from "../lib/phone";
import { toItemTags } from "../lib/tags";
import { useBeforeUnload } from "../lib/useBeforeUnload";

/** What is open, kept in the browser history so that Back closes one thing at a time. */
interface EditView {
  /** An extra entry of this page. Back leaves that entry first, so the page is still here to ask about
   *  unsaved changes. */
  guard?: boolean;
  sheet?: "location" | "tags";
  photo?: number;
  /** The open row of the contents. */
  entry?: string;
}

interface Loaded {
  item: ItemDetail;
  form: EditForm;
  images: DraftImage[];
}

export function PhoneEditPage({ itemId }: { itemId: string }) {
  const navigate = useNavigate();
  const leave = useLeave();
  const location = useLocation();
  const view = (location.state ?? {}) as EditView;

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [boot, setBoot] = useState<AddPageBootstrapResponse | null>(null);
  const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState<EditForm | null>(null);
  const [images, setImages] = useState<DraftImage[]>([]);
  const [savedImages, setSavedImages] = useState<ItemImage[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [nameError, setNameError] = useState("");
  const [asking, setAsking] = useState(false);
  const [newEntry, setNewEntry] = useState<ContentsEntry | null>(null);

  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const objectUrls = useRef<string[]>([]);

  const tags = boot?.tags ?? [];
  const locations = useMemo(() => boot?.locations ?? [], [boot]);
  const place = locations.find((row) => row.id === form?.location_id);

  const formChanged = loaded !== null && form !== null && !isSameForm(form, loaded.form);
  const imagesChanged = loaded !== null && imageStateSignature(images) !== imageStateSignature(loaded.images);
  const dirty = formChanged || imagesChanged;
  useBeforeUnload(dirty);

  function open(next: EditView) {
    navigate({ pathname: location.pathname, search: location.search }, { state: next });
  }
  const goBack = () => navigate(-1);
  const patch = (change: Partial<EditForm>) => setForm((current) => current && { ...current, ...change });

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiRequest<ItemDetail>(`/api/items/${itemId}`),
      apiRequest<AddPageBootstrapResponse>("/api/items/bootstrap"),
    ])
      .then(([item, options]) => {
        if (cancelled) return;
        const first = { item, form: toEditForm(item), images: mainPhotoFirst(item.images) };
        setLoaded(first);
        setForm(first.form);
        setImages(first.images);
        setSavedImages(item.images);
        setBoot(options);
      })
      .catch((err: Error) => {
        if (!cancelled) setLoadError(err.message === "Not found" ? "This item is not in Stowge any more." : err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [itemId]);

  useEffect(() => () => objectUrls.current.forEach((url) => URL.revokeObjectURL(url)), []);

  /* ---- Leaving ---- */

  const somethingOpen = view.sheet !== undefined || view.photo !== undefined || view.entry !== undefined;
  const guarded = useRef(false);
  const leaving = useRef(false);
  useEffect(() => {
    if (!loaded || somethingOpen) return;
    if (view.guard) {
      guarded.current = true;
    } else if (!guarded.current) {
      // Before the first change, not after it: Chrome's Back button skips the page when it gets a new entry
      // after a Back (closing a photo or a sheet) and before the next tap.
      open({ guard: true });
    } else if (dirty && !leaving.current) {
      // Back was pressed on the guard entry. Return to it: a new one could be skipped.
      if (!saving) setAsking(true);
      navigate(1);
    } else {
      leave(`/items/${itemId}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, location.key]);

  function exit() {
    leaving.current = true;
    if (view.guard) goBack(); // the effect above goes on from there
    else leave(`/items/${itemId}`);
  }

  function requestExit() {
    if (dirty) setAsking(true);
    else exit();
  }

  async function save() {
    setAsking(false);
    if (!form || saving) return;
    if (!dirty) {
      exit();
      return;
    }
    const name = form.name.trim();
    if (name.length < MIN_NAME_LENGTH) {
      setNameError(name ? minimumLengthMessage("Name") : "Type a name first");
      nameInput.current?.focus();
      return;
    }
    setSaving(true);
    setError("");
    try {
      if (formChanged) await saveItemForm(itemId, form);
      if (imagesChanged) {
        await saveItemImages(itemId, images, savedImages, (left, saved) => {
          setImages(left);
          setSavedImages(saved);
        });
      }
      exit();
    } catch (err) {
      setError((err as Error).message || "The changes were not saved.");
      setSaving(false);
    }
  }

  /* ---- Photos ---- */

  function takeFiles(input: HTMLInputElement) {
    const added = toDraftImages(Array.from(input.files ?? []));
    input.value = "";
    objectUrls.current.push(...added.map((image) => image.display_url));
    setImages((current) => withMainFirst([...current, ...added]));
  }

  const photoActions = {
    makeMain: (index: number) => setImages((current) => withMainFirst([current[index], ...current.filter((_, other) => other !== index)])),
    rotate: (index: number) =>
      setImages((current) => current.map((image, other) => (other === index ? { ...image, rotation: ((image.rotation ?? 0) + 90) % 360 } : image))),
    remove: (index: number) => setImages((current) => withMainFirst(current.filter((_, other) => other !== index))),
  };

  /* ---- Contents ---- */

  const entry = form?.contents.find((row) => row.id === view.entry) ?? (newEntry?.id === view.entry ? newEntry : undefined);

  function patchEntry(row: ContentsEntry, change: Partial<ContentsEntry>) {
    const next = { ...row, ...change };
    setForm((current) => {
      if (!current) return current;
      const known = current.contents.some((other) => other.id === row.id);
      return { ...current, contents: known ? current.contents.map((other) => (other.id === row.id ? next : other)) : [...current.contents, next] };
    });
  }

  function addEntry() {
    // Not in the form until something is typed: an empty row is not a change.
    const row = { id: newLocalId(), name: "", quantity: 1, note: null };
    setNewEntry(row);
    open({ ...view, entry: row.id });
  }

  // A row needs a name. When its sheet closes without one, a new row goes away and an old one keeps its name.
  useEffect(() => {
    if (view.entry !== undefined || !loaded) return;
    setForm((current) => {
      if (!current || current.contents.every((row) => row.name.trim())) return current;
      const contents = current.contents
        .map((row) => (row.name.trim() ? row : { ...row, name: loaded.form.contents.find((old) => old.id === row.id)?.name ?? "" }))
        .filter((row) => row.name);
      return { ...current, contents };
    });
  }, [view.entry, loaded]);

  const overlayOpen = somethingOpen || asking;

  return (
    <div className={SCREEN}>
      <div inert={overlayOpen} className="mx-auto flex h-full max-w-lg flex-col">
        <header className={SCREEN_BAR}>
          <button type="button" aria-label="Back" disabled={saving} onClick={requestExit} className={`${ICON_BUTTON} text-heading disabled:text-disabled-fg disabled:cursor-not-allowed`}>
            <ArrowLeft size={22} aria-hidden />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-lg font-semibold text-heading">Edit item</h1>
        </header>

        {!form || !loaded ? (
          loadError ? (
            <p role="alert" className="px-4 py-10 text-center text-muted">{loadError}</p>
          ) : (
            <div role="status" aria-label="Loading" className="flex justify-center py-12">
              <Loader2 size={24} className="animate-spin text-subtle" aria-hidden />
            </div>
          )
        ) : (
          <>
            <main inert={saving} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
              <div className="flex gap-2.5 overflow-x-auto">
                {images.map((image, index) => (
                  <button
                    key={image.id}
                    type="button"
                    aria-label={`Open photo ${index + 1}`}
                    onClick={() => open({ ...view, photo: index })}
                    className="size-18 shrink-0 overflow-hidden rounded-lg bg-surface-2"
                  >
                    <img
                      src={image.thumb_url}
                      alt=""
                      className="size-full object-cover"
                      style={image.rotation ? { transform: `rotate(${image.rotation}deg)` } : undefined}
                    />
                  </button>
                ))}
                <button type="button" onClick={() => cameraInput.current?.click()} className={PHOTO_TILE}>
                  <Camera size={20} aria-hidden />
                  Take photo
                </button>
                <button type="button" onClick={() => galleryInput.current?.click()} className={PHOTO_TILE}>
                  <Images size={20} aria-hidden />
                  Gallery
                </button>
              </div>

              {boot && boot.ai_settings.configs.length > 0 && savedImages.length > 0 && (
                <AiHelp itemId={itemId} hasNewPhotos={images.some((image) => image.is_local)} form={form} onUse={patch} />
              )}

              <label htmlFor="edit-name" className={LABEL}>Name</label>
              <input
                id="edit-name"
                ref={nameInput}
                value={form.name}
                onChange={(event) => {
                  setNameError("");
                  patch({ name: event.target.value });
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur(); // hide the keyboard
                }}
                enterKeyHint="done"
                autoComplete="off"
                aria-invalid={nameError !== ""}
                aria-describedby={nameError ? "edit-name-error" : undefined}
                className={FIELD}
              />
              {nameError && <p id="edit-name-error" role="alert" className="mt-1 text-sm text-danger-300">{nameError}</p>}

              <p className={LABEL}>Location</p>
              <button type="button" onClick={() => open({ ...view, sheet: "location" })} className={ROW}>
                <MapPin size={20} className="shrink-0 text-success-300" aria-hidden />
                <span className="min-w-0 flex-1 break-words">{place ? buildLocationDisplayLabel(place, locations) : "Choose location"}</span>
                <ChevronRight size={20} className="shrink-0 text-muted" aria-hidden />
              </button>

              <p className={LABEL}>Tags</p>
              <div className="flex flex-wrap gap-1.5">
                {toItemTags(tags, form.tag_ids).map((tag) => (
                  <button
                    key={tag.id}
                    type="button"
                    aria-label={`Remove tag ${tag.name}`}
                    onClick={() => patch({ tag_ids: form.tag_ids.filter((id) => id !== tag.id) })}
                    className={CHIP}
                  >
                    <span className="min-w-0 truncate">{tag.name}</span>
                    <X size={16} className="shrink-0 text-muted" aria-hidden />
                  </button>
                ))}
                <button type="button" onClick={() => open({ ...view, sheet: "tags" })} className={`${CHIP} border-dashed`}>
                  <Plus size={16} aria-hidden />
                  Add tags
                </button>
              </div>

              <label htmlFor="edit-quantity" className={LABEL}>Quantity</label>
              <QuantityInput id="edit-quantity" min={0} value={form.quantity} onChange={(quantity) => patch({ quantity })} />

              <label htmlFor="edit-description" className={LABEL}>Description</label>
              <textarea
                id="edit-description"
                rows={4}
                value={form.description}
                onChange={(event) => patch({ description: event.target.value })}
                className={FIELD}
              />

              <label htmlFor="edit-status" className={LABEL}>Status</label>
              <select
                id="edit-status"
                value={form.status}
                onChange={(event) => patch({ status: event.target.value as EditForm["status"] })}
                className={FIELD}
              >
                <option value="draft">Draft</option>
                <option value="confirmed">Confirmed</option>
              </select>

              <p className={LABEL}>Contents</p>
              <div className="grid gap-1.5">
                {form.contents.map((row) => (
                  <button key={row.id} type="button" onClick={() => open({ ...view, entry: row.id })} className={ROW}>
                    <span className="min-w-0 flex-1 break-words">
                      {row.name || "No name yet"}
                      {row.quantity > 1 && <span className="text-muted"> × {row.quantity}</span>}
                      {row.note && <span className="block text-sm text-muted">{row.note}</span>}
                    </span>
                    <ChevronRight size={20} className="shrink-0 text-muted" aria-hidden />
                  </button>
                ))}
                <button type="button" onClick={addEntry} className={`${CHIP} justify-self-start border-dashed`}>
                  <Plus size={16} aria-hidden />
                  Add contents
                </button>
              </div>

              <dl className="mt-6 text-[13px] text-subtle">
                <div>Added {new Date(loaded.item.created_at).toLocaleString()}</div>
                <div>Changed {new Date(loaded.item.updated_at).toLocaleString()}</div>
                <div className="break-all">ID {loaded.item.id}</div>
              </dl>
            </main>

            <footer className={SCREEN_FOOTER}>
              {error && <p role="alert" className="mb-2 text-sm text-danger-300">{error}</p>}
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  disabled={saving}
                  onClick={requestExit}
                  className={`${outlinedActionButtonClasses("neutral")} min-h-12 flex-auto justify-center px-4 font-semibold`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void save()}
                  className={`${solidActionButtonClasses("positive")} min-h-12 flex-auto justify-center px-4 !text-base !font-semibold`}
                >
                  {saving && <Loader2 size={18} className="animate-spin" aria-hidden />}
                  Save
                </button>
              </div>
            </footer>
          </>
        )}
      </div>

      {form && view.photo !== undefined && images.length > 0 && (
        <PhotoViewer
          photos={images.map((image) => ({ id: image.id, url: image.display_url, rotation: image.rotation }))}
          startIndex={view.photo}
          onClose={goBack}
          actions={photoActions}
        />
      )}
      {form && view.sheet === "location" && (
        <LocationSheet
          locations={locations}
          selectedId={form.location_id}
          onSelect={(id) => {
            patch({ location_id: id });
            goBack();
          }}
          onClose={goBack}
        />
      )}
      {form && view.sheet === "tags" && (
        <TagSheet
          tags={tags}
          selectedIds={form.tag_ids}
          onChange={(tag_ids) => patch({ tag_ids })}
          onCreated={(tag) => setBoot((current) => current && { ...current, tags: [...current.tags, tag] })}
          onClose={goBack}
        />
      )}
      {entry && (
        <BottomSheet title="Contents" onClose={goBack} closeLabel="Done">
          <div className="overflow-y-auto">
            <label htmlFor="entry-name" className={LABEL}>Name</label>
            <input id="entry-name" value={entry.name} autoComplete="off" onChange={(event) => patchEntry(entry, { name: event.target.value })} className={FIELD} />
            <label htmlFor="entry-quantity" className={LABEL}>Quantity</label>
            <QuantityInput id="entry-quantity" min={1} value={entry.quantity} onChange={(quantity) => patchEntry(entry, { quantity })} />
            <label htmlFor="entry-note" className={LABEL}>Note</label>
            <input id="entry-note" value={entry.note ?? ""} autoComplete="off" onChange={(event) => patchEntry(entry, { note: event.target.value || null })} className={FIELD} />
            <button
              type="button"
              onClick={() => {
                patch({ contents: form!.contents.filter((row) => row.id !== entry.id) });
                setNewEntry(null);
                goBack();
              }}
              className={`${outlinedActionButtonClasses("danger")} mt-5 min-h-12 w-full justify-center font-semibold`}
            >
              Remove from contents
            </button>
          </div>
        </BottomSheet>
      )}
      {asking && (
        <BottomSheet title="Save your changes?" onClose={() => setAsking(false)} closeLabel="Keep editing">
          <div className="grid gap-2.5">
            <button type="button" onClick={() => void save()} className={`${solidActionButtonClasses("positive")} min-h-12 justify-center !text-base !font-semibold`}>
              Save
            </button>
            <button type="button" onClick={exit} className={`${outlinedActionButtonClasses("danger")} min-h-12 justify-center font-semibold`}>
              Discard changes
            </button>
          </div>
        </BottomSheet>
      )}

      <input
        ref={cameraInput}
        type="file"
        accept="image/*"
        capture="environment"
        aria-label="Camera"
        className="hidden"
        onChange={(event) => takeFiles(event.currentTarget)}
      />
      <input ref={galleryInput} type="file" accept="image/*" multiple aria-label="Gallery" className="hidden" onChange={(event) => takeFiles(event.currentTarget)} />
    </div>
  );
}

/** The first photo is the item's main one. */
function withMainFirst(images: DraftImage[]): DraftImage[] {
  return images.map((image, index) => ({ ...image, is_primary: index === 0 }));
}

function QuantityInput({ id, min, value, onChange }: { id: string; min: number; value: number; onChange: (value: number) => void }) {
  const field = useNumericField(value, onChange, { min, fallback: min });
  return (
    <input
      id={id}
      type="number"
      inputMode="numeric"
      min={min}
      {...field}
      onChange={(event) => {
        field.onChange(event);
        // Count it at once, so that Back knows of the change while the field is still in use.
        const typed = Number.parseInt(event.target.value, 10);
        if (typed >= min) onChange(typed);
      }}
      className={FIELD}
    />
  );
}

/** Ask the AI about the saved photos, and take over what is useful. */
function AiHelp({ itemId, hasNewPhotos, form, onUse }: {
  itemId: string;
  hasNewPhotos: boolean;
  form: EditForm;
  onUse: (change: Partial<EditForm>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [answer, setAnswer] = useState<AiCandidate | null>(null);

  async function ask() {
    setBusy(true);
    setError("");
    setAnswer(null);
    try {
      const { ai } = await apiRequest<{ ai: { candidates?: AiCandidate[] } | AiCandidate | null }>(`/api/items/${itemId}/rescan?mode=one`, { method: "POST" });
      const candidate = ai && "candidates" in ai && Array.isArray(ai.candidates) ? ai.candidates[0] : (ai as AiCandidate | null);
      if (candidate?.name || candidate?.description) setAnswer(candidate);
      else setError("Couldn’t identify this.");
    } catch (err) {
      setError((err as Error).message || "Couldn’t identify this.");
    } finally {
      setBusy(false);
    }
  }

  const offers = ([["name", "name"], ["description", "description"]] as const).filter(
    ([field]) => answer?.[field]?.trim() && answer[field]?.trim() !== form[field].trim(),
  );

  return (
    <div className="mt-3">
      {busy ? (
        <p role="status" className="flex min-h-11 items-center gap-2 text-muted">
          <Loader2 size={18} className="animate-spin" aria-hidden />
          Identifying…
        </p>
      ) : (
        <>
          <button type="button" onClick={() => void ask()} className={`${outlinedActionButtonClasses("neutral")} min-h-12 w-full justify-center gap-2 px-4 font-semibold`}>
            <Sparkles size={20} aria-hidden />
            {answer ? "Identify again" : "Identify with AI"}
          </button>
          <p className="mt-1.5 text-center text-[13px] text-muted">
            {hasNewPhotos ? "Sends the saved photos to your AI service. Save first to include the new ones." : "Sends the photos to your AI service"}
          </p>
        </>
      )}
      {error && <p role="alert" className="mt-2 line-clamp-4 break-words text-sm text-danger-300">{error}</p>}
      {offers.length > 0 && (
        <div role="group" aria-label="AI suggestions" className="mt-2.5 grid gap-2">
          {offers.map(([field, label]) => (
            <div key={field} className="rounded-xl border border-border bg-surface p-3">
              <p className="text-sm text-muted">Suggested {label}</p>
              <p className="mt-0.5 break-words">{answer![field]}</p>
              <button type="button" onClick={() => onUse({ [field]: answer![field]!.trim() })} className="-mb-2 min-h-11 font-semibold text-success-300">
                Use this {label}
              </button>
            </div>
          ))}
        </div>
      )}
      {answer && offers.length === 0 && <p role="status" className="mt-2 text-center text-sm text-muted">The AI agrees with what is here.</p>}
    </div>
  );
}
