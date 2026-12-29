// Why a search shows an item whose name does not have the words: the detail that has them. The library page says "found
// in its details" for an exhibit (whyFound in gallery-data.ts); under each of thirty items those same words tell nothing.
import { foldForSearch, itemWords, type Search } from "@render/core";

export function foundLine(o: Parameters<typeof itemWords>[0], query: string, search: Search): string {
  if (!query.trim() || search.finds(foldForSearch(o.label))) return "";
  const line = itemWords({ ...o, label: "" }).split("\n").find((l) => search.finds(foldForSearch(l)));
  if (!line) return "found in its details";
  const at = foldForSearch(line).indexOf(foldForSearch(query).replace(/["“”„«»]/g, "").trim().split(/\s+/)[0]!);
  return at > 20 ? `…${line.slice(at - 13)}` : line;
}
