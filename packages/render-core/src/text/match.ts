// The one search of every search field, in Studio and in the reader. A text is found when each typed word is in it,
// in any order: as a whole word, its start, or a part of it. Capitals and accents do not count. Words in quotation
// marks are looked for as they stand, next to each other. As in Zotero.

/** The letters that Unicode does not take apart, and what a person types for them. */
const PLAIN: Record<string, string> = { "ł": "l", "ø": "o", "đ": "d", "ð": "d", "ħ": "h", "ŧ": "t", "ı": "i", "ß": "ss", "æ": "ae", "œ": "oe", "þ": "th",
  "ى": "ي", "ی": "ي", "ے": "ي", "ک": "ك", "ة": "ه", "ہ": "ه", "ھ": "ه", "ە": "ه", "ٱ": "ا" };
const NOT_PLAIN = new RegExp(`[${Object.keys(PLAIN).join("")}]`, "g");

/** Digits of every script as 0 to 9. Unicode has the ten of a script one after the other (The Unicode Standard, 4.6). */
export function plainDigits(s: string): string {
  return s.replace(/[^\P{Nd}0-9]/gu, (digit) => {
    let before = 0;
    while (/\p{Nd}/u.test(String.fromCodePoint(digit.codePointAt(0)! - before - 1))) before++;
    return String(before % 10);
  });
}

/** The signs that Arabic can leave away: vowels, the hamza on a letter, those of the Quran, the stretched line. Unicode calls only
 *  some of them diacritics. A sign for "no space, and not joined" stands in Persian words, and few people type it. */
const LEFT_AWAY = /[\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e8\u06ea-\u06ed\p{Cf}]/gu;

/** Take away accents, case and the special forms of letters, so that they do not block a match: "Lodz" finds "Łódź".
 *  PRIOR ART: compatibility decomposition (UAX #15) and the digits of UTR #30; for Arabic, Persian and Urdu the
 *  letters that Lucene's ArabicNormalizer and PersianNormalizer make one. */
export function foldForSearch(s: string): string {
  const plain = s.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(NOT_PLAIN, (letter) => PLAIN[letter]!);
  return /[^\0-\u05ff]/.test(plain) ? plainDigits(plain.replace(LEFT_AWAY, "")) : plain;
}

export interface Search {
  /** Is all that was typed in this text? The text is folded already (foldForSearch). An empty search is in every text. */
  finds(folded: string): boolean;
  /** The same, but a word can also be in the text of its `place`, folded too: "Box 050 scan0007" is an item of that name in
   *  the exhibit Box 050. Archivists name a thing so. When the place has all the words, they name the place, and say nothing of
   *  what is in it: else "Box 050" would find each item of the box, beside the exhibit itself. */
  findsAt(folded: string, place: string): boolean;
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

const startsWord = (text: string, word: string, isWhole = false): boolean => {
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1))
    if ((at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1]!)) && !(isWhole && /^[\p{L}\p{M}\p{N}]/u.test(text.slice(at + word.length)))) return true;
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

/** Is each part in the text or in its place, and not all of them in the place? `is`: the test of one part. */
const atPlace = <P>(parts: readonly P[], is: (part: P, text: string) => boolean) => (text: string, place: string): boolean => {
  let isAllInPlace = place !== "";
  for (const part of parts) {
    const isInPlace = place !== "" && is(part, place);
    if (!isInPlace && !is(part, text)) return false;
    isAllInPlace &&= isInPlace;
  }
  return !isAllInPlace || parts.every((part) => is(part, text));
};

/** The entries that a search finds, in the order they came in, but those that pass the first test before those that pass
 *  only the second, and so on. */
export function bestFirst<T>(entries: readonly T[], ...tests: ((entry: T) => boolean)[]): T[] {
  const groups: T[][] = tests.map(() => []);
  for (const entry of entries) groups[tests.findIndex((test) => test(entry))]?.push(entry);
  return groups.flat();
}

export function searchFor(query: string): Search {
  if (last?.query === query) return last.search;
  const { phrases, words } = partsOf(query), parts = [...phrases, ...words];
  const phrase = oneSpace(foldForSearch(query).replace(/["“”„«»]/g, " "));
  const search: Search = {
    finds: (folded) => parts.every((p) => has(folded, p, parts.length > 1)),
    findsAt: atPlace(parts, (p, text) => has(text, p, parts.length > 1)),
    findsPhrase: (folded) => folded.includes(phrase),
    close: false,
  };
  last = { query, search };
  return search;
}

/** The search for a whole list, whose texts are folded already. When nothing in it has what was typed, it forgives a slip
 *  in a word of 5 letters or more and two from 9 on, at the start of words. Not in a number, a shelf mark ("f85v") or a
 *  phrase: there each sign counts. Two lists on one screen are one list here, or one could guess beside a true find.
 *  `places`: for each text that of its place, for a list that is asked with `findsAt`. A slip in the name of a place is
 *  forgiven when that name is one of the texts too. */
export function searchIn(texts: readonly string[], query: string, places: readonly string[] = []): Search {
  const exact = searchFor(query), isIn = (search: Search) => texts.some((text, i) => search.findsAt(text, places[i] ?? ""));
  if (!query.trim() || isIn(exact)) return exact;
  const { phrases, words } = partsOf(query);
  const tests = words.map((typed) => {
    const letters = typed.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""), slips = letters.length >= 9 ? 2 : letters.length >= 5 ? 1 : 0;
    const starts = new Set<string>(); // a few, where the words that have them can be hundreds
    if (slips && /^\p{L}+$/u.test(letters)) for (const word of wordsOf(texts)) { const start = closeStart(letters, word, slips); if (start) starts.add(start); }
    const near = [...starts];
    return (text: string) => has(text, typed, words.length + phrases.length > 1) || near.some((w) => startsWord(text, w));
  });
  const all = [...phrases.map((p) => (text: string) => has(text, p, words.length + phrases.length > 1)), ...tests];
  const close: Search = { finds: (text) => all.every((t) => t(text)), findsAt: atPlace(all, (t, text) => t(text)), findsPhrase: exact.findsPhrase, close: true };
  return isIn(close) ? close : exact;
}

/** A shorter word that finds more: "boat" for "boats". A search does not take the end off a word by itself, because Archie
 *  does not know the language of a text, and each language has its own rule (Pagefind has one for each language, and takes
 *  it from the page; Lunr has the rule of English). It only offers what is there: one or two letters less, when that is a
 *  whole word in these texts. `count`: how many a query finds in the list on the screen. */
export function alsoTry(query: string, texts: readonly string[], count: (query: string) => number): { query: string; count: number } | undefined {
  const words = query.trim().split(/\s+/);
  if (query.search(QUOTED) >= 0) return undefined;
  let now: number | undefined;
  for (const typed of words) for (const less of [1, 2]) {
    const short = typed.slice(0, -less), folded = foldForSearch(short);
    if (folded.length < 2 + less || !/^[\p{L}\p{M}]+$/u.test(foldForSearch(typed)) || !texts.some((text) => startsWord(text, folded, true))) continue;
    const other = words.map((w) => (w === typed ? short : w)).join(" "), n = count(other);
    if (n > (now ??= count(query))) return { query: other, count: n };
  }
  return undefined;
}

/** `searchFor` for one text that is not folded yet. A long list folds its texts once and keeps them. */
export function matchesTitle(title: string, query: string): boolean {
  return searchFor(query).finds(foldForSearch(title));
}
