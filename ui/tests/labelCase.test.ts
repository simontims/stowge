import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** UI labels are written in sentence case: only the first word and proper nouns, acronyms and file
 *  formats are capitalised ("Add item", "Image storage", "API keys"). Capitals for display (ITEMS, table
 *  headers) come from CSS, never from typed capitals. User data (item, tag, filter names) is never altered.
 *  This scans the UI source for two or more capitalised words in a row inside a string or JSX text. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

function code(file: string): string {
  return readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

/** Capitalised words that are names, not labels. Add to this list deliberately, never to silence a label. */
const PROPER_NOUNS = new Set(["Stowge", "Tabler", "Google", "Home", "Assistant", "OpenAI", "Anthropic", "Claude", "Gemini", "Joyride"]);

/** Whole values that are stored data shared with the API, not labels: the default name of a manual backup
 *  is written into the backup's manifest by the server, so the UI must show it exactly. */
const STORED_NAMES = new Set(["Stowge Manual"]);

// "Word Word" where both start with a capital and the second has a lowercase letter, inside quotes or between tags.
const TITLE_CASE = /(?<=["'`>]|^\s+)([A-Z][A-Za-z]*)((?: [A-Z][A-Za-z]*[a-z][A-Za-z]*)+)(?=["'`<]|\s*$)/gm;

describe("UI labels are in sentence case", () => {
  it("no string or JSX text has two capitalised words in a row (outside the proper-noun list)", () => {
    const files = sources(join(__dirname, "..", "src"));
    const hits: string[] = [];
    for (const f of files) {
      const text = code(f);
      for (const m of text.matchAll(TITLE_CASE)) {
        const words = (m[1] + m[2]).split(" ");
        if (STORED_NAMES.has(m[0].trim())) continue;
        if (words.every((w, i) => i === 0 || PROPER_NOUNS.has(w))) continue;
        const line = text.slice(0, m.index).split("\n").length;
        const before = text.slice(Math.max(0, (m.index ?? 0) - 40), m.index);
        if (/className=|import |from |type |interface |tracking|font-|text-/.test(before + m[0])) continue;
        hits.push(`${f.split("/src/").pop()!}:${line}  ${m[0].trim()}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
