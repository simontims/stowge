import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Plus, Search, X } from "lucide-react";
import { Link, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { TopbarContent } from "../components/layout/TopbarSlot";
import { HighlightedText } from "../components/ui/HighlightedText";
import { ItemLocation, ItemStatus, NoImage } from "../components/ui/ItemFields";
import { TagFilterSheet } from "../components/ui/PhoneSheets";
import { TagChip } from "../components/ui/TagChips";
import { outlinedActionButtonClasses, solidActionButtonClasses } from "../components/ui/buttonStyles";
import { useDebounce } from "../hooks/useDebounce";
import { useLatestRequest } from "../hooks/useLatestRequest";
import { useRememberTag } from "../hooks/useRememberTag";
import { apiRequest } from "../lib/api";
import { useItemEvents } from "../lib/itemEvents";
import { buildCenteredExcerpt, matchesAllWords } from "../lib/itemSearch";
import { countLabel } from "../lib/listState";
import { recallList, rememberList } from "../lib/phoneItemList";
import { buildShortcutFilterSearch, isShortcutFilterActive } from "../lib/shortcutFilters";
import { UNTAGGED, listTags } from "../lib/tags";
import type { LocationOption, Tag } from "../lib/types";
import { usePinnedFilters } from "../lib/usePinnedFilters";
import { useCurrentUser } from "../lib/UserContext";
import type { Part } from "./ItemsPage";

/** What is open, kept in the browser history so that Back closes one thing at a time. */
interface ListView {
  sheet?: "tags";
  /** This entry was made by starting to search: emptying the search goes back to the one before. */
  searching?: boolean;
}

/** Filters that come with a link or a pinned filter. They have no control of their own here. */
const LINK_FILTERS = ["status", "site_id", "area_id", "location_id", "quantity_min", "quantity_max"];
/** The server sends at most this many. */
const MAX_ROWS = 200;
const CHIPS_PER_CARD = 2;
const EXCERPT_LENGTH = 48;
/** Several changes together, such as an import, are one reload. */
const RELOAD_DELAY_MS = 250;

/** The part of a page address that the server needs. */
function listQuery(params: URLSearchParams): string {
  const query = new URLSearchParams();
  for (const key of ["q", "tag", ...LINK_FILTERS]) {
    const value = params.get(key)?.trim();
    if (value) query.set(key, value);
  }
  return query.toString();
}

export function PhoneItemsPage() {
  const currentUser = useCurrentUser();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const location = useLocation();
  const view = (location.state ?? {}) as ListView;
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const query = listQuery(params);
  const q = params.get("q")?.trim() ?? "";
  const tag = params.get("tag")?.trim() ?? "";
  const locationId = params.get("location_id")?.trim() ?? "";
  const listKey = `${currentUser.id}|${query}`;

  const [list, setList] = useState<{ key: string; parts: Part[] } | null>(() => recallList(listKey));
  const [error, setError] = useState("");
  const [tags, setTags] = useState<Tag[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const { pinned, tags: filterTags } = usePinnedFilters();
  const beginRequest = useLatestRequest();
  const scroller = useRef<HTMLDivElement>(null);
  const scrollTop = useRef(0);
  const latest = useRef({ list, listKey });
  latest.current = { list, listKey };

  const loading = list?.key !== listKey && !error;
  useRememberTag(tag);

  /* ---- The list ---- */

  async function load() {
    const isLatest = beginRequest();
    try {
      const parts = await apiRequest<Part[]>(`/api/items${query ? `?${query}` : ""}`);
      if (!isLatest()) return;
      setError("");
      setList({ key: listKey, parts });
    } catch (err) {
      if (!isLatest()) return;
      // What is on screen stays, if it is the answer to this question.
      if (latest.current.list?.key !== listKey) setError((err as Error).message || "The items did not load.");
    }
  }
  const reload = useRef(load);
  reload.current = load;

  useEffect(() => {
    setError("");
    void reload.current();
  }, [listKey]);

  // Another question starts at the top, once its answer is here. Back starts where the user was.
  const shownKey = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!list || !scroller.current || shownKey.current === list.key) return;
    const back = shownKey.current === null && navigationType === "POP";
    shownKey.current = list.key;
    scroller.current.scrollTop = back ? (recallList(list.key)?.scrollTop ?? 0) : 0;
    scrollTop.current = scroller.current.scrollTop;
  }, [list, navigationType]);

  useEffect(() => () => {
    const { list: last } = latest.current;
    rememberList(last && { ...last, scrollTop: scrollTop.current });
  }, []);

  const reloadTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(reloadTimer.current), []);
  useItemEvents({
    onChanged: () => {
      window.clearTimeout(reloadTimer.current);
      reloadTimer.current = window.setTimeout(() => void reload.current(), RELOAD_DELAY_MS);
    },
    onReconnected: () => void reload.current(),
  });

  useEffect(() => {
    listTags().then(setTags).catch(() => {});
  }, []);
  useEffect(() => {
    if (locationId) apiRequest<LocationOption[]>("/api/locations").then(setLocations).catch(() => {});
  }, [locationId]);

  /* ---- Search: the address follows the text ---- */

  const [text, setText] = useState(q);
  const [focused, setFocused] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const settledText = useDebounce(text, 300);
  const writtenQ = useRef(q);

  function withParam(name: string, value: string): string {
    const next = new URLSearchParams(location.search);
    if (value) next.set(name, value);
    else next.delete(name);
    return next.toString();
  }

  function search(value: string) {
    const wanted = value.trim();
    if (wanted === q) return;
    writtenQ.current = wanted;
    if (!wanted && view.searching) navigate(-1);
    else if (q) navigate({ pathname: location.pathname, search: withParam("q", wanted) }, { replace: true, state: view });
    else navigate({ pathname: location.pathname, search: withParam("q", wanted) }, { state: { searching: true } });
  }

  useEffect(() => {
    // Only what was just typed: after Back or a link, the address decides.
    if (settledText === text) search(text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settledText]);

  useEffect(() => {
    if (q === writtenQ.current) return;
    writtenQ.current = q;
    setText(q);
  }, [q]);

  /** A page that opens before the pause after typing is over: put the search in the address first, for Back. */
  function keepSearch() {
    if (text.trim()) search(text);
  }

  function clearSearch() {
    setText("");
    search("");
    searchInput.current?.focus();
  }

  /* ---- Filters ---- */

  function selectTag(value: string) {
    // In place of the sheet's own entry, so Back goes to the list as it was before.
    navigate({ pathname: location.pathname, search: withParam("tag", value) }, { replace: true, state: null });
  }

  const tagLabel = tag === UNTAGGED ? "Untagged" : tag;
  const hasLinkFilter = LINK_FILTERS.some((name) => params.get(name)?.trim());
  const activeFilter = pinned.find(
    (row) => buildShortcutFilterSearch(row, filterTags) !== "" && isShortcutFilterActive(row, location.search, filterTags),
  );
  const title =
    activeFilter?.name ||
    locations.find((row) => row.id === locationId)?.name ||
    tagLabel ||
    (hasLinkFilter ? "Filtered items" : "All items");
  const addLink = tag && tag !== UNTAGGED ? `/add?${new URLSearchParams({ tag })}` : "/add";

  const parts = list?.parts ?? [];
  const isNarrowed = tag !== "" || hasLinkFilter;

  return (
    <div className="relative -m-4 flex h-[calc(100%+2rem)] flex-col">
      <TopbarContent>
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold text-heading">{title}</h1>
        {hasLinkFilter && (
          <button
            type="button"
            onClick={() => navigate({ pathname: location.pathname, search: q ? withOnly("q", q) : "" })}
            className="min-h-11 shrink-0 px-2.5 font-semibold text-success-300"
          >
            Clear
          </button>
        )}
      </TopbarContent>

      <div inert={view.sheet !== undefined} className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 px-4 pt-3 pb-2">
          <div className="relative">
            <Search size={20} className="pointer-events-none absolute left-3.5 top-3.5 text-muted" aria-hidden />
            <input
              ref={searchInput}
              type="text"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              aria-label="Search items"
              placeholder="Search items, locations, tags…"
              value={text}
              onChange={(event) => setText(event.target.value)}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur(); // hide the keyboard
              }}
              className="min-h-12 w-full rounded-lg border border-border-strong bg-surface pl-11 pr-12 text-base text-body outline-none focus:border-border-focus"
            />
            {text && (
              <button type="button" aria-label="Clear search" onClick={clearSearch} className="absolute right-0 top-0 grid size-12 place-items-center text-muted">
                <X size={20} aria-hidden />
              </button>
            )}
          </div>
          <div className="mt-2 flex items-center justify-between gap-3">
            <button
              type="button"
              aria-label={`Tag: ${tagLabel || "any"}`}
              onClick={() => navigate({ pathname: location.pathname, search: location.search }, { state: { ...view, sheet: "tags" } })}
              className="flex min-h-11 min-w-0 items-center gap-2 rounded-xl border border-border bg-surface px-3 text-base text-body"
            >
              <span className="truncate">{tagLabel || "Any tag"}</span>
              <ChevronDown size={18} className="shrink-0 text-muted" aria-hidden />
            </button>
            <p role="status" className="shrink-0 text-[15px] text-muted">
              {!loading && parts.length >= MAX_ROWS ? `First ${MAX_ROWS} items` : !error && countLabel(loading, parts.length, "item")}
            </p>
          </div>
        </div>

        <div
          ref={scroller}
          data-testid="phone-list"
          onScroll={(event) => {
            scrollTop.current = event.currentTarget.scrollTop;
          }}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))]"
        >
          {error ? (
            <div role="alert" className="py-10 text-center text-muted">
              <p className="break-words">{error}</p>
              <button type="button" onClick={() => { setError(""); void load(); }} className={`${outlinedActionButtonClasses("neutral")} mt-4 min-h-12 px-5 font-semibold`}>
                Try again
              </button>
            </div>
          ) : parts.length > 0 ? (
            <ul className="space-y-2">
              {parts.map((part) => <li key={part.id}><ItemCard part={part} query={q} onOpen={keepSearch} /></li>)}
            </ul>
          ) : (
            !loading && (
              <div className="py-10 text-center text-muted">
                <p className="break-words">
                  {q ? `No items match “${q}”` : isNarrowed ? "No items" : "No items yet. Tap “Add item” to add your first one."}
                  {isNarrowed && (tag === UNTAGGED ? " without a tag." : ` in ${title}.`)}
                  {q && !isNarrowed && "."}
                </p>
                {q && (
                  <button
                    type="button"
                    onClick={() => (isNarrowed ? navigate({ pathname: location.pathname, search: withOnly("q", q) }) : clearSearch())}
                    className={`${outlinedActionButtonClasses("neutral")} mt-4 min-h-12 px-5 font-semibold`}
                  >
                    {isNarrowed ? "Search all items" : "Clear search"}
                  </button>
                )}
              </div>
            )
          )}
        </div>

        {/* Out of the way while typing: the keyboard leaves little room for the results. */}
        {!focused && (
          <Link
            to={addLink}
            onClick={keepSearch}
            className={`${solidActionButtonClasses("positive")} absolute right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] h-14 !gap-2 !rounded-full pl-4.5 pr-5.5 !text-base !font-semibold shadow-lg`}
          >
            <Plus size={20} aria-hidden />
            Add item
          </Link>
        )}
      </div>

      {view.sheet === "tags" && <TagFilterSheet tags={tags} selected={tag} onSelect={selectTag} onClose={() => navigate(-1)} />}
    </div>
  );
}

function withOnly(name: string, value: string): string {
  return new URLSearchParams({ [name]: value }).toString();
}

function ItemCard({ part, query, onOpen }: { part: Part; query: string; onOpen: () => void }) {
  const chips = (part.tags ?? []).slice(0, CHIPS_PER_CARD);
  const more = (part.tags?.length ?? 0) - chips.length;
  // Say why the item was found when the card does not show it already.
  const visible = matchesAllWords([part.name, part.location, ...chips.map((tag) => tag.name)], query);
  const excerpt = visible
    ? null
    : buildCenteredExcerpt(part.description, query, EXCERPT_LENGTH) ?? (part.contents_match ? `Contains: ${part.contents_match}` : null);

  return (
    <Link to={`/items/${part.id}`} onClick={onOpen} className="flex min-h-22 gap-3 rounded-xl border border-border bg-surface p-2.5 active:bg-surface-2">
      {part.thumb ? (
        <img src={part.thumb} alt="" width={64} height={64} loading="lazy" decoding="async" className="size-16 shrink-0 rounded-lg bg-surface-2 object-cover" />
      ) : (
        <NoImage className="size-16" />
      )}
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 break-words font-semibold leading-tight text-heading"><HighlightedText text={part.name} query={query} /></span>
        {(part.location || part.status === "confirmed") && (
          <span className="mt-1 flex items-center justify-between gap-2">
            {part.location ? <ItemLocation location={part.location} query={query} /> : <span />}
            {part.status === "confirmed" && <ItemStatus status={part.status} className="shrink-0 text-[13px]" />}
          </span>
        )}
        {excerpt && <span className="mt-1 line-clamp-2 break-words text-sm text-muted"><HighlightedText text={excerpt} query={query} /></span>}
        {chips.length > 0 && (
          <span className="mt-1.5 flex items-center gap-1.5">
            {chips.map((tag) => <TagChip key={tag.id} tag={tag} />)}
            {more > 0 && <span className="shrink-0 text-[13px] text-muted">+{more}</span>}
          </span>
        )}
      </span>
    </Link>
  );
}
