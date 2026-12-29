// The one search of every search field, in Studio and in the reader. A text is found when each typed word is in it,
// in any order: as a whole word, its start, or a part of it. Capitals and accents do not count. Words in quotation
// marks are looked for as they stand, next to each other. As in Zotero.

/** The letters that Unicode does not take apart, and what a person types for them. */
const PLAIN: Record<string, string> = { "ł": "l", "ø": "o", "đ": "d", "ð": "d", "ħ": "h", "ŧ": "t", "ı": "i", "ß": "ss", "æ": "ae", "œ": "oe", "þ": "th" };
const NOT_PLAIN = new RegExp(`[${Object.keys(PLAIN).join("")}]`, "g");

/** Take away accents, case and the special forms of letters, so that they do not block a match: "Lodz" finds "Łódź". */
export function foldForSearch(s: string): string {
  return s.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(NOT_PLAIN, (letter) => PLAIN[letter]!);
}

export interface Search {
  /** Is all that was typed in this text? The text is folded already (foldForSearch). An empty search is in every text. */
  finds(folded: string): boolean;
  /** Is it there as it was typed, as one phrase? For a list that is ordered by how well a text fits. */
  findsPhrase(folded: string): boolean;
  /** Nothing in the list has what was typed, and this search finds what is close to it (searchIn). */
  close: boolean;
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

const startsWord = (text: string, word: string): boolean => {
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) if (at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1]!)) return true;
  return false;
};

/** The shortest start of `word` that is `typed` with at most `slips` letters wrong, missing, extra or swapped with the next one. */
function closeStart(typed: string, word: string, slips: number): string | undefined {
  const n = Math.min(word.length, typed.length + slips);
  if (n < typed.length - slips) return undefined;
  let two: number[] = [], one = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= typed.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= n; j++) {
      let d = Math.min(one[j]! + 1, row[j - 1]! + 1, one[j - 1]! + (typed[i - 1] === word[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && typed[i - 1] === word[j - 2] && typed[i - 2] === word[j - 1]) d = Math.min(d, two[j - 2]! + 1);
      row.push(d);
      if (d < least) least = d;
    }
    if (least > slips) return undefined;
    two = one;
    one = row;
  }
  const end = one.findIndex((d) => d <= slips);
  return end < 0 ? undefined : word.slice(0, end);
}

/** The different words of a list, for the last list that was asked for: they are the same at each key. */
let known: { texts: readonly string[]; words: string[] } | undefined;
function wordsOf(texts: readonly string[]): string[] {
  if (known?.texts.length === texts.length && texts.every((t, i) => t === known!.texts[i])) return known.words;
  const words = new Set<string>();
  for (const text of texts) for (const word of text.match(/[\p{L}\p{N}]+/gu) ?? []) words.add(word);
  known = { texts, words: [...words].filter((w) => !/\p{N}/u.test(w)) };
  return known.words;
}

let last: { query: string; search: Search } | undefined; // a list asks for the same query once for each row

/** Beside another word a number counts from its first digit: "plate 1" is plate 1 and 10, and not 21. Zeros before it are
 *  no digits of it ("scan 42" finds scan_0042). */
const has = (text: string, part: string, besideOthers: boolean): boolean => (besideOthers && /^\d/.test(part) ? startsNumber(text, part) : text.includes(part));

/** What was typed, as folded phrases and words. */
function partsOf(query: string): { phrases: string[]; words: string[] } {
  const phrases: string[] = [];
  const rest = foldForSearch(query).replace(QUOTED, (_, words: string) => { phrases.push(oneSpace(words)); return " "; });
  return { phrases: phrases.filter(Boolean), words: rest.split(/\s+/).filter(Boolean) };
}

export function searchFor(query: string): Search {
  if (last?.query === query) return last.search;
  const { phrases, words } = partsOf(query), parts = [...phrases, ...words];
  const phrase = oneSpace(foldForSearch(query).replace(/["“”„«»]/g, " "));
  const search: Search = {
    finds: (folded) => parts.every((p) => has(folded, p, parts.length > 1)),
    findsPhrase: (folded) => folded.includes(phrase),
    close: false,
  };
  last = { query, search };
  return search;
}

/** The search for a whole list, whose texts are folded already. When nothing in it has what was typed, it forgives a slip
 *  in a word of 5 letters or more and two from 9 on, at the start of words. Not in a number, a shelf mark ("f85v") or a
 *  phrase: there each sign counts. Two lists on one screen are one list here, or one could guess beside a true find. */
export function searchIn(texts: readonly string[], query: string): Search {
  const exact = searchFor(query);
  if (!query.trim() || texts.some(exact.finds)) return exact;
  const { phrases, words } = partsOf(query);
  const tests = words.map((typed) => {
    const letters = typed.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""), slips = letters.length >= 9 ? 2 : letters.length >= 5 ? 1 : 0;
    const starts = new Set<string>(); // a few, where the words that have them can be hundreds
    if (slips && /^\p{L}+$/u.test(letters)) for (const word of wordsOf(texts)) { const start = closeStart(letters, word, slips); if (start) starts.add(start); }
    const near = [...starts];
    return (text: string) => has(text, typed, words.length + phrases.length > 1) || near.some((w) => startsWord(text, w));
  });
  const close: Search = { finds: (text) => phrases.every((p) => has(text, p, words.length + phrases.length > 1)) && tests.every((t) => t(text)), findsPhrase: exact.findsPhrase, close: true };
  return texts.some(close.finds) ? close : exact;
}

/** `searchFor` for one text that is not folded yet. A long list folds its texts once and keeps them. */
export function matchesTitle(title: string, query: string): boolean {
  return searchFor(query).finds(foldForSearch(title));
}
