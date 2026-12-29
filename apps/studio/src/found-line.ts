// Why a search shows an item whose name does not have the words: the detail that has them. The library page says "found
// in its details" for an exhibit (whyFound in gallery-data.ts); under each of thirty items those same words tell nothing.
import { foldForSearch, itemWords, searchFor, searchIn, type Search } from "@render/core";
import { dateOf, isoDates } from "./item-date.js";

type Item = Parameters<typeof itemWords>[0];

/** All words of an item, folded, with its date also as 1961-04-14 where the author wrote it in another way. For searchItems. */
export function wordsToFind(o: Item): string {
  const date = dateOf(o), iso = isoDates(date);
  return foldForSearch(itemWords(o) + (iso === date ? "" : `\n${iso}`));
}

/** A search that also finds a date in another way of writing it: "April 1961" is in "1961-04-14". */
export function searchWithDates(query: string): Search {
  const search = searchFor(query), iso = isoDates(query);
  if (iso === query) return search;
  const dated = searchFor(iso);
  return { ...search, finds: (text) => search.finds(text) || dated.finds(text), findsAt: (text, place) => search.findsAt(text, place) || dated.findsAt(text, place) };
}

/** searchIn, with dates. */
export function searchItems(texts: readonly string[], query: string, places: readonly string[] = []): Search {
  const dated = searchWithDates(query);
  return texts.some((text, i) => dated.findsAt(text, places[i] ?? "")) ? dated : searchIn(texts, query, places);
}

export function foundLine(o: Item, query: string, search: Search): string {
  if (!query.trim() || search.finds(foldForSearch(o.label))) return "";
  const line = itemWords({ ...o, label: "" }).split("\n").find((l) => search.finds(foldForSearch(l)) || (l === dateOf(o) && search.finds(foldForSearch(isoDates(l)))));
  if (!line) return "found in its details";
  const at = foldForSearch(line).indexOf(foldForSearch(query).replace(/["“”„«»]/g, "").trim().split(/\s+/)[0]!);
  return at > 20 ? `…${line.slice(at - 13)}` : line;
}
