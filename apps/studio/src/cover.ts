// Which picture stands for an exhibit. The cards of the library need this at the start; what searches and shows single
// items (gallery-data.ts) loads after it.
import { chosenItemOf, coverItemOf, type XyzTileSource } from "@render/core";
import { EXAMPLE_COVERS } from "./seed-data.js";
import type { ExhibitMeta, ObjectMeta } from "./store.js";

/** The object a card shows as its cover, chosen by coverOf. Just enough for GalleryThumb to resolve a
 *  thumbnail. */
export interface Cover {
  slug: string;
  objectId: string;
  source: string;
  mediaType?: string;
  /** Set only for a map (see mapTiles). */
  tileSource?: XyzTileSource;
}

/** A map's tile descriptor, for a thumbnail. A map's `source` is a `{z}/{x}/{y}` template, not an image, so
 *  the thumbnail must come from the descriptor. A `dzi` descriptor is left out on purpose: thumbnailUrl
 *  resolves it to the top of the pyramid (about 1 px), while that object's `source` is already a good cover. */
export function mapTiles(o: ObjectMeta): { tileSource?: XyzTileSource } {
  return o.tileSource?.kind === "xyz" ? { tileSource: o.tileSource } : {};
}

/** The cover object for an exhibit's card — the first IMAGE object (thumbnail-mitigations gap 5: an
 *  AV-first exhibit full of images should lead with a picture, not a glyph), falling back to the first
 *  object of any kind when no image exists (an all-AV exhibit keeps its honest motif cover), or null when
 *  empty. The item that the author chose goes before it. Both are the rule
 *  of the published files (`coverItemOf`), so a hidden item is the cover only while all items are hidden.
 *  The examples share their pages, so some of them have a cover that was chosen (EXAMPLE_COVERS). */
export function coverOf(exhibit: ExhibitMeta): Cover | null {
  const all = exhibit.objects;
  const pick: ObjectMeta | undefined = chosenItemOf(exhibit) ?? all.find((o) => o.id === EXAMPLE_COVERS[exhibit.id]) ?? coverItemOf(exhibit)
    ?? all.find((o) => !o.hidden) ?? coverItemOf({ objects: all.map(({ hidden: _, ...o }) => o) }) ?? all[0];
  if (!pick) return null;
  return { slug: exhibit.slug, objectId: pick.id, source: pick.source, ...(pick.mediaType ? { mediaType: pick.mediaType } : {}), ...mapTiles(pick) };
}

/**
 * Commit a just-minted thumbnail blob URL, or drop it if the tile was destroyed DURING the async mint.
 * A GalleryThumb can unmount (scroll away, view toggle, leave the Library) between calling readThumbUrl
 * and its promise resolving; assigning the URL then would leak the OPFS-pinned blob (nothing revokes it on
 * a dead component). So: cancelled → revoke the orphan and return null; live → return the URL to install.
 * Pure (the async read + revoke are injected) so the exact destroy-during-mint race is unit-testable.
 */
export function commitMintedThumb(url: string | null, cancelled: boolean, revoke: (u: string) => void): string | null {
  if (cancelled) {
    if (url) revoke(url);
    return null;
  }
  return url;
}
