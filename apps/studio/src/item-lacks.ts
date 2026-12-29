// What an item still lacks, or that it is hidden: what the "Show items" menu can show only (ShowSelect.svelte), in an
// exhibit and in All items.
export type Lack = "notes" | "name" | "licence" | "hidden" | "picture";

export const LACKS: Record<Lack, { option: string; none: string }> = {
  notes: { option: "No notes", none: "Every item has notes." },
  name: { option: "No name", none: "Every item has a name." },
  licence: { option: "No licence", none: "Every item that visitors see has a licence." },
  hidden: { option: "Hidden", none: "No item is hidden from visitors." },
  picture: { option: "Picture does not load", none: "Every picture loads." },
};

/** The name that an import gives when the source has none. Visitors read it as it is. */
const NO_NAME = "untitled object";
export const lacksName = (label: string): boolean => ["", NO_NAME].includes(label.trim().toLowerCase());

type WithRights = { rights?: string | undefined; hidden?: boolean | undefined };
/** As a visitor sees it: the reader does not show the license of an exhibit for its items (ExhibitView in packages/reader),
 *  and nobody sees a hidden item. The check before a publish leaves hidden items out too. */
export const lacksLicence = (o: WithRights): boolean => !o.rights && !o.hidden;
/** Above the items without a licence: what the list means. */
export function noLicenceMeans(all: readonly WithRights[]): string {
  const n = all.filter((o) => o.hidden && !o.rights).length;
  return `Visitors see no licence on these items, also when their exhibit has one.${n > 0 ? ` ${n} hidden ${n === 1 ? "item" : "items"} without a licence ${n === 1 ? "is" : "are"} not here.` : ""}`;
}
