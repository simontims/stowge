export interface MatchSegment {
  text: string;
  matched: boolean;
}

/** The server finds items that have every one of these words, in any order. */
export function searchWords(query: string): string[] {
  return query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
}

/** True when every word is in at least one of the values. */
export function matchesAllWords(values: Array<string | null | undefined>, query: string): boolean {
  const text = values.map((value) => (value ?? "").toLocaleLowerCase());
  return searchWords(query).every((word) => text.some((value) => value.includes(word)));
}

export function splitMatchSegments(value: string, query: string): MatchSegment[] {
  if (!value) return [];
  // Longest first, so that "drill" wins over "dri" at the same place.
  const words = searchWords(query).sort((a, b) => b.length - a.length);
  if (words.length === 0) return [{ text: value, matched: false }];

  const pattern = new RegExp(`(${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "giu");
  return value
    .split(pattern)
    .map((text, index) => ({ text, matched: index % 2 === 1 }))
    .filter((segment) => segment.text !== "");
}

/** The part of a text around the first searched word in it, or null when it has none of them. */
export function buildCenteredExcerpt(value: string | null | undefined, query: string, targetLength: number): string | null {
  const compactValue = (value || "").replace(/\s+/g, " ").trim();
  const normalizedValue = compactValue.toLocaleLowerCase();
  const word = searchWords(query).find((candidate) => normalizedValue.includes(candidate));
  if (!compactValue || !word) return null;

  if (compactValue.length <= targetLength) return compactValue;

  const matchCenter = normalizedValue.indexOf(word) + Math.floor(word.length / 2);
  let start = Math.max(0, matchCenter - Math.floor(targetLength / 2));
  let end = Math.min(compactValue.length, start + targetLength);
  start = Math.max(0, end - targetLength);

  const prefix = start > 0 ? "..." : "";
  const suffix = end < compactValue.length ? "..." : "";

  return `${prefix}${compactValue.slice(start, end).trim()}${suffix}`;
}
