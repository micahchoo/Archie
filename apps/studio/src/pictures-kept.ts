// Is the file that a person added still in their library? Archie stores a smaller copy of a large picture and a converted copy
// of a TIFF, and says so wherever a person could think that they do not need their own file any more.
import { ASSET_PREFIX, MAX_MASTER_DIM, type AsAdded } from "@render/core";

export interface KeptItem {
  source: string;
  mediaType?: string | undefined;
  width?: number | undefined;
  height?: number | undefined;
  fileName?: string | undefined;
  originalName?: string | undefined;
  provenance?: { exifOrientation: number; originalName: string } | undefined;
  turned?: number | undefined;
  asAdded?: AsAdded | undefined;
  hidden?: true | undefined;
}

/** `whole`: the file itself is here. `copy`: only a smaller or converted picture made from it. `unknown`: the item is from
 *  before Archie noted it, and nothing else tells. Null: no picture file of the author, but a link, a map or a recording. */
export type Kept = "whole" | "copy" | "unknown" | null;

const TIFF = /\.tiff?$/i, WEBP = /\.webp$/i;
/** A file from a copy for others has the id of its item for a name, and can be smaller than what the author has. */
const NEUTRAL = /^[0-9A-HJKMNP-TV-Z]{26}(?:\.r[123])?\.\w+$/;

export function keptOf(o: KeptItem): Kept {
  if ((o.mediaType ?? "image") !== "image" || !o.source.startsWith(ASSET_PREFIX)) return null;
  if (o.asAdded) return o.asAdded.kept ? "whole" : "copy";
  // An item from before `asAdded`. A photo that came with a turn in it has its file beside the picture. A turn by the person
  // kept the picture as Archie had it, which can be a copy.
  const original = o.originalName ?? o.provenance?.originalName;
  if (original !== undefined && (o.provenance ? o.provenance.exifOrientation !== 1 : o.turned === undefined)) return "whole";
  const name = original ?? o.source.slice(ASSET_PREFIX.length);
  if (o.fileName !== undefined && TIFF.test(o.fileName)) return "copy";
  if (WEBP.test(name) && !(o.fileName !== undefined && WEBP.test(o.fileName))) return o.fileName === undefined ? "unknown" : "copy";
  // Exactly the longest side that Archie kept until now: a smaller copy, or a camera that makes pictures of 6,000 x 4,000.
  const longest = Math.max(o.width ?? 0, o.height ?? 0);
  return longest === 0 || longest === MAX_MASTER_DIM || NEUTRAL.test(name) ? "unknown" : "whole";
}

export interface KeptCount { pictures: number; copies: number; unknown: number }
/** `without` the originals: a turned photo is then only there as Archie turned it. */
export function countKept(items: readonly KeptItem[], without?: "originals"): KeptCount {
  const count: KeptCount = { pictures: 0, copies: 0, unknown: 0 };
  for (const o of items) {
    const kept = keptOf(o);
    if (kept === null) continue;
    count.pictures++;
    if (kept === "copy" || (without && (o.originalName ?? o.provenance?.originalName) !== undefined)) count.copies++;
    else if (kept === "unknown") count.unknown++;
  }
  return count;
}

const some = (n: number, of: number) => (of === 1 ? "The picture" : n === of ? of === 2 ? "Both pictures" : `All ${of.toLocaleString("en-US")} pictures` : `${n.toLocaleString("en-US")} of ${of.toLocaleString("en-US")} pictures`);
/** What of the pictures is not whole in a copy of the library. Null: all of them are. */
export function lessThanAdded({ pictures, copies, unknown }: KeptCount): string | null {
  if (copies + unknown === 0) return null;
  return [
    ...(copies > 0 ? [`${some(copies, pictures)} ${copies === 1 ? "is in it only as a smaller or converted copy" : "are in it only as smaller or converted copies"}.`] : []),
    ...(unknown > 0 ? [`${some(unknown, pictures)} may be smaller than the ${unknown === 1 ? "file" : "files"} you added, and Archie can't tell.`] : []),
    "Keep your originals.",
  ].join(" ");
}
/** The same for a deposit copy, which has no hidden items and no originals. */
export const depositLacks = (items: readonly KeptItem[]): string | null => lessThanAdded(countKept(items.filter((o) => !o.hidden), "originals"));
/** The same for a backup, which has every file that the library has. */
export function backupKeeps(items: readonly KeptItem[]): string {
  const count = countKept(items);
  return lessThanAdded(count) ?? (count.pictures > 0 ? `Your ${count.pictures === 1 ? "picture is" : "pictures are"} in it as you added ${count.pictures === 1 ? "it" : "them"}.` : "");
}
