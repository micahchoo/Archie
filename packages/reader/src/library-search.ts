// What a search in the gallery finds: exhibits, items, notes, and the texts of an exhibit that are on no item. The
// titles are here from the start. All other words come with `search.json` after the first typed letter (ADR-0030).
import { foldForSearch, searchFor, searchIn, whereFound, type ExhibitCard, type ImageIndexEntry, type Search, type SearchExhibit, type SearchItem, type SearchNote, type SearchText } from "@render/core";

/** What `search.json` said. An older Archie made the site where it is `absent`, and nothing but titles can be searched,
 *  or where it has only the `items` and their notes, and not the narratives and readings. */
export interface LibraryWords { items: readonly SearchItem[]; exhibits: readonly SearchExhibit[]; state: "whole" | "items" | "absent" | "failed" }
/** What a search of two sites in one gallery can say: no more than the lesser of them. */
export const lesser = (a: LibraryWords["state"], b: LibraryWords["state"]) => (["failed", "absent", "items", "whole"] as const).find((s) => s === a || s === b)!;

export interface FoundNote extends SearchNote { exhibitSlug: string; objectId: string; itemTitle: string }
export interface FoundText extends SearchText { exhibitSlug: string }
interface Entry<T> { of: T; title: string; find: string; where: (query: string) => string | null }

/** All that a search reads, folded once: a search runs over it at each key. */
export interface Corpus { cards: Entry<ExhibitCard>[]; items: Entry<ImageIndexEntry>[]; notes: Entry<FoundNote>[]; texts: Entry<FoundText>[]; all: string[] }

const keyOf = (exhibitSlug: string, objectId: string) => `${exhibitSlug}/${objectId}`;
const entry = <T>(of: T, title: string, text: string, where: Entry<T>["where"]): Entry<T> => ({ of, title: foldForSearch(title), find: foldForSearch(text), where });

export function corpusOf(exhibits: readonly ExhibitCard[], images: readonly ImageIndexEntry[], words: readonly SearchItem[] = [], more: readonly SearchExhibit[] = []): Corpus {
  const wordsOf = new Map(words.map((i) => [keyOf(i.exhibitSlug, i.objectId), i.words])), shown = new Set(exhibits.map((e) => e.slug));
  // The file has no names of the details, so each line of them is one "detail".
  const details = (lines: string) => lines.split("\n").filter(Boolean).map((value) => ({ value })), detailsOf = new Map(more.map((e) => [e.slug, e.words]));
  const cards = exhibits.map((e) => {
    const own = detailsOf.get(e.slug) ?? "";
    return entry(e, e.title, [e.title, e.description, own].filter(Boolean).join("\n"), (q) => whereFound({ label: e.title, summary: e.description, metadata: details(own) }, q));
  });
  const items = images.map((image) => {
    const text = wordsOf.get(keyOf(image.exhibitSlug, image.objectId)) ?? image.title;
    return entry(image, image.title, text, (q) => whereFound({ label: image.title, metadata: details(text) }, q));
  });
  const notes = words.filter((i) => shown.has(i.exhibitSlug)).flatMap((i) => (i.notes ?? []).map((n) =>
    entry({ ...n, exhibitSlug: i.exhibitSlug, objectId: i.objectId, itemTitle: i.words.split("\n", 1)[0]! }, "", [n.text, ...(n.tags ?? []).map((t) => `#${t}`)].join(" "), () => null)));
  const texts = more.filter((e) => shown.has(e.slug)).flatMap((e) => (e.texts ?? []).map((t) => entry({ ...t, exhibitSlug: e.slug }, t.title, `${t.title}\n${t.text}`, () => null)));
  return { cards, items, notes, texts, all: [...cards, ...items, ...notes, ...texts].map((e) => e.find) };
}

export interface Found<T> { of: T; readonly where: string | null }
export interface LibraryHits { search: Search; cards: Found<ExhibitCard>[]; items: Found<ImageIndexEntry>[]; notes: FoundNote[]; texts: FoundText[] }

/** In each group those with the words in the title come first, or for notes those with the whole phrase. `guess`:
 *  forgive a typing mistake when nothing has the word. Not before the notes are here, because one of them can have it. */
export function findInLibrary({ cards, items, notes, texts, all }: Corpus, query: string, guess: boolean): LibraryHits {
  if (!query.trim()) return { search: searchFor(query), cards: [], items: [], notes: [], texts: [] };
  const search = guess ? searchIn(all, query) : searchFor(query);
  const inOrder = <T>(entries: readonly Entry<T>[], first: (e: Entry<T>) => boolean) => {
    const found = entries.filter((e) => search.finds(e.find));
    return [...found.filter(first), ...found.filter((e) => !first(e))];
  };
  const titled = <T>(entries: readonly Entry<T>[]): Found<T>[] => inOrder(entries, (e) => search.finds(e.title)).map((e) => ({ of: e.of, get where() { return e.where(query); } }));
  return { search, cards: titled(cards), items: titled(items), notes: inOrder(notes, (e) => search.findsPhrase(e.find)).map((e) => e.of), texts: titled(texts).map((t) => t.of) };
}
