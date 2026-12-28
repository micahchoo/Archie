// The one search of every search field, in Studio and in the reader. A text is found when each typed word is in it,
// in any order: as a whole word, its start, or a part of it. Capitals and accents do not count. Words in quotation
// marks are looked for as they stand, next to each other. As in Zotero.

/** NFKD-fold: decompose, strip combining marks, lowercase — so accent/case differences don't block a match. */
export function foldForSearch(s: string): string {
  return s.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

export interface Search {
  /** Is all that was typed in this text? The text is folded already (foldForSearch). An empty search is in every text. */
  finds(folded: string): boolean;
  /** Is it there as it was typed, as one phrase? For a list that is ordered by how well a text fits. */
  findsPhrase(folded: string): boolean;
}

const oneSpace = (s: string) => s.replace(/\s+/g, " ").trim();
// Word and phones type curly marks. A phrase without its second mark is still being typed.
const QUOTED = /["“”„«»]([^"“”„«»]*)(?:["“”„«»]|$)/g;

function startsNumber(text: string, part: string): boolean {
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + 1)) {
    let before = at - 1;
    while (text[before] === "0") before--;
    if (!/\d/.test(text[before] ?? "")) return true;
  }
  return false;
}

let last: { query: string; search: Search } | undefined; // a list asks for the same query once for each row

export function searchFor(query: string): Search {
  if (last?.query === query) return last.search;
  const phrases: string[] = [];
  const rest = foldForSearch(query).replace(QUOTED, (_, words: string) => { phrases.push(oneSpace(words)); return " "; });
  const parts = [...phrases, ...rest.split(/\s+/)].filter(Boolean);
  // Beside another word a number counts from its first digit: "plate 1" is plate 1 and 10, and not 21. Zeros before it
  // are no digits of it ("scan 42" finds scan_0042).
  const has = (text: string, part: string) => (parts.length > 1 && /^\d/.test(part) ? startsNumber(text, part) : text.includes(part));
  const phrase = oneSpace(foldForSearch(query).replace(/["“”„«»]/g, " "));
  const search: Search = {
    finds: (folded) => parts.every((p) => has(folded, p)),
    findsPhrase: (folded) => folded.includes(phrase),
  };
  last = { query, search };
  return search;
}

/** `searchFor` for one text that is not folded yet. A long list folds its texts once and keeps them. */
export function matchesTitle(title: string, query: string): boolean {
  return searchFor(query).finds(foldForSearch(title));
}
