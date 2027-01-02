import { splitMatchSegments } from "../../lib/itemSearch";

/** A text with the searched words marked. */
export function HighlightedText({ text, query }: { text: string; query: string }) {
  return splitMatchSegments(text, query).map((segment, index) =>
    segment.matched ? (
      <mark key={index} className="rounded-sm bg-warning-300/15 px-0.5 text-warning-100">{segment.text}</mark>
    ) : (
      <span key={index}>{segment.text}</span>
    ),
  );
}
