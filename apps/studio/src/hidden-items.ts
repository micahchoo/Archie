// "Hide from visitors", for one item or for many: the change, and what Archie says about it. What leaves a public copy is
// decided in one place, `publicLibrary` in render-core.
//
// Not to be mixed with "Hide from gallery" of an exhibit: that one still opens for anyone who has its address. And no
// sentence here may promise more than is true: a copy that was made before keeps what it has.
import { ASSET_PREFIX, type HiddenReport } from "@render/core";
import type { DetailsPatches } from "./details-edits.js";
import { fileName } from "./missing-originals.js";
import { slugify } from "./slug.js";
import { quoted } from "./removal.js";

export const HIDE = "Hide from visitors";
export const SHOW = "Show to visitors";
/** Beside the sentence that the same picture is somewhere else, where visitors see it. */
export const HIDE_TOO = "Hide there too";
/** The sign on a hidden item. */
export const IS_HIDDEN = "Hidden from visitors";
/** Beside the button, before the first press. */
export const WHAT_HIDE_DOES = "Visitors do not get its picture, its details or its notes. Your words about it in other places stay, such as the title of the exhibit. You keep all of it here, and in a working copy. What you published before has it until you publish there again. GitHub keeps older versions even then.";
/** Before an update on GitHub, of a library with hidden items. */
export const GITHUB_KEEPS_HIDDEN = "If a hidden item was on this site before, GitHub keeps it in the repository's history. This publish does not take it out of there.";
/** After it. */
export const GITHUB_KEEPS_OLD = "Your hidden items are not on the site. If they were there before, GitHub still has them in the repository's history.";

/** For `details.many`, which makes one Undo of it. */
export const hidePatches = (ids: readonly string[], hide: boolean): DetailsPatches => new Map(ids.map((id) => [id, { hidden: hide || undefined }]));

/** An exhibit whose title or address, or the title of one of its sections, still is the name of the file of a hidden item.
 *  Archie makes a title from the name of the first file, and the address from that title. */
export interface NamedAfterHidden { slug: string; title: string; byTitle: boolean; byAddress: boolean; section?: { id: string; title: string } }
interface NamedParts { slug: string; title: string; objects: readonly { id: string; label?: string; source: string; fileName?: string; hidden?: true | undefined }[]; sections?: readonly { id: string; title: string }[] | undefined }

/** `also`: items that are hidden now. Null: no name is left. Compared as an address is made, so spaces and capitals do not count. */
export function namedAfterHidden({ slug, title, objects, sections = [] }: NamedParts, also: readonly string[] = []): NamedAfterHidden | null {
  const asAddress = (name: string) => slugify(name, "");
  const files = new Set<string>(), labels = new Set<string>();
  for (const { id, label = "", source, fileName: own, hidden } of objects) {
    if (!(hidden || also.includes(id)) || !source.startsWith(ASSET_PREFIX)) continue;
    const file = (own ?? fileName(source.slice(ASSET_PREFIX.length))).replace(/\.[^.]*$/, "");
    if (own) labels.add(file.normalize("NFC"));
    if (asAddress(file)) files.add(asAddress(file));
    else if (!own && file.length === label.length) labels.add(label.normalize("NFC")); // no letter of the name is left, only its length
  }
  const is = (name: string) => files.has(asAddress(name)) || labels.has(name.normalize("NFC")), section = sections.find((s) => is(s.title));
  const byTitle = is(title), byAddress = is(slug) || is(slug.replace(/-\d+$/, "")); // a second one of that name has a number
  return byTitle || byAddress || section ? { slug, title, byTitle, byAddress, ...(section ? { section: { id: section.id, title: section.title } } : {}) } : null;
}
const stillNamed = ({ slug, title, byTitle, byAddress, section }: NamedAfterHidden): string =>
  byTitle && byAddress ? `The title and the address of “${title}” are still the name of a hidden file. Visitors see them.`
    : byTitle ? `The title of “${title}” is still the name of a hidden file. Visitors see it.`
    : byAddress ? `The address of “${title}” is still the name of a hidden file: ${slug}. Visitors see it.`
    : `The title of the section “${section!.title}” is still the name of a hidden file. Visitors see it.`;
/** In the publish window. A title can be changed. An address cannot, and what goes to a new exhibit by hand loses its notes. */
export function namedAfterHiddenText(named: NamedAfterHidden): string {
  const says = stillNamed(named);
  return named.byAddress ? `${says}${named.byTitle ? ` The address stays ${named.slug}; Archie` : " Archie"} cannot change it yet.` : says;
}

/** The message with the Undo. `titles`: of the items that changed. `named`: what still has the name of one of them. */
export function hiddenAct(titles: readonly string[], hide: boolean, named: NamedAfterHidden | null = null): string {
  const one = titles.length === 1, what = one ? quoted(titles) : `${titles.length.toLocaleString()} items`;
  if (!hide) return `Visitors see ${what} again after your next publish.`;
  return `${what} ${one ? "is" : "are"} hidden from visitors. What you published before has ${one ? "it" : "them"} until you publish there again; GitHub keeps older versions even then.${named ? ` ${stillNamed(named)}` : ""}`;
}

const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;
/** Up to three, and how many more. */
const some = (all: readonly string[]) => (all.length > 3 ? `${all.slice(0, 3).join(", ")} and ${all.length - 3} more` : all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all.join(""));

/** In the publish window. Each of these is null when there is nothing to say. `among`: above a list that has
 *  copies with everything too. */
export function hiddenStayText({ items }: HiddenReport, among = false): string | null {
  if (items.length === 0) return null;
  const one = items.length === 1;
  return among ? `${count(items.length, "hidden item")} ${one ? "is" : "are"} not in the copies for visitors.`
    : `${count(items.length, "hidden item")} ${one ? "stays" : "stay"} here: visitors do not get ${one ? "its picture, its" : "their pictures, their"} details or ${one ? "its" : "their"} notes.`;
}
export function sectionsStayText({ sections }: HiddenReport): string | null {
  if (sections.length === 0) return null;
  const one = sections.length === 1;
  return `${count(sections.length, "section")} ${one ? "is" : "are"} about a hidden item. Visitors still read ${one ? "its" : "their"} title and text: ${some(sections.map((s) => `“${s.title}”`))}.`;
}
/** One short line, and each link for who opens it. */
export function lostLinksText({ links }: HiddenReport): { says: string; links: string[] } | null {
  if (links.length === 0) return null;
  return { says: `${count(links.length, "link")} to ${links.length === 1 ? "a hidden item becomes" : "hidden items become"} plain text.`, links: links.map((l) => `“${l.text}” in “${l.name}”`) };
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
