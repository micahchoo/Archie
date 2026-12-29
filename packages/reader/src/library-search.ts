// What a search in the gallery finds: exhibits, items, notes, and the texts of an exhibit that are on no item. The
// titles are here from the start. All other words come with `search.json` after the first typed letter (ADR-0030).
import { bestFirst, foldForSearch, searchFor, searchIn, whereFound, type ExhibitCard, valueText, type ImageIndexEntry, type Search, type SearchExhibit, type SearchFile, type SearchItem, type SearchNote, type SearchText } from "@render/core";

/** What `search.json` said. An older Archie made the site where it is `absent`, and nothing but titles can be searched,
 *  or where it has only the `items` and their notes, and not the narratives and readings, or all but the credits. */
export interface LibraryWords { items: readonly Credited<SearchItem>[]; exhibits: readonly Credited<SearchExhibit>[]; state: "whole" | "no-credits" | "items" | "absent" | "failed" }
/** With the words of its credit, and not their place in the file: two sites can be in one gallery. */
export type Credited<T> = Omit<T, "credit"> & { credit?: string };
export function wordsIn({ items, exhibits, credits = [] }: SearchFile): Pick<LibraryWords, "items" | "exhibits"> {
  const read = <T extends { credit?: number }>({ credit, ...of }: T): Credited<T> => ({ ...of, ...(credit === undefined ? {} : { credit: credits[credit]! }) });
  return { items: items.map(read), exhibits: (exhibits ?? []).map(read) };
}
/** What a search of two sites in one gallery can say: no more than the lesser of them. */
export const lesser = (a: LibraryWords["state"], b: LibraryWords["state"]) => (["failed", "absent", "items", "no-credits", "whole"] as const).find((s) => s === a || s === b)!;

export interface FoundNote extends SearchNote { exhibitSlug: string; objectId: string; itemTitle: string }
export interface FoundText extends SearchText { exhibitSlug: string }
interface Entry<T> { of: T; title: string; find: string; /** The words of what it is in, folded (Search.findsAt). */ place: string; where: (query: string) => string | null }

/** All that a search reads, folded once: a search runs over it at each key. */
export interface Corpus { cards: Entry<ExhibitCard>[]; items: Entry<ImageIndexEntry>[]; notes: Entry<FoundNote>[]; texts: Entry<FoundText>[]; all: string[]; places: string[] }

const keyOf = (exhibitSlug: string, objectId: string) => `${exhibitSlug}/${objectId}`;
const entry = <T>(of: T, title: string, text: string, place: string, where: Entry<T>["where"]): Entry<T> => ({ of, title: foldForSearch(title), find: foldForSearch(text), place, where });

export function corpusOf(exhibits: readonly ExhibitCard[], images: readonly ImageIndexEntry[], words: LibraryWords["items"] = [], more: LibraryWords["exhibits"] = []): Corpus {
  const wordsOf = new Map(words.map((i) => [keyOf(i.exhibitSlug, i.objectId), i])), shown = new Map(exhibits.map((e) => [e.slug, foldForSearch(e.title)]));
  // The file has no names of the details, so each line of them is one "detail".
  const details = (lines: string) => lines.split("\n").filter(Boolean).map((value) => ({ value })), of = new Map(more.map((e) => [e.slug, e]));
  const by = (credit = "") => ({ requiredStatement: { value: credit } });
  const cards = exhibits.map((e) => {
    const { words: own = "", credit } = of.get(e.slug) ?? {};
    return entry(e, e.title, [e.title, valueText(e.description ?? ""), own, credit].filter(Boolean).join("\n"), "", (q) => whereFound({ label: e.title, summary: e.description, metadata: details(own), ...by(credit) }, q));
  });
  const items = images.map((image) => {
    const { words: text = image.title, credit = "" } = wordsOf.get(keyOf(image.exhibitSlug, image.objectId)) ?? {};
    return entry(image, image.title, `${text}\n${credit}`, shown.get(image.exhibitSlug) ?? "", (q) => whereFound({ label: image.title, metadata: details(text), ...by(credit) }, q));
  });
  const notes = words.filter((i) => i.notes?.length && shown.has(i.exhibitSlug)).flatMap((i) => {
    const place = `${foldForSearch(`${i.words}\n${i.credit ?? ""}`)}\n${shown.get(i.exhibitSlug)!}`;
    return i.notes!.map((n) => entry({ ...n, exhibitSlug: i.exhibitSlug, objectId: i.objectId, itemTitle: i.words.split("\n", 1)[0]! }, "", [n.text, ...(n.tags ?? []).map((t) => `#${t}`)].join(" "), place, () => null));
  });
  const texts = more.filter((e) => shown.has(e.slug)).flatMap((e) => (e.texts ?? []).map((t) => entry({ ...t, exhibitSlug: e.slug }, t.title, `${t.title}\n${t.text}`, shown.get(e.slug)!, () => null)));
  const every = [...cards, ...items, ...notes, ...texts];
  return { cards, items, notes, texts, all: every.map((e) => e.find), places: every.map((e) => e.place) };
}

export interface Found<T> { of: T; readonly where: string | null }
export interface LibraryHits { search: Search; cards: Found<ExhibitCard>[]; items: Found<ImageIndexEntry>[]; notes: FoundNote[]; texts: FoundText[] }

/** In each group those with the words in the title come first, or for notes those with the whole phrase, and last those that
 *  have only some of the words, and the exhibit (or the item of a note) the others. `guess`:
 *  forgive a typing mistake when nothing has the word. Not before the notes are here, because one of them can have it. */
export function findInLibrary({ cards, items, notes, texts, all, places }: Corpus, query: string, guess: boolean): LibraryHits {
  if (!query.trim()) return { search: searchFor(query), cards: [], items: [], notes: [], texts: [] };
  const search = guess ? searchIn(all, query, places) : searchFor(query);
  const inOrder = <T>(entries: readonly Entry<T>[], first: (e: Entry<T>) => boolean) =>
    bestFirst(entries, (e) => search.finds(e.find) && first(e), (e) => search.finds(e.find), (e) => search.findsAt(e.find, e.place));
  const titled = <T>(entries: readonly Entry<T>[]): Found<T>[] => inOrder(entries, (e) => search.finds(e.title)).map((e) => ({ of: e.of, get where() { return e.where(query); } }));
  return { search, cards: titled(cards), items: titled(items), notes: inOrder(notes, (e) => search.findsPhrase(e.find)).map((e) => e.of), texts: titled(texts).map((t) => t.of) };
}
