import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import {
  ArrowLeft, Camera, Check, ChevronDown, ChevronRight, Images, Keyboard, Loader2, MapPin, Plus, Sparkles, X,
} from "lucide-react";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { toast } from "sonner";
import { DraftPhotoViewer } from "../components/ui/DraftPhotoViewer";
import { HintSheet, LocationSheet, TagSheet } from "../components/ui/PhoneSheets";
import { outlinedActionButtonClasses, solidActionButtonClasses } from "../components/ui/buttonStyles";
import { useNumericField } from "../hooks/useNumericField";
import { useSavePreferences } from "../hooks/useSavePreferences";
import { useSwipe } from "../hooks/useSwipe";
import { MAX_PHOTOS, type AddPageBootstrapResponse } from "../lib/addItem";
import { apiRequest } from "../lib/api";
import { MIN_NAME_LENGTH, minimumLengthMessage } from "../lib/constraints";
import {
  addDraftPhotos, canIdentify, discardDraft, dismissAdded, draftHasContent, getItemDraft, identifyDraft, isAddPageOpen,
  openItemDraft, otherSuggestions, pickSuggestion, reopenPending, retryPending, saveDraft, saveDraftAndNext,
  setAddPageOpen, setDraftName, setRunTags, startDraft, updateDraft, useItemDraft, type DraftSource, type ItemDraft,
} from "../lib/itemDraft";
import { buildLocationDisplayLabel } from "../lib/locationHierarchy";
import { resolveHintId, toItemTags, validTagIds } from "../lib/tags";
import type { Tag } from "../lib/types";
import { useCurrentUser } from "../lib/UserContext";

/** What is open, kept in the browser history so that Back closes one thing at a time. */
interface AddView {
  step?: "form";
  sheet?: "location" | "tags" | "hint";
  photo?: number;
}

const ROW =
  "flex min-h-12 w-full items-center gap-2.5 rounded-xl border border-border bg-surface px-3.5 py-1.5 text-left text-base text-body disabled:text-disabled-fg disabled:cursor-not-allowed";
const CHIP = "inline-flex min-h-11 max-w-full items-center gap-2 rounded-md border border-border-strong bg-surface-2 px-3 text-[15px] text-body";
const FIELD =
  "w-full rounded-lg border border-border-strong bg-canvas px-3.5 py-2.5 text-base text-body outline-none focus:border-border-focus";
const LABEL = "mt-3.5 mb-1 block text-sm text-muted";
const ICON_BUTTON = "grid size-12 shrink-0 place-items-center rounded-lg";

const SOURCE_ICON = { camera: Camera, gallery: Images, none: Keyboard };

/** How "Save and next" starts the next item: as this one was. */
const nextSource = (draft: ItemDraft): DraftSource => (draft.photos.length > 0 ? draft.source : "none");

export function PhoneAddPage() {
  const currentUser = useCurrentUser();
  const savePreferences = useSavePreferences();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const location = useLocation();
  const view = (location.state ?? {}) as AddView;
  const viewRef = useRef(view);
  viewRef.current = view;
  const { draft, pending, added, tagIds } = useItemDraft();

  const [boot, setBoot] = useState<AddPageBootstrapResponse | null>(null);
  const [bootFailed, setBootFailed] = useState(false);
  const [bootTry, setBootTry] = useState(0);
  const [locationId, setLocationId] = useState("");
  const [hintId, setHintId] = useState("");
  // "No photo" shows the form in the same tap, before the history entry: only then does the keyboard open.
  const [openingForm, setOpeningForm] = useState(false);
  const [nameError, setNameError] = useState("");
  const [detailsFor, setDetailsFor] = useState<number | null>(null);

  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const isNewRun = useRef<boolean | null>(null);
  const mounted = useRef(false);

  const tags = boot?.tags ?? [];
  const locations = useMemo(() => boot?.locations ?? [], [boot]);
  const hints = boot?.hints ?? [];
  const llm = boot?.ai_settings.configs.find((config) => config.id === boot.ai_settings.default_llm_id)
    ?? boot?.ai_settings.configs.find((config) => config.is_default)
    ?? boot?.ai_settings.configs[0];
  const showForm = draft !== null && (view.step === "form" || openingForm);
  const selectedLocation = locations.find((row) => row.id === locationId);
  const locationLabel = selectedLocation ? buildLocationDisplayLabel(selectedLocation, locations) : "";

  function open(next: AddView) {
    navigate({ pathname: location.pathname, search: location.search }, { state: next });
  }

  function openForm() {
    if (viewRef.current.step !== "form") open({ step: "form" });
  }

  /** From another page: the start screen and then the form, so Back works as always. */
  function openKept() {
    navigate("/add");
    navigate("/add", { state: { step: "form" } });
  }

  const goBack = () => navigate(-1);

  useEffect(() => {
    mounted.current = true;
    setAddPageOpen(true);
    if (isNewRun.current === null) {
      isNewRun.current = openItemDraft(currentUser.id, navigationType === "POP");
      // A form entry without its item, for example after a reload: go to the start screen below it.
      const { step, sheet, photo } = viewRef.current;
      if (step === "form" && !getItemDraft().draft) navigate(sheet || photo !== undefined ? -2 : -1);
    }
    return () => {
      mounted.current = false;
      setAddPageOpen(false);
      // A moment later, because development mode closes and opens every page once.
      window.setTimeout(() => {
        const kept = getItemDraft().draft;
        if (isAddPageOpen() || !draftHasContent(kept) || kept.saving) return;
        toast("Unfinished item kept", {
          action: {
            label: "Open",
            onClick: openKept,
          },
        });
      }, 0);
    };
    // Only on arrival and on leaving.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;
    setBootFailed(false);
    apiRequest<AddPageBootstrapResponse>("/api/items/bootstrap")
      .then((data) => {
        if (cancelled) return;
        setBoot(data);
        setHintId(resolveHintId(data.hints, currentUser.preferred_add_hint_id));
        const preferred = currentUser.preferred_add_location_id ?? "";
        setLocationId((current) => current || (data.locations.some((row) => row.id === preferred) ? preferred : ""));
        const wanted = new URLSearchParams(location.search).get("tag")?.trim().toLowerCase();
        const requested = isNewRun.current && wanted ? data.tags.find((tag) => tag.name.trim().toLowerCase() === wanted) : undefined;
        const chosen = getItemDraft().tagIds;
        setRunTags(validTagIds(data.tags, requested && !chosen.includes(requested.id) ? [...chosen, requested.id] : chosen));
      })
      .catch(() => {
        if (!cancelled) setBootFailed(true);
      });
    return () => {
      cancelled = true;
    };
    // The saved choices count on arrival only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bootTry]);

  useEffect(() => {
    setOpeningForm(false);
  }, [location.key]);

  useEffect(() => {
    setNameError("");
  }, [draft?.key, draft?.name]);

  function takeFiles(input: HTMLInputElement, source: DraftSource) {
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (files.length === 0) return;
    // On the start screen an empty leftover is not the item these photos belong to.
    if (!showForm && !draftHasContent(getItemDraft().draft)) startDraft(source);
    addDraftPhotos(files, source);
    openForm();
  }

  function startWithoutPhoto() {
    flushSync(() => {
      startDraft("none");
      setOpeningForm(true);
    });
    nameInput.current?.focus();
    openForm();
  }

  function chooseLocation(id: string) {
    setLocationId(id);
    void savePreferences({ preferred_add_location_id: id || null });
    goBack();
  }

  function chooseHint(id: string) {
    setHintId(id);
    const isDefault = hints.find((hint) => hint.id === id)?.is_default ?? false;
    void savePreferences({ preferred_add_hint_id: isDefault || !id ? null : id });
    goBack();
  }

  function hasName(): boolean {
    const name = draft?.name.trim() ?? "";
    if (name.length >= MIN_NAME_LENGTH) return true;
    setNameError(name ? minimumLengthMessage("Name") : "Type a name first");
    nameInput.current?.focus();
    return false;
  }

  async function save() {
    if (!hasName()) return;
    const item = await saveDraft(locationId);
    if (!item) return;
    toast.success("Item saved", { description: item.name });
    // The user may have gone somewhere else meanwhile.
    if (!mounted.current || viewRef.current.step !== "form") return;
    const index = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (index >= 2) navigate(-2); // past the start screen, to where Add was opened
    else navigate("/items", { replace: true });
  }

  function saveAndNext() {
    if (!draft || !hasName()) return;
    const source = nextSource(draft);
    saveDraftAndNext(locationId);
    // The camera and the keyboard only open during the tap itself, so saving goes on in the background.
    if (source === "none") {
      nameInput.current?.focus();
      return;
    }
    (source === "camera" ? cameraInput : galleryInput).current?.click();
    goBack();
  }

  function discard() {
    const hadContent = draftHasContent(draft);
    const { undo, forget } = discardDraft();
    if (viewRef.current.step === "form") goBack();
    if (!hadContent) {
      forget();
      return;
    }
    toast("Item discarded", {
      action: {
        label: "Undo",
        onClick: () => {
          if (!undo()) return;
          if (mounted.current) openForm();
          else openKept();
        },
      },
      onDismiss: forget,
      onAutoClose: forget,
    });
  }

  function editFailed(key: number) {
    const row = reopenPending(key);
    if (!row) return;
    setLocationId(row.locationId);
    openForm();
  }

  function leave() {
    const index = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (index > 0) goBack();
    else navigate("/items", { replace: true });
  }

  const overlayOpen = view.sheet !== undefined || (view.photo !== undefined && Boolean(draft?.photos.length));

  const runLines = (
    <>
      {bootFailed && (
        <ProblemRow text="Your tags and locations did not load.">
          <ProblemAction onClick={() => setBootTry((n) => n + 1)}>Try again</ProblemAction>
        </ProblemRow>
      )}
      {pending.filter((row) => row.failed).map((row) => (
        <ProblemRow key={row.draft.key} text={`“${row.draft.name.trim()}” was not saved.`}>
          <ProblemAction onClick={() => retryPending(row.draft.key)}>Try again</ProblemAction>
          {!draftHasContent(draft) && <ProblemAction onClick={() => editFailed(row.draft.key)}>Edit</ProblemAction>}
        </ProblemRow>
      ))}
      {added && <AddedRow key={added.id} name={added.name} onOpen={() => navigate(`/items/${added.id}/edit`)} />}
    </>
  );

  const locationRow = (
    <button type="button" disabled={!boot} onClick={() => open({ ...view, sheet: "location" })} className={ROW}>
      <MapPin size={20} className="shrink-0 text-success-300" aria-hidden />
      <span className="min-w-0 flex-1 break-words">{locationLabel || "Choose location"}</span>
      <ChevronRight size={20} className="shrink-0 text-muted" aria-hidden />
    </button>
  );

  const removeTag = (id: string) => setRunTags(tagIds.filter((other) => other !== id));

  return (
    <div className="fixed inset-0 z-40 bg-canvas text-base">
      <div inert={overlayOpen} className="mx-auto flex h-full max-w-lg flex-col">
        <header className="flex h-14 shrink-0 items-center gap-1 border-b border-border bg-surface px-1.5">
          <button type="button" aria-label="Back" onClick={showForm ? goBack : leave} className={`${ICON_BUTTON} text-heading`}>
            <ArrowLeft size={22} aria-hidden />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-lg font-semibold text-heading">Add item</h1>
          {showForm && (
            <button type="button" disabled={draft.saving} onClick={discard} className="min-h-11 px-3 font-semibold text-danger-300 disabled:text-disabled-fg disabled:cursor-not-allowed">
              Discard
            </button>
          )}
        </header>

        {showForm ? (
          <>
            <div inert={draft.saving} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
              {runLines}
              <div className="flex gap-2.5 overflow-x-auto">
                {draft.photos.map((photo, index) => (
                  <button
                    key={photo.id}
                    type="button"
                    aria-label={`Open photo ${index + 1}`}
                    onClick={() => open({ ...view, photo: index })}
                    className="size-18 shrink-0 overflow-hidden rounded-lg bg-surface-2"
                  >
                    <img src={photo.url} alt="" className="size-full object-cover" />
                  </button>
                ))}
                {draft.photos.length < MAX_PHOTOS && (
                  <button
                    type="button"
                    onClick={() => (nextSource(draft) === "gallery" ? galleryInput : cameraInput).current?.click()}
                    className="flex size-18 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border-strong text-xs text-body"
                  >
                    {nextSource(draft) === "gallery" ? <Images size={20} aria-hidden /> : <Camera size={20} aria-hidden />}
                    Add photo
                  </button>
                )}
              </div>

              {llm && draft.photos.length > 0 && (
                <div className="mt-3 grid gap-2.5">
                  {draft.ai.status === "busy" ? (
                    <p role="status" className="flex min-h-11 items-center gap-2 text-muted">
                      <Loader2 size={18} className="animate-spin" aria-hidden />
                      Identifying…
                    </p>
                  ) : (
                    <>
                      {hints.length > 1 && (
                        <button type="button" onClick={() => open({ ...view, sheet: "hint" })} className={ROW}>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm text-muted">AI hint</span>
                            <span className="block truncate">{hints.find((hint) => hint.id === hintId)?.name}</span>
                          </span>
                          <ChevronRight size={20} className="shrink-0 text-muted" aria-hidden />
                        </button>
                      )}
                      {draft.ai.status === "failed" && (
                        <div role="status">
                          <p className="text-danger-300">Couldn’t identify this.</p>
                          {draft.ai.error && <p className="line-clamp-4 break-words text-sm text-muted">{draft.ai.error}</p>}
                        </div>
                      )}
                      {canIdentify(draft, hintId) && (
                        <div>
                          <button
                            type="button"
                            onClick={() => void identifyDraft(llm, hintId)}
                            className={`${solidActionButtonClasses("brand")} min-h-12 w-full justify-center px-4 !text-base`}
                          >
                            <Sparkles size={20} aria-hidden />
                            {{ idle: "Identify with AI", failed: "Try again", done: "Identify again" }[draft.ai.status]}
                          </button>
                          <p className="mt-1.5 text-center text-[13px] text-muted">
                            Sends {draft.photos.length > 1 ? "these photos" : "this photo"} to your AI service
                          </p>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              <label htmlFor="add-name" className={LABEL}>Name</label>
              <input
                id="add-name"
                ref={nameInput}
                value={draft.name}
                onChange={(event) => setDraftName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur(); // hide the keyboard
                }}
                enterKeyHint="done"
                autoComplete="off"
                aria-invalid={nameError !== ""}
                aria-describedby={nameError ? "add-name-error" : undefined}
                className={FIELD}
              />
              {nameError && <p id="add-name-error" role="alert" className="mt-1 text-sm text-danger-300">{nameError}</p>}

              <Suggestions draft={draft} />

              <p className={LABEL}>Location</p>
              {locationRow}

              <p className={LABEL}>Tags</p>
              <div className="flex flex-wrap gap-1.5">
                <TagButtons tags={tags} ids={tagIds} onRemove={removeTag} />
                <button type="button" disabled={!boot} onClick={() => open({ ...view, sheet: "tags" })} className={`${CHIP} border-dashed disabled:text-disabled-fg disabled:cursor-not-allowed`}>
                  <Plus size={16} aria-hidden />
                  Add tags
                </button>
              </div>

              <button
                type="button"
                aria-expanded={detailsFor === draft.key}
                onClick={() => setDetailsFor(detailsFor === draft.key ? null : draft.key)}
                className={`${ROW} mt-3.5`}
              >
                <span className="min-w-0 flex-1">Description, quantity and status</span>
                {detailsFor === draft.key
                  ? <ChevronDown size={20} className="shrink-0 text-muted" aria-hidden />
                  : <ChevronRight size={20} className="shrink-0 text-muted" aria-hidden />}
              </button>
              {detailsFor === draft.key && <Details key={draft.key} draft={draft} />}
            </div>

            <footer className="shrink-0 border-t border-border bg-surface px-4 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))]">
              {draft.saveError && <p role="alert" className="mb-2 text-sm text-danger-300">{draft.saveError}</p>}
              <div className="flex gap-2.5">
                <button
                  type="button"
                  disabled={draft.saving}
                  onClick={() => void save()}
                  className={`${outlinedActionButtonClasses("positive")} min-h-12 min-w-26 justify-center gap-1.5 px-4 font-semibold`}
                >
                  {draft.saving && <Loader2 size={18} className="animate-spin" aria-hidden />}
                  Save
                </button>
                <button
                  type="button"
                  disabled={draft.saving}
                  onClick={saveAndNext}
                  className={`${solidActionButtonClasses("positive")} min-h-12 min-w-0 flex-1 justify-center px-4 !text-base !font-semibold`}
                >
                  <SourceIcon source={nextSource(draft)} />
                  Save and next
                </button>
              </div>
            </footer>
          </>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            {runLines}
            {draftHasContent(draft) ? (
              <section aria-label="Unfinished item" className="rounded-xl border border-border bg-surface p-3.5">
                <p className="text-sm text-muted">Unfinished item</p>
                <div className="mt-2 flex items-center gap-3">
                  {draft.photos[0] && <img src={draft.photos[0].url} alt="" className="size-16 shrink-0 rounded-lg object-cover" />}
                  <p className="min-w-0 flex-1 break-words font-semibold text-heading">{draft.name.trim() || "No name yet"}</p>
                </div>
                <div className="mt-3 flex gap-2.5">
                  <button type="button" disabled={draft.saving} onClick={discard} className={`${outlinedActionButtonClasses("danger")} min-h-12 justify-center px-4 font-semibold`}>
                    Discard
                  </button>
                  <button type="button" onClick={openForm} className={`${solidActionButtonClasses("positive")} min-h-12 flex-1 justify-center px-4 !text-base !font-semibold`}>
                    Continue
                  </button>
                </div>
              </section>
            ) : (
              <>
                {locationRow}
                {tagIds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    <TagButtons tags={tags} ids={tagIds} onRemove={removeTag} />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => cameraInput.current?.click()}
                  className="flex min-h-45 w-full flex-1 flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-border-strong bg-surface text-xl font-semibold text-heading"
                >
                  <Camera size={56} strokeWidth={1.5} aria-hidden />
                  Take photo
                </button>
                <div className="flex gap-3">
                  <button type="button" onClick={() => galleryInput.current?.click()} className={`${outlinedActionButtonClasses("neutral")} min-h-13 flex-1 justify-center gap-2 px-3 font-semibold`}>
                    <Images size={20} aria-hidden />
                    From gallery
                  </button>
                  <button type="button" onClick={startWithoutPhoto} className={`${outlinedActionButtonClasses("neutral")} min-h-13 flex-1 justify-center gap-2 px-3 font-semibold`}>
                    <Keyboard size={20} aria-hidden />
                    No photo
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {view.photo !== undefined && draft && draft.photos.length > 0 && (
        <DraftPhotoViewer photos={draft.photos} startIndex={view.photo} onClose={goBack} />
      )}
      {view.sheet === "location" && (
        <LocationSheet locations={locations} selectedId={locationId} onSelect={chooseLocation} onClose={goBack} />
      )}
      {view.sheet === "tags" && (
        <TagSheet
          tags={tags}
          selectedIds={tagIds}
          onChange={setRunTags}
          onCreated={(tag) => setBoot((current) => current && { ...current, tags: [...current.tags, tag] })}
          onClose={goBack}
        />
      )}
      {view.sheet === "hint" && <HintSheet hints={hints} selectedId={hintId} onSelect={chooseHint} onClose={goBack} />}

      <input
        ref={cameraInput}
        type="file"
        accept="image/*"
        capture="environment"
        aria-label="Camera"
        className="hidden"
        onChange={(event) => takeFiles(event.currentTarget, "camera")}
      />
      <input
        ref={galleryInput}
        type="file"
        accept="image/*"
        multiple
        aria-label="Gallery"
        className="hidden"
        onChange={(event) => takeFiles(event.currentTarget, "gallery")}
      />
    </div>
  );
}

function SourceIcon({ source }: { source: DraftSource }) {
  const Icon = SOURCE_ICON[source];
  return <Icon size={20} className="shrink-0" aria-hidden />;
}

function ProblemRow({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div role="alert" className="mb-1 flex min-h-11 flex-wrap items-center gap-x-1 text-[15px] text-danger-300">
      <span className="min-w-0 break-words">{text}</span>
      {children}
    </div>
  );
}

function ProblemAction({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <button type="button" onClick={onClick} className="min-h-11 px-2 font-semibold underline underline-offset-2">{children}</button>;
}

/** What the last "Save and next" saved. A tap opens it; a sideways swipe or the cross takes it away. */
function AddedRow({ name, onOpen }: { name: string; onOpen: () => void }) {
  const swipe = useSwipe({ onPrev: dismissAdded, onNext: dismissAdded });
  return (
    <div role="status" {...swipe} className="flex shrink-0 items-center text-[15px]">
      <button type="button" onClick={onOpen} className="flex min-h-11 min-w-0 flex-1 items-center gap-1.5 text-left text-success-300">
        <Check size={20} className="shrink-0" aria-hidden />
        <span className="min-w-0 truncate">Added {name}</span>
      </button>
      <button type="button" aria-label="Dismiss" onClick={dismissAdded} className={`${ICON_BUTTON} text-muted`}>
        <X size={20} aria-hidden />
      </button>
    </div>
  );
}

function TagButtons({ tags, ids, onRemove }: { tags: Tag[]; ids: string[]; onRemove: (id: string) => void }) {
  return toItemTags(tags, ids).map((tag) => (
    <button key={tag.id} type="button" aria-label={`Remove tag ${tag.name}`} onClick={() => onRemove(tag.id)} className={CHIP}>
      <span className="min-w-0 truncate">{tag.name}</span>
      <X size={16} className="shrink-0 text-muted" aria-hidden />
    </button>
  ));
}

function Suggestions({ draft }: { draft: ItemDraft }) {
  const others = draft.ai.status === "done" ? otherSuggestions(draft) : [];
  if (others.length === 0) return null;
  return (
    <div role="group" aria-label="Other suggestions" className="mt-2.5">
      <p className="mb-1.5 text-[15px] text-muted">Or is it one of these?</p>
      <div className="flex flex-wrap gap-2">
        {others.map(({ index, name }) => (
          <button
            key={index}
            type="button"
            onClick={() => pickSuggestion(index)}
            className={`${outlinedActionButtonClasses("neutral")} min-h-11 max-w-full px-3 py-1.5 text-left text-[15px]`}
          >
            <span className="min-w-0 break-words">{name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Details({ draft }: { draft: ItemDraft }) {
  const quantity = useNumericField(draft.quantity, (value) => updateDraft({ quantity: value }), { min: 0, fallback: 0 });
  return (
    <>
      <label htmlFor="add-description" className={LABEL}>Description</label>
      <textarea
        id="add-description"
        rows={4}
        value={draft.description}
        onChange={(event) => updateDraft({ description: event.target.value })}
        className={FIELD}
      />
      <label htmlFor="add-quantity" className={LABEL}>Quantity</label>
      <input id="add-quantity" type="number" inputMode="numeric" min={0} {...quantity} className={FIELD} />
      <label htmlFor="add-status" className={LABEL}>Status</label>
      <select
        id="add-status"
        value={draft.status}
        onChange={(event) => updateDraft({ status: event.target.value as ItemDraft["status"] })}
        className={FIELD}
      >
        <option value="draft">Draft</option>
        <option value="confirmed">Confirmed</option>
      </select>
    </>
  );
}
