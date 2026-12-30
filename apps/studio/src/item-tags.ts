// Tags of items. A tag is a Subject of the item (dcterms:subject), one entry for each, so visitors and other programs
// read it with the item's other details and nothing new is stored.
import type { MetadataEntry } from "@render/core";
import { atCommas } from "./commas.js";
import type { DetailsPatches } from "./details-edits.js";

interface Tagged { metadata?: readonly MetadataEntry[] | undefined }

const TAG = "dcterms:subject";
const same = (tag: string) => tag.trim().normalize("NFC").toLowerCase();
const tagsOf = ({ metadata = [] }: Tagged) => metadata.filter((m) => m.property === TAG).map((m) => m.value.trim()).filter(Boolean);
const once = (tags: readonly string[]) => tags.filter((t, i) => tags.findIndex((other) => same(other) === same(t)) === i);

/** What was typed, with commas between: as the tags of a note. */
export const tagsFrom = (typed: string): string[] => once(atCommas(typed));

/** The details of each item that lacks one of the tags: what it had, and what it lacked (Tropy: AddTags in
 *  commands/item/tags.js). A spreadsheet can bring more tags in one field, with ";" between: those count too. */
export function addTags(items: readonly (Tagged & { id: string })[], tags: readonly string[]): DetailsPatches {
  return new Map(items.flatMap((o) => {
    const has = new Set(tagsOf(o).flatMap((t) => [t, ...t.split(";")]).map(same));
    const lacks = tags.filter((t) => !has.has(same(t))).map((value): MetadataEntry => ({ property: TAG, value }));
    if (lacks.length === 0) return [];
    const metadata = [...(o.metadata ?? [])], last = metadata.map((m) => m.property).lastIndexOf(TAG);
    metadata.splice(last < 0 ? metadata.length : last + 1, 0, ...lacks);
    return [[o.id, { metadata }] as const];
  }));
}

/** One thing gets one word: a tag that differs only in capitals from one in use takes the spelling in use. */
export function spellingIn(known: readonly string[]): (tag: string) => string {
  const spelt = new Map([...known].reverse().map((tag) => [same(tag), tag]));
  return (tag) => spelt.get(same(tag)) ?? tag;
}
export interface Respelt { from: string; to: string }
/** “Wedding” becomes “wedding”, because that spelling is in use. Empty when nothing is respelt. */
export function respeltLine(changed: readonly Respelt[]): string {
  const all = [...new Map(changed.map((c) => [c.from, c])).values()];
  return all.length === 0 ? "" : `${all.slice(0, 3).map((c) => `“${c.from}” becomes “${c.to}”`).join(", ")}${all.length > 3 ? `, and ${all.length - 3} more change too` : ""}: ${all.length === 1 ? "that spelling is" : "those spellings are"} in use.`;
}

/** The tags that these items have, the most used first. */
export function tagsInUse(items: readonly Tagged[]): string[] {
  const uses = new Map<string, { tag: string; n: number }>();
  for (const tag of items.flatMap(tagsOf)) {
    const use = uses.get(same(tag));
    if (use) use.n += 1; else uses.set(same(tag), { tag, n: 1 });
  }
  return [...uses.values()].sort((a, b) => b.n - a.n || a.tag.localeCompare(b.tag)).map((u) => u.tag);
}
