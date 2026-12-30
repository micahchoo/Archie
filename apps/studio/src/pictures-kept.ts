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

const isTiff = ({ type }: AsAdded) => type.startsWith("image/") && type.endsWith("tiff"), LIMIT = `${MAX_MASTER_DIM.toLocaleString("en-US")} pixels`;
/** What a person is told when files come in, about those that Archie does not keep as they are. Null: it keeps all of them. */
export function keptSmaller(added: readonly AsAdded[]): string | null {
  const copies = added.filter((f) => !f.kept), tiffs = copies.filter(isTiff).length, large = copies.length - tiffs;
  if (copies.length === 0) return null;
  return [
    ...(large > 0 ? [`${large === 1 ? "1 picture was" : `${large.toLocaleString("en-US")} pictures were`} larger than ${LIMIT}. Archie keeps ${large === 1 ? "it" : "them"} at ${LIMIT}.`] : []),
    ...(tiffs > 0 ? [`${tiffs === 1 ? "1 TIFF is" : `${tiffs.toLocaleString("en-US")} TIFFs are`} now ${tiffs === 1 ? "a WebP copy" : "WebP copies"}, because browsers can't show a TIFF.`] : []),
    copies.length === 1 ? "Keep your original." : "Keep your originals.",
  ].join(" ");
}

const pixels = ({ width, height }: { width?: number | undefined; height?: number | undefined }) => `${(width ?? 0).toLocaleString("en-US")} × ${(height ?? 0).toLocaleString("en-US")} pixels`;
/** What the details of an item say of its picture file. Null: it has none, or no size is known. */
export function sizeLine(o: KeptItem): string | null {
  const kept = keptOf(o), now = pixels(o), was = o.asAdded;
  if (kept === null || !o.width || !o.height) return null;
  if (was?.kept) return was.width === o.width || was.width === o.height ? `${now}. Archie keeps the file as you added it.` : `${now}. You added ${pixels(was)}, and Archie keeps that file too.`;
  if (was) return `${now}, as a copy that Archie made. You added ${isTiff(was) ? "a TIFF of " : ""}${pixels(was)}. Keep your original.`;
  if (kept === "whole") return `${now}. Archie keeps the file as you added it.`;
  return kept === "copy" ? `${now}, as a copy that Archie made from a TIFF. Keep your original.` : `${now}. Archie can't tell if your file was larger. Keep your original.`;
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
