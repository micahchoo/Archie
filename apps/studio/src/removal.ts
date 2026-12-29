// What a removal says before and after it happens, and how a removed thing finds its place again.
import type { Section } from "@render/core";
import type { ExhibitMeta } from "./store.js";

/** `now` with the `gone` ones of `before` back in it, each behind the neighbour it had. Order and content that
 *  changed since the removal stay as they are. */
export function putBack<T extends { id: string }>(now: readonly T[], before: readonly T[], gone: ReadonlySet<string>): T[] {
  const out = [...now];
  before.forEach((item, i) => {
    if (!gone.has(item.id) || out.some((o) => o.id === item.id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0 && at === 0; j--) at = out.findIndex((o) => o.id === before[j]!.id) + 1;
    out.splice(at, 0, item);
  });
  return out;
}

export const quoted = (names: readonly string[]): string => names.map((n) => `“${n}”`).join(", ");

/** The sections that a removal leaves without their item, as one sentence. Null = no section shows these items. */
export const sectionsLosing = (ids: ReadonlySet<string>, sections: readonly Section[]): string | null => losing(sectionsWith(ids, sections), ids.size);

/** An item, by the exhibit that it is in: two exhibits can have an item with the same id. */
export interface ItemPlace { slug: string; objectId: string }
/** The same sentence for items of more than one exhibit, before they go to another one. */
export function sectionsLosingAcross(items: readonly ItemPlace[], exhibits: readonly Pick<ExhibitMeta, "slug" | "sections">[]): string | null {
  return losing(exhibits.flatMap((e) => sectionsWith(new Set(items.filter((i) => i.slug === e.slug).map((i) => i.objectId)), e.sections ?? [])), items.length);
}

const sectionsWith = (ids: ReadonlySet<string>, sections: readonly Section[]): string[] => sections.flatMap((s, i) => (ids.has(s.objectId) ? [s.title || `Section ${i + 1}`] : []));
function losing(names: readonly string[], items: number): string | null {
  if (names.length === 0) return null;
  const [these, them] = items === 1 ? ["this item", "it"] : ["these items", "them"];
  if (names.length === 1) return `Section ${quoted(names)} shows ${these}. The section stays, without ${them}.`;
  const shown = names.length > 4 ? `${quoted(names.slice(0, 3))} and ${names.length - 3} more` : quoted(names);
  return `${names.length} sections show ${these}: ${shown}. The sections stay, without ${them}.`;
}

/** What went with the items: “Removed “Folio 1” and its 2 notes.” */
export function removedItemsMessage(labels: readonly string[], notes: number): string {
  const what = labels.length === 1 ? quoted(labels) : `${labels.length} items`;
  const theirs = labels.length === 1 ? "its" : "their";
  return `Removed ${what}${notes === 0 ? "" : ` and ${theirs} ${notes === 1 ? "note" : `${notes} notes`}`}.`;
}

/** Where the items went: “Moved “Folio 1” to “Atlas”.” */
export const movedItemsMessage = (labels: readonly string[], to: string): string => `Moved ${labels.length === 1 ? quoted(labels) : `${labels.length} items`} to ${quoted([to])}.`;

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** What a deletion takes, before it happens. `all` = no exhibit of the author's own is left. `folder`: the one that the
 *  library saves to by itself, so the files go from there too, and an author who saved must not take it for a backup. */
export function deletionQuestion(exhibits: readonly ExhibitMeta[], all: boolean, folder: string | null = null): { title: string; takes: string; button: string } {
  const n = exhibits.length, items = exhibits.reduce((sum, e) => sum + e.objects.length, 0);
  const media = items === 0 ? "" : `${count(items, "item")} and all notes`;
  const names = exhibits.map((e) => e.title);
  const there = folder === null ? "" : ` ${n === 1 ? "It also goes" : "They also go"} from your folder “${folder}”. To keep a copy, cancel and copy that folder first.`;
  if (n === 1) return { title: `Delete ${quoted(names)}?`, takes: `${media && `It goes with its ${media}.`}${there}`.trim(), button: "Delete exhibit" };
  const shown = n > 4 ? `${quoted(names.slice(0, 3))} and ${n - 3} more` : quoted(names);
  return {
    title: `Delete ${all ? "all " : ""}${n} exhibits?`,
    takes: `${shown}${media && `, with their ${media}`}.${there}`,
    button: `Delete ${n} exhibits`,
  };
}

/** What went: “Deleted “Star charts” and its 3 items.” */
export function deletedExhibitsMessage(exhibits: readonly ExhibitMeta[]): string {
  if (exhibits.length > 1) return `Deleted ${exhibits.length} exhibits.`;
  const { title, objects } = exhibits[0]!;
  const name = title.length > 50 ? `${title.slice(0, 48).trimEnd()}…` : title; // the line lies over the cards
  return `Deleted “${name}”${objects.length === 0 ? "" : ` and its ${count(objects.length, "item")}`}.`;
}
