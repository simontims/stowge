import { CircleCheck, CircleDashed, ImageOff, MapPin } from "lucide-react";

/** An item has at most one location, so it is plain text with a pin, not a chip (chips mean "one of
 *  several labels", as with tags). With no location the visible part is empty and a screen reader still
 *  hears that there is none. */
export function ItemLocation({ location, className = "text-sm" }: { location: string | null | undefined; className?: string }) {
  if (!location) return <span className="sr-only">No location</span>;
  return (
    <span title={location} className={`flex min-w-0 items-center gap-1.5 text-secondary ${className}`}>
      <MapPin size={13} className="shrink-0" aria-hidden="true" />
      <span className="truncate">{location}</span>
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

/** What an item without a picture shows in the list: a quiet tile with a faint "no photo" glyph, the same size
 *  as a photo so rows stay aligned. It carries no text and is hidden from screen readers (the row already has
 *  the item name). The tile uses the third surface shade, because the second one matches the page in the
 *  light theme and would vanish. */
export function NoImage({ className = "h-10 w-10", iconClass = "h-5 w-5" }: { className?: string; iconClass?: string }) {
  return (
    <span aria-hidden="true" className={`flex shrink-0 items-center justify-center rounded border border-border bg-surface-3 text-subtle ${className}`}>
      <ImageOff className={iconClass} aria-hidden="true" />
    </span>
  );
}
