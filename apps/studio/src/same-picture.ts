// The same picture in two places, of which one is hidden: visitors still get it through the other. Loads with the first
// "Hide" and with the publish window.
//
// The same means the same address on the web, or the same bytes: of the picture, or of the file that it was made from. Never
// the same title. An import gives each copy a name of its own, so the names of the files tell nothing.
import { ASSET_PREFIX, type AObject } from "@render/core";
import { readAssetBlob, readOriginalBlob } from "./media-files.js";
import { quoted } from "./removal.js";

/** An item of the store has the name of its first file in `provenance`, and one of a `Library` in `originalName`. */
type Item = Pick<AObject, "label" | "source" | "width" | "height" | "tileSource" | "hidden" | "originalName"> & { id: string; provenance?: { originalName: string } | undefined };
/** `picture` and `first` open the file once, however many items it is compared with. */
interface Place { slug: string; title: string; item: Item; picture: () => Promise<Blob | null>; first: () => Promise<Blob | null> }
/** A hidden item (`label`, `id`), and where visitors still see its picture. */
export interface ShownToo { label: string; id: string; slug: string; title: string; objectId: string }

const PART = 4 * 1024 * 1024; // a film does not fit in memory
async function sameBytes(a: Blob | null, b: Blob | null): Promise<boolean> {
  if (!a || !b || a.size !== b.size) return false;
  for (let at = 0; at < a.size; at += PART) {
    const [x, y] = await Promise.all([a, b].map(async (f) => new Uint8Array(await f.slice(at, at + PART).arrayBuffer())));
    if (x!.some((byte, i) => byte !== y![i])) return false;
  }
  return true;
}
const isStored = ({ item }: Place) => item.source.startsWith(ASSET_PREFIX);
const once = <T>(get: () => Promise<T>) => { let got: Promise<T> | undefined; return () => (got ??= get()); };
const placeOf = (slug: string, title: string, item: Item): Place => ({
  slug, title, item,
  picture: once(() => readAssetBlob(slug, item.source.slice(ASSET_PREFIX.length))),
  first: once(async () => { const name = item.originalName ?? item.provenance?.originalName; return name === undefined ? null : readOriginalBlob(slug, name); }),
});
/** Only these can be the same. A turn changes which side is which. */
const sizeOf = ({ item: { width = 0, height = 0 } }: Place) => `${Math.min(width, height)}x${Math.max(width, height)}`;

async function isSame(a: Place, b: Place): Promise<boolean> {
  if (!isStored(a) || !isStored(b)) return a.item.source === b.item.source && a.item.tileSource?.kind !== "xyz"; // two maps have one service
  if (sizeOf(a) !== sizeOf(b)) return false;
  try {
    return await sameBytes(await a.picture(), await b.picture()) || await sameBytes(await a.first(), await b.first());
  } catch (e) { console.warn("[hide] two pictures could not be compared", e); return false; }
}

/** `of`: only for these hidden items. Absent: for all. */
export async function shownToo(exhibits: readonly { slug: string; title: string; objects: readonly Item[] }[], of: (slug: string, id: string) => boolean = () => true): Promise<ShownToo[]> {
  const all = exhibits.flatMap(({ slug, title, objects }) => objects.map((item) => placeOf(slug, title, item)));
  const shown = all.filter((p) => !p.item.hidden), found: ShownToo[] = [];
  for (const a of all) {
    if (!a.item.hidden || !of(a.slug, a.item.id)) continue;
    for (const b of shown) if (await isSame(a, b)) found.push({ label: a.item.label, id: a.item.id, slug: b.slug, title: b.title, objectId: b.item.id });
  }
  return found;
}

/** Null when visitors see none of them. */
export function sameShownText(same: readonly ShownToo[]): string | null {
  if (same.length === 0) return null;
  const items = new Set(same.map((s) => s.id)).size, one = items === 1, titles = [...new Set(same.map((s) => s.title || "Untitled exhibit"))];
  const where = titles.length > 3 ? `${quoted(titles.slice(0, 3))} and ${titles.length - 3} more` : [quoted(titles.slice(0, -1)), quoted(titles.slice(-1))].filter(Boolean).join(" and ");
  return `${one ? quoted([same[0]!.label || "Untitled"]) : `${items.toLocaleString()} hidden items`} ${one ? "is" : "are"} also in ${where}, and visitors see ${one ? "it" : "them"} there.`;
}
