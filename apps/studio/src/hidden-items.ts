// "Hide from visitors", for one item or for many: the change, and what Archie says about it. What leaves a public copy is
// decided in one place, `publicLibrary` in render-core.
//
// Not to be mixed with "Hide from gallery" of an exhibit: that one still opens for anyone who has its address. And no
// sentence here may promise more than is true: a copy that was made before keeps what it has.
import type { HiddenReport } from "@render/core";
import type { DetailsPatches } from "./details-edits.js";
import { quoted } from "./removal.js";

export const HIDE = "Hide from visitors";
export const SHOW = "Show to visitors";
/** The sign on a hidden item. */
export const IS_HIDDEN = "Hidden from visitors";
/** Beside the button, before the first press. */
export const WHAT_HIDE_DOES = "Visitors get nothing of a hidden item: not its picture, its details or its notes. You keep all of it here, and in a working copy. A site or a file from before keeps it, until you make that one again.";
/** After an update on GitHub, of a library with hidden items. */
export const GITHUB_KEEPS_OLD = "Your hidden items are not on the site. If they were there before, GitHub still has them in the repository's history.";

/** For `details.many`, which makes one Undo of it. */
export const hidePatches = (ids: readonly string[], hide: boolean): DetailsPatches => new Map(ids.map((id) => [id, { hidden: hide || undefined }]));

/** The message with the Undo. `titles`: of the items that changed. */
export function hiddenAct(titles: readonly string[], hide: boolean): string {
  const one = titles.length === 1, what = one ? quoted(titles) : `${titles.length.toLocaleString()} items`;
  if (!hide) return `Visitors see ${what} again after your next publish.`;
  return `${what} ${one ? "is" : "are"} hidden from visitors. What you published before still has ${one ? "it" : "them"}, until you publish there again.`;
}

const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;
/** Up to three, and how many more. */
const some = (all: readonly string[]) => (all.length > 3 ? `${all.slice(0, 3).join(", ")} and ${all.length - 3} more` : all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all.join(""));

/** In the publish window. Each of these is null when there is nothing to say. */
export function hiddenStayText({ items }: HiddenReport): string | null {
  if (items.length === 0) return null;
  return `${count(items.length, "hidden item")} ${items.length === 1 ? "stays" : "stay"} here. Visitors get nothing of ${items.length === 1 ? "it" : "them"}.`;
}
export function lostLinksText({ links }: HiddenReport): string | null {
  if (links.length === 0) return null;
  const one = links.length === 1;
  return `${count(links.length, "link")} ${one ? "leads" : "lead"} to a hidden item. Visitors see ${one ? "its" : "their"} words without the link: ${some(links.map((l) => `“${l.text}” in “${l.name}”`))}.`;
}
export function emptyExhibitsText({ empty }: HiddenReport): string | null {
  if (empty.length === 0) return null;
  const one = empty.length === 1;
  return `${some(empty.map((e) => `“${e.title}”`))} ${one ? "goes" : "go"} online without any item, because all of ${one ? "its" : "their"} items are hidden.`;
}
/** Beside a deposit, before it is made. */
export function depositLeavesOutText({ items }: HiddenReport): string | null {
  return items.length === 0 ? null : `Archives show what they get, so your ${count(items.length, "hidden item")} ${items.length === 1 ? "is" : "are"} not in this copy.`;
}
/** Beside a working copy, before it is made: it holds everything, and people put such files on the web. */
export function stillHasThemText({ items }: HiddenReport): string | null {
  return items.length === 0 ? null : `This copy has your ${count(items.length, "hidden item")} too. Give it only to people who may see ${items.length === 1 ? "it" : "them"}, and do not put it on a website.`;
}
