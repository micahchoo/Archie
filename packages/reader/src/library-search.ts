// What a search in the gallery finds: exhibits, items and notes. The titles are here from the start. The other words of
// the items, and the notes, come with `search.json` after the first typed letter (ADR-0030).
import { foldForSearch, searchFor, searchIn, whereFound, type ExhibitCard, type ImageIndexEntry, type Search, type SearchItem, type SearchNote } from "@render/core";

/** What `search.json` said. `absent`: an older Archie made the site, so its notes cannot be searched. */
export interface LibraryWords { items: readonly SearchItem[]; state: "whole" | "absent" | "failed" }

export interface FoundNote extends SearchNote { exhibitSlug: string; objectId: string; itemTitle: string }
interface Entry<T> { of: T; title: string; find: string; where: (query: string) => string | null }

/** All that a search reads, folded once: a search runs over it at each key. */
export interface Corpus { cards: Entry<ExhibitCard>[]; items: Entry<ImageIndexEntry>[]; notes: Entry<FoundNote>[]; texts: string[] }

const keyOf = (exhibitSlug: string, objectId: string) => `${exhibitSlug}/${objectId}`;
const entry = <T>(of: T, title: string, text: string, where: Entry<T>["where"]): Entry<T> => ({ of, title: foldForSearch(title), find: foldForSearch(text), where });

export function corpusOf(exhibits: readonly ExhibitCard[], images: readonly ImageIndexEntry[], words: readonly SearchItem[] = []): Corpus {
  const wordsOf = new Map(words.map((i) => [keyOf(i.exhibitSlug, i.objectId), i.words])), shown = new Set(exhibits.map((e) => e.slug));
  const cards = exhibits.map((e) => entry(e, e.title, `${e.title}\n${e.description ?? ""}`, (q) => whereFound({ label: e.title, summary: e.description }, q)));
  const items = images.map((image) => {
    const text = wordsOf.get(keyOf(image.exhibitSlug, image.objectId)) ?? image.title;
    // The file has no names of the details, so each line of it is one "detail".
    return entry(image, image.title, text, (q) => whereFound({ label: image.title, metadata: text.split("\n").map((value) => ({ value })) }, q));
  });
  const notes = words.filter((i) => shown.has(i.exhibitSlug)).flatMap((i) => (i.notes ?? []).map((n) =>
    entry({ ...n, exhibitSlug: i.exhibitSlug, objectId: i.objectId, itemTitle: i.words.split("\n", 1)[0]! }, "", [n.text, ...(n.tags ?? []).map((t) => `#${t}`)].join(" "), () => null)));
  return { cards, items, notes, texts: [...cards, ...items, ...notes].map((e) => e.find) };
}

export interface Found<T> { of: T; readonly where: string | null }
export interface LibraryHits { search: Search; cards: Found<ExhibitCard>[]; items: Found<ImageIndexEntry>[]; notes: FoundNote[] }

/** In each group those with the words in the title come first, or for notes those with the whole phrase. `guess`:
 *  forgive a typing mistake when nothing has the word. Not before the notes are here, because one of them can have it. */
export function findInLibrary({ cards, items, notes, texts }: Corpus, query: string, guess: boolean): LibraryHits {
  if (!query.trim()) return { search: searchFor(query), cards: [], items: [], notes: [] };
  const search = guess ? searchIn(texts, query) : searchFor(query);
  const inOrder = <T>(entries: readonly Entry<T>[], first: (e: Entry<T>) => boolean) => {
    const found = entries.filter((e) => search.finds(e.find));
    return [...found.filter(first), ...found.filter((e) => !first(e))];
  };
  const titled = <T>(entries: readonly Entry<T>[]): Found<T>[] => inOrder(entries, (e) => search.finds(e.title)).map((e) => ({ of: e.of, get where() { return e.where(query); } }));
  return { search, cards: titled(cards), items: titled(items), notes: inOrder(notes, (e) => search.findsPhrase(e.find)).map((e) => e.of) };
}
