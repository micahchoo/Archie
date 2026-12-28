// What a removal says before and after it happens, and how a removed thing finds its place again.
import type { Section } from "@render/core";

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

const quoted = (names: readonly string[]): string => names.map((n) => `“${n}”`).join(", ");

/** The sections that a removal leaves without their item, as one sentence. Null = no section shows these items. */
export function sectionsLosing(ids: ReadonlySet<string>, sections: readonly Section[]): string | null {
  const names = sections.flatMap((s, i) => (ids.has(s.objectId) ? [s.title || `Section ${i + 1}`] : []));
  if (names.length === 0) return null;
  const [these, them] = ids.size === 1 ? ["this item", "it"] : ["these items", "them"];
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
