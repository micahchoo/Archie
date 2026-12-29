import { dctermsLabel } from "../model/dcterms.js";
import { valueWords } from "./markup.js";
import { foldForSearch, searchFor } from "./match.js";

interface Item { label: string; summary?: string | undefined; metadata?: readonly { property?: string; label?: string; value: string }[] | undefined; requiredStatement?: { value: string } | undefined }

/** What a search in the items reads: the title, the description, every detail value and the credit, one on each line. As
 *  written: `searchIn` and `foldForSearch` (match.ts) take away case and accents. Studio and the visitor's page
 *  both use it, so both find an item by the same words. Never the name of a file (`AObject.fileName`): this is written into
 *  copies for visitors. Studio adds that one itself. */
export function itemWords(o: Item): string {
  return [o.label, valueWords(o.summary ?? ""), ...(o.metadata ?? []).map((m) => valueWords(m.value)), creditWords(o)].filter(Boolean).join("\n");
}

/** The credit as a person reads it, or "". */
export const creditWords = (o: Pick<Item, "requiredStatement">): string => valueWords(o.requiredStatement?.value ?? "");

const typedWords = (query: string): string[] => foldForSearch(query).split(/[\s"“”„«»]+/).filter(Boolean);

/** A long text from a little before the first word that was typed, so that a cut at its end cannot hide that word. */
export function excerpt(text: string, query: string, typed = typedWords(query)): string {
  const words = text.trim().split(/\s+/), at = words.findIndex((w) => typed.some((t) => foldForSearch(w).includes(t)));
  return at > 8 ? `… ${words.slice(at - 5).join(" ")}` : words.join(" ");
}

/** Which detail of an item has what was typed ("Date: 3 May 1887"), when its title does not show it. Null when the title
 *  does, and when a typing mistake was forgiven: then no detail has the word as it was typed. */
export function whereFound(o: Item, query: string): string | null {
  const title = foldForSearch(o.label), typed = typedWords(query).filter((w) => !searchFor(w).finds(title));
  if (typed.length === 0) return null;
  const details = [{ name: "Description", value: valueWords(o.summary ?? "") }, ...(o.metadata ?? []).map((m) => ({ name: m.label ?? dctermsLabel(m.property ?? "") ?? "Details", value: valueWords(m.value) })), { name: "Credit", value: creditWords(o) }]
    .map((d) => ({ ...d, find: foldForSearch(d.value) }));
  const hit = details.find((d) => typed.every((w) => d.find.includes(w))) ?? details.find((d) => typed.some((w) => d.find.includes(w)));
  return hit ? `${hit.name}: ${excerpt(hit.value, query, typed)}` : null;
}
