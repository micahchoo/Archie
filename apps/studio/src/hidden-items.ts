// "Hide from visitors", for one item or for many: the change, and its Undo. The longer words are in hidden-texts.ts. What
// leaves a public copy is decided in one place, `publicLibrary` in render-core.
//
// Not to be mixed with "Hide from gallery" of an exhibit: that one still opens for anyone who has its address. And no
// sentence here may promise more than is true: a copy that was made before keeps what it has.
import { ASSET_PREFIX } from "@render/core";
import type { DetailsPatches } from "./details-edits.js";
import { fileName } from "./missing-originals.js";
import { addressesOf, slugify } from "./slug.js";
import { quoted } from "./removal.js";

export const HIDE = "Hide from visitors";
export const SHOW = "Show to visitors";
/** Beside the sentence that the same picture is somewhere else, where visitors see it. */
export const HIDE_TOO = "Hide there too";
/** The sign on a hidden item. */
export const IS_HIDDEN = "Hidden from visitors";

/** For `details.many`, which makes one Undo of it. */
export const hidePatches = (ids: readonly string[], hide: boolean): DetailsPatches => new Map(ids.map((id) => [id, { hidden: hide || undefined }]));

/** An exhibit whose title or address, or the title of one of its sections, still is the name of the file of a hidden item.
 *  Archie makes a title from the name of the first file, and the address from that title. */
export interface NamedAfterHidden { slug: string; title: string; byTitle: boolean; byAddress: boolean; section?: { id: string; title: string } }
interface NamedParts { slug: string; title: string; sections?: readonly { id: string; title: string }[] | undefined }
interface HoldsItems { objects: readonly { id: string; label?: string; source: string; fileName?: string; hidden?: true | undefined }[] }
export interface HiddenFileNames { files: ReadonlySet<string>; labels: ReadonlySet<string> }

const asAddress = (name: string) => slugify(name, "");
/** Of the whole library, because an item can be in another exhibit than the one that has its name. Make it once for all
 *  exhibits. `also`: items that are hidden now. */
export function hiddenFileNames(exhibits: readonly HoldsItems[], also: readonly string[] = []): HiddenFileNames {
  const files = new Set<string>(), labels = new Set<string>(), now = new Set(also);
  for (const { objects } of exhibits) for (const { id, label = "", source, fileName: own, hidden } of objects) {
    if (!(hidden || now.has(id)) || !source.startsWith(ASSET_PREFIX)) continue;
    const stored = source.slice(ASSET_PREFIX.length), at = stored.lastIndexOf(`${id}-`); // a move or a join can put another id before it
    const file = (own ?? (at < 0 ? fileName(stored) : stored.slice(at + id.length + 1))).replace(/\.[^.]*$/, "");
    if (own) labels.add(file.normalize("NFC"));
    for (const address of addressesOf(file)) files.add(address);
    if (asAddress(file)) continue;
    if (!own && file.length === label.length) labels.add(label.normalize("NFC")); // no letter of the name is left, only its length
  }
  return { files, labels };
}
/** Null: no name is left. Compared as an address is made, so spaces and capitals do not count. */
export function namedAfterHidden({ slug, title, sections = [] }: NamedParts, { files, labels }: HiddenFileNames): NamedAfterHidden | null {
  const is = (name: string) => files.has(asAddress(name)) || labels.has(name.normalize("NFC")), section = sections.find((s) => is(s.title));
  const byTitle = is(title), byAddress = is(slug) || is(slug.replace(/-\d+$/, "")); // a second one of that name has a number
  return byTitle || byAddress || section ? { slug, title, byTitle, byAddress, ...(section ? { section: { id: section.id, title: section.title } } : {}) } : null;
}
export const stillNamed = ({ slug, title, byTitle, byAddress, section }: NamedAfterHidden): string =>
  byTitle && byAddress ? `The title and the address of “${title}” are still the name of a hidden file. Visitors see them.`
    : byTitle ? `The title of “${title}” is still the name of a hidden file. Visitors see it.`
    : byAddress ? `The address of “${title}” is still the name of a hidden file: ${slug}. Visitors see it.`
    : `The title of the section “${section!.title}” is still the name of a hidden file. Visitors see it.`;
/** The message with the Undo. `titles`: of the items that changed. `named`: what still has the name of one of them. */
export function hiddenAct(titles: readonly string[], hide: boolean, named: NamedAfterHidden | null = null): string {
  const one = titles.length === 1, what = one ? quoted(titles) : `${titles.length.toLocaleString()} items`;
  if (!hide) return `Visitors see ${what} again after your next publish.`;
  return `${what} ${one ? "is" : "are"} hidden from visitors. What you published before has ${one ? "it" : "them"} until you publish there again; GitHub keeps older versions even then.${named ? ` ${stillNamed(named)}` : ""}`;
}
