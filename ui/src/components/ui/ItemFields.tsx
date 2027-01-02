import { CircleCheck, CircleDashed, MapPin } from "lucide-react";
import { HighlightedText } from "./HighlightedText";

/** An item has at most one location, so it is plain text with a pin, not a chip (chips mean "one of
 *  several labels", as with tags). With no location the visible part is empty and a screen reader still
 *  hears that there is none. */
export function ItemLocation({ location, className = "text-sm", query = "" }: {
  location: string | null | undefined;
  className?: string;
  /** Searched words to mark. */
  query?: string;
}) {
  if (!location) return <span className="sr-only">No location</span>;
  return (
    <span title={location} className={`flex min-w-0 items-center gap-1.5 text-secondary ${className}`}>
      <MapPin size={13} className="shrink-0" aria-hidden="true" />
      <span className="truncate"><HighlightedText text={location} query={query} /></span>
    </span>
  );
}

const STATUS_LABELS: Record<string, string> = { draft: "Draft", confirmed: "Confirmed" };

/** An item has exactly one status. The shape of the icon and the word carry the meaning, the colour
 *  only reinforces it: a dashed circle for a draft, a ticked circle for a confirmed item. */
export function ItemStatus({ status, className = "text-sm" }: { status: string; className?: string }) {
  const confirmed = status === "confirmed";
  const Icon = confirmed ? CircleCheck : CircleDashed;
  const label = STATUS_LABELS[status] ?? status.charAt(0).toUpperCase() + status.slice(1);
  return (
    <span className={`inline-flex items-center gap-1.5 ${className} ${confirmed ? "text-success-300" : "text-muted"}`}>
      <Icon size={13} className="shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

/** What an item without a picture shows in the list: an empty grey box with a dashed outline, the same size
 *  as a photo so rows stay aligned. It carries no text and is hidden from screen readers (the row already has
 *  the item name). Both the fill and the dashed border come from theme roles, so it works in light and dark. */
export function NoImage({ className = "h-10 w-10" }: { className?: string }) {
  return <span aria-hidden="true" className={`block shrink-0 rounded border border-dashed border-border-strong bg-surface-2 ${className}`} />;
}
