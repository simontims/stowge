import { useId, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { Filter } from "lucide-react";
import clsx from "clsx";
import { ShortcutIcon } from "../ui/ShortcutIcon";
import {
  END_OF_LIST,
  buildShortcutFilterSearch,
  isShortcutFilterActive,
  type ShortcutFilter,
  type TagRef,
} from "../../lib/shortcutFilters";

interface PinnedFilterListProps {
  filters: ShortcutFilter[];
  tags: TagRef[];
  /** True until the filters have been loaded; the "No filters yet" note waits for that. */
  loading?: boolean;
  /** Drag to reorder. Off in the mobile drawer, where HTML drag and drop does not work. */
  draggable?: boolean;
  onReorder?: (sourceId: string, targetId: string, position: "before" | "after") => void;
  /** data-tour value for the first filter, so a tour can point at it. */
  firstItemTourId?: string;
  /** data-tour value for the Filters heading. Only one list on the page may pass it (the desktop
   *  sidebar), so a tour never sees two elements with the same target. */
  headingTourId?: string;
  /** Rows at least 44px tall, for the mobile drawer. */
  touch?: boolean;
  /** Icon-only layout for the collapsed sidebar: the name moves to title and aria-label. */
  collapsed?: boolean;
}

/** The "Filters" section of the menu: the user's pinned filters as one ordered list under a heading
 *  (the heading is not a link; filters, tags and AI hints are managed in Settings). */
export function PinnedFilterList({ filters, tags, loading = false, draggable = false, onReorder, firstItemTourId, headingTourId, touch = false, collapsed = false }: PinnedFilterListProps) {
  const location = useLocation();
  const headingId = useId();
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<{ targetId: string; position: "before" | "after" } | null>(null);

  function finishDrag() {
    setDraggingId(null);
    setDropIndicator(null);
  }

  return (
    <>
    <h2
      id={headingId}
      data-tour={headingTourId}
      title={collapsed ? "Filters" : undefined}
      aria-label={collapsed ? "Filters" : undefined}
      className={clsx(
        "sticky top-0 z-10 flex items-center py-2 mx-2 text-sm font-normal text-muted bg-surface",
        collapsed ? "justify-center px-0" : "gap-3 px-3",
        touch && "min-h-11",
      )}
    >
      <Filter size={16} className="shrink-0" />
      {!collapsed && <span>Filters</span>}
    </h2>
    {!collapsed && !loading && filters.length === 0 && (
      <Link to="/settings" replace={touch} className={clsx("mx-2 mt-1 block rounded-md px-3 py-1.5 text-xs text-subtle hover:text-secondary", touch && "flex min-h-11 items-center")}>
        No filters yet. Add one in Settings.
      </Link>
    )}
    <ul className="mt-1 space-y-0.5 px-2" aria-labelledby={headingId}>
      {filters.map((shortcut, index) => {
        const isActive =
          location.pathname === "/items" && isShortcutFilterActive(shortcut, location.search, tags);

        return (
          <li
            key={shortcut.id}
            data-testid={`pinned-${shortcut.id}`}
            draggable={draggable}
            onDragStart={
              draggable
                ? (event) => {
                    setDraggingId(shortcut.id);
                    setDropIndicator(null);
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", shortcut.id);
                  }
                : undefined
            }
            onDragEnd={draggable ? finishDrag : undefined}
            onDragOver={
              draggable
                ? (event) => {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    const rect = event.currentTarget.getBoundingClientRect();
                    const position = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
                    setDropIndicator({ targetId: shortcut.id, position });
                  }
                : undefined
            }
            onDrop={
              draggable
                ? (event) => {
                    event.preventDefault();
                    const sourceId = draggingId || event.dataTransfer.getData("text/plain");
                    const insertPosition =
                      dropIndicator?.targetId === shortcut.id ? dropIndicator.position : "before";
                    if (sourceId && sourceId !== shortcut.id) {
                      onReorder?.(sourceId, shortcut.id, insertPosition);
                    }
                    finishDrag();
                  }
                : undefined
            }
            className={clsx("relative rounded-md", !collapsed && "ml-5", draggingId === shortcut.id ? "opacity-60" : "opacity-100")}
          >
            {dropIndicator?.targetId === shortcut.id && dropIndicator.position === "before" && (
              <div data-testid="drop-indicator" className="absolute -top-0.5 left-0 right-0 h-0.5 rounded bg-info-400" />
            )}
            <NavLink
              to={{ pathname: "/items", search: buildShortcutFilterSearch(shortcut, tags) }}
              replace={touch}
              data-tour={index === 0 ? firstItemTourId : undefined}
              title={collapsed ? shortcut.name : undefined}
              aria-label={collapsed ? shortcut.name : undefined}
              className={clsx(
                "flex items-center rounded-md text-sm transition-colors",
                collapsed ? "justify-center px-0 py-2" : "gap-2 px-3 py-1.5",
                touch && "min-h-11",
                isActive
                  ? "bg-selected text-heading"
                  : "text-subtle hover:bg-surface-2/40 hover:text-secondary",
              )}
            >
              <ShortcutIcon filter={shortcut} size={collapsed ? 16 : 14} />
              {!collapsed && <span className="truncate">{shortcut.name}</span>}
            </NavLink>
            {dropIndicator?.targetId === shortcut.id && dropIndicator.position === "after" && (
              <div data-testid="drop-indicator" className="absolute -bottom-0.5 left-0 right-0 h-0.5 rounded bg-info-400" />
            )}
          </li>
        );
      })}

      {draggable && draggingId && (
        <li
          aria-hidden="true"
          onDragOver={(event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            setDropIndicator({ targetId: END_OF_LIST, position: "after" });
          }}
          onDrop={(event) => {
            event.preventDefault();
            const sourceId = draggingId || event.dataTransfer.getData("text/plain");
            if (sourceId) onReorder?.(sourceId, END_OF_LIST, "after");
            finishDrag();
          }}
          className="ml-5 h-3 rounded-md"
        >
          {dropIndicator?.targetId === END_OF_LIST && (
            <div data-testid="drop-indicator" className="mt-1 h-0.5 rounded bg-info-400" />
          )}
        </li>
      )}
    </ul>
    </>
  );
}
