import { useState, type ReactNode } from "react";
import { Check, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { BottomSheet } from "./BottomSheet";
import { TablerIcon } from "./TablerIcon";
import { buildLocationDisplayLabel } from "../../lib/locationHierarchy";
import { compareTagNames, createTag } from "../../lib/tags";
import type { AiHint, LocationOption, Tag } from "../../lib/types";

/** With more entries than this, a sheet gets a search field (places) or an "Often used" part (tags). */
const LONG_LIST = 10;
const OFTEN_USED = 5;

function OptionRow({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className="flex min-h-12 w-full items-center gap-2.5 border-b border-border py-2 text-left text-base text-body"
    >
      <span className="min-w-0 flex-1 break-words">{children}</span>
      {selected && <Check size={20} className="shrink-0 text-success-300" aria-hidden />}
    </button>
  );
}

function SearchField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="relative mb-1">
      <Search size={18} className="pointer-events-none absolute left-3.5 top-3.5 text-muted" aria-hidden />
      <input
        type="text"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        aria-label={label}
        placeholder={`${label}…`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur(); // hide the keyboard
        }}
        className="min-h-12 w-full rounded-lg border border-border-strong bg-canvas pl-11 pr-3 text-base text-body outline-none focus:border-border-focus"
      />
    </div>
  );
}

const LIST = "min-h-0 flex-1 overflow-y-auto overscroll-contain";

interface TagSheetProps {
  tags: Tag[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  onCreated: (tag: Tag) => void;
  onClose: () => void;
}

/** Choose tags from a long list: search it, or make a new one. */
export function TagSheet({ tags, selectedIds, onChange, onCreated, onClose }: TagSheetProps) {
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  // Rows keep their place while the sheet is open, so nothing moves under the finger.
  const [chosenIds, setChosenIds] = useState(selectedIds);
  const term = query.trim();
  const lower = term.toLowerCase();
  const sorted = [...tags].sort(compareTagNames);

  function toggle(id: string) {
    onChange(selectedIds.includes(id) ? selectedIds.filter((other) => other !== id) : [...selectedIds, id]);
  }

  async function create() {
    setCreating(true);
    try {
      const tag = await createTag({ name: term });
      onCreated(tag);
      onChange([...selectedIds, tag.id]);
      setChosenIds((ids) => [...ids, tag.id]);
      setQuery("");
    } catch (err) {
      toast.error((err as Error).message || "The tag was not created.");
    } finally {
      setCreating(false);
    }
  }

  const row = (tag: Tag) => (
    <OptionRow key={tag.id} selected={selectedIds.includes(tag.id)} onClick={() => toggle(tag.id)}>
      <span className="flex items-center gap-2">
        {tag.icon && <TablerIcon name={tag.icon} size={18} color={tag.color} />}
        <span className="min-w-0 break-words">{tag.name}</span>
      </span>
    </OptionRow>
  );
  const section = (title: string, rows: Tag[]) =>
    rows.length > 0 && (
      <section aria-label={title}>
        <h3 className="mt-3 mb-1 text-sm text-muted">{title}</h3>
        {rows.map(row)}
      </section>
    );

  let list: ReactNode;
  if (term) {
    const starts = (tag: Tag) => Number(tag.name.toLowerCase().startsWith(lower));
    const matches = sorted.filter((tag) => tag.name.toLowerCase().includes(lower)).sort((a, b) => starts(b) - starts(a));
    list = (
      <>
        {matches.map(row)}
        {!tags.some((tag) => tag.name.toLowerCase() === lower) && (
          <button
            type="button"
            disabled={creating}
            onClick={() => void create()}
            className="flex min-h-12 w-full items-center gap-2.5 py-2 text-left text-base text-success-300 disabled:text-disabled-fg disabled:cursor-not-allowed"
          >
            <Plus size={20} className="shrink-0" aria-hidden />
            <span className="min-w-0 break-words">Create “{term}”</span>
          </button>
        )}
      </>
    );
  } else {
    const chosen = sorted.filter((tag) => chosenIds.includes(tag.id));
    const others = sorted.filter((tag) => !chosenIds.includes(tag.id));
    const often =
      tags.length > LONG_LIST
        ? others.filter((tag) => tag.item_count > 0).sort((a, b) => b.item_count - a.item_count).slice(0, OFTEN_USED)
        : [];
    list = (
      <>
        {section("Chosen", chosen)}
        {section("Often used", often)}
        {section(chosen.length + often.length > 0 ? "All tags" : "Tags", others.filter((tag) => !often.includes(tag)))}
        {tags.length === 0 && <p className="py-4 text-sm text-muted">No tags yet. Type a name to create one.</p>}
      </>
    );
  }

  return (
    <BottomSheet title="Tags" onClose={onClose} closeLabel="Done" tall>
      <SearchField label="Find or create a tag" value={query} onChange={setQuery} />
      <div className={LIST}>{list}</div>
    </BottomSheet>
  );
}

interface LocationSheetProps {
  locations: LocationOption[];
  selectedId: string;
  onSelect: (id: string) => void;
  onClose: () => void;
}

export function LocationSheet({ locations, selectedId, onSelect, onClose }: LocationSheetProps) {
  const [query, setQuery] = useState("");
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const long = locations.length > LONG_LIST;
  const rows = locations
    .map((location) => ({ id: location.id, label: buildLocationDisplayLabel(location, locations) }))
    .filter(({ label }) => words.every((word) => label.toLowerCase().includes(word)))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));

  return (
    <BottomSheet title="Location" onClose={onClose} tall={long}>
      {long && <SearchField label="Find a location" value={query} onChange={setQuery} />}
      <div className={LIST}>
        {words.length === 0 && (
          <OptionRow selected={selectedId === ""} onClick={() => onSelect("")}>No location</OptionRow>
        )}
        {rows.map(({ id, label }) => (
          <OptionRow key={id} selected={id === selectedId} onClick={() => onSelect(id)}>{label}</OptionRow>
        ))}
        {words.length > 0 && rows.length === 0 && <p className="py-4 text-sm text-muted">No locations match.</p>}
      </div>
    </BottomSheet>
  );
}

interface HintSheetProps {
  hints: AiHint[];
  selectedId: string;
  onSelect: (id: string) => void;
  onClose: () => void;
}

export function HintSheet({ hints, selectedId, onSelect, onClose }: HintSheetProps) {
  return (
    <BottomSheet title="AI hint" onClose={onClose}>
      <p className="mb-2 text-sm text-muted">Tells the AI what kind of item to expect.</p>
      <div className={LIST}>
        {hints.map((hint) => (
          <OptionRow key={hint.id} selected={hint.id === selectedId} onClick={() => onSelect(hint.id)}>
            <span className="block">{hint.name}</span>
            {hint.text && <span className="line-clamp-2 text-sm text-muted">{hint.text}</span>}
          </OptionRow>
        ))}
      </div>
    </BottomSheet>
  );
}
