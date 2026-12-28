// Studio Library-Gallery data shaping (SCALE-GALLERY Phase 3.2) — pure, framework-free (cf.
// overview-selection.ts), so the flatten / cover-pick / filter logic is unit-testable headless; the
// Svelte components (LibraryHome, GalleryWall, GalleryThumb) render what these return.
//
// The wall item shape is CONGRUENT to the published `images.json` index entry (render-core
// buildImageIndex: { objectId, exhibitSlug, title, thumbnail?, width?, height? }) so a future shared
// component could render both — but Studio reads OPFS LIVE (never the baked index; unpublished edits
// would make it stale), so it carries `source`/`mediaType` for OPFS thumb resolution instead of a baked
// `thumbnail` ref, plus `exhibitTitle` (Studio has no exhibits.json to join against). No apps/viewer reach.
import { foldForSearch, searchFor, searchIn, type Search, type XyzTileSource } from "@render/core";
import { EXAMPLE_COVERS } from "./seed-data.js";
import type { ExhibitMeta, ObjectMeta } from "./store.js";

// PERF: image titles are folded ONCE, at flatten time. matchesTitle re-folds both arguments per call —
// fine for filterExhibits (tens of exhibits), but ~10k folds per keystroke on a wall of 10k Objects.

/** One tile on the all-images wall — every Object across every Exhibit, in library → reading order. */
export interface GalleryImage {
  objectId: string;
  exhibitSlug: string;
  exhibitTitle: string;
  /** Object label (the wall's search + caption key). */
  title: string;
  /** `title`, NFKD-folded ONCE at flatten time (see the PERF note above) — filterImages' search key,
   *  so a keystroke does a plain `.includes` over 10k precomputed strings instead of re-folding every title. */
  searchKey: string;
  /** The object's source (`/assets/{name}` OPFS import, or a remote/IIIF URL) — drives thumb resolution. */
  source: string;
  mediaType?: string;
  /** Set only for a map (see mapTiles). */
  tileSource?: XyzTileSource;
  width?: number;
  height?: number;
}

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
function mapTiles(o: ObjectMeta): { tileSource?: XyzTileSource } {
  return o.tileSource?.kind === "xyz" ? { tileSource: o.tileSource } : {};
}

/** Flatten the whole Library into wall tiles: every exhibit (library order), every object (reading order). */
export function flattenLibraryImages(exhibits: ReadonlyArray<ExhibitMeta>): GalleryImage[] {
  const out: GalleryImage[] = [];
  for (const e of exhibits) {
    for (const o of e.objects) {
      out.push({
        objectId: o.id,
        exhibitSlug: e.slug,
        exhibitTitle: e.title,
        title: o.label,
        searchKey: foldForSearch(o.label),
        source: o.source,
        ...(o.mediaType ? { mediaType: o.mediaType } : {}),
        ...mapTiles(o),
        ...(o.width !== undefined ? { width: o.width } : {}),
        ...(o.height !== undefined ? { height: o.height } : {}),
      });
    }
  }
  return out;
}

/** The cover object for an exhibit's card — the first IMAGE object (thumbnail-mitigations gap 5: an
 *  AV-first exhibit full of images should lead with a picture, not a glyph), falling back to the first
 *  object of any kind when no image exists (an all-AV exhibit keeps its honest motif cover), or null when
 *  empty. "Image" uses the same discriminator as the viewer's thumbKind (media-thumb.ts): an `xyz`
 *  tileSource is a map — not an image — otherwise `mediaType ?? "image"` decides. (No explicit-cover field
 *  exists on the working model yet; when one lands, prefer it here — the one place cover choice is decided.)
 *  The examples share their pages, so some of them have a cover that was chosen (EXAMPLE_COVERS). */
export function coverOf(exhibit: ExhibitMeta): Cover | null {
  const isImage = (o: ObjectMeta): boolean => o.tileSource?.kind !== "xyz" && (o.mediaType ?? "image") === "image";
  const pick: ObjectMeta | undefined = exhibit.objects.find((o) => o.id === EXAMPLE_COVERS[exhibit.id]) ?? exhibit.objects.find(isImage) ?? exhibit.objects[0];
  if (!pick) return null;
  return { slug: exhibit.slug, objectId: pick.id, source: pick.source, ...(pick.mediaType ? { mediaType: pick.mediaType } : {}), ...mapTiles(pick) };
}

/** An exhibit's own words have the query: its title, its description or its details (creator, place, date…). A
 *  collection import writes where an exhibit came from into its description, so that is found here too. */
const ownWords = (e: ExhibitMeta): string => foldForSearch([e.title, e.summary ?? "", ...(e.metadata ?? []).map((m) => m.value)].join("\n"));

/** The search for all that the library page shows: it forgives a typing mistake only when neither the exhibits nor the images have it. */
export const searchLibrary = (exhibits: ReadonlyArray<ExhibitMeta>, images: ReadonlyArray<GalleryImage>, query: string): Search =>
  searchIn(query.trim() ? [...exhibits.map(ownWords), ...images.map((im) => im.searchKey)] : [], query);

/** The exhibits that a search finds, each group in the order it came in: first by their own words, then by the
 *  titles of their media. `mediaHits` has the number of those for each slug (countByExhibit). An empty or
 *  whitespace query returns the input array itself. */
export function filterExhibits(exhibits: ReadonlyArray<ExhibitMeta>, query: string, mediaHits?: ReadonlyMap<string, number>, search = searchFor(query)): ReadonlyArray<ExhibitMeta> {
  if (!query.trim()) return exhibits;
  const own = exhibits.filter((e) => search.finds(ownWords(e)));
  if (!mediaHits) return own;
  const found = new Set(own);
  return [...own, ...exhibits.filter((e) => !found.has(e) && mediaHits.has(e.slug))];
}

/** Why a search shows this exhibit, when its title does not say it. */
export function whyFound(e: ExhibitMeta, query: string, mediaHits: ReadonlyMap<string, number>, search = searchFor(query)): string | null {
  if (!query.trim() || search.finds(foldForSearch(e.title))) return null;
  const n = mediaHits.get(e.slug) ?? 0;
  return search.finds(ownWords(e)) ? "found in its details" : `${n} ${n === 1 ? "image" : "images"} found`;
}

export function countByExhibit(images: ReadonlyArray<GalleryImage>): Map<string, number> {
  const n = new Map<string, number>();
  for (const im of images) n.set(im.exhibitSlug, (n.get(im.exhibitSlug) ?? 0) + 1);
  return n;
}

/** Filter wall tiles by object title (same primitive as the cards + the overview toolbar — ONE definition,
 *  same MATCH semantics as matchesTitle, through core's searchFor). PERF: each tile's side of the fold is
 *  already sitting in `searchKey` from flatten time, so this is a plain substring test per typed word, not a
 *  normalize+strip+lowercase per tile. Empty / whitespace query still returns the input array unchanged
 *  (identity — no needless re-render), matching filterExhibits and the pre-PERF behavior exactly. */
export function filterImages(images: ReadonlyArray<GalleryImage>, query: string, search = searchFor(query)): ReadonlyArray<GalleryImage> {
  if (!query.trim()) return images;
  return images.filter((im) => search.finds(im.searchKey));
}

const SEARCH_DEBOUNCE_MS = 130;

/**
 * A debounced "commit" for the wall's search box (SCALE-GALLERY perf fix): call `schedule(query)` on every
 * keystroke; `onCommit` fires with the LATEST query after `SEARCH_DEBOUNCE_MS` of typing silence — EXCEPT an empty
 * (trimmed) query commits immediately (clearing the box shouldn't wait to show everything again). At 10k
 * Objects, filterImages is the expensive part of a keystroke (not updating the input), so the box itself
 * stays instant while the FILTER recompute is what's coalesced. Framework-free (setTimeout/clearTimeout
 * only, mirrors library-meta.svelte.ts's schedulePersist idiom) so the debounce timing is unit-testable
 * headless, same reasoning as the rest of this module — LibraryHome.svelte just wires an oninput handler
 * to `schedule` and reads the committed query back out of `onCommit`.
 */
export function createSearchDebouncer(onCommit: (query: string) => void): { schedule: (query: string) => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    schedule(query: string) {
      clearTimeout(timer);
      if (query.trim() === "") { onCommit(query); return; }
      timer = setTimeout(() => onCommit(query), SEARCH_DEBOUNCE_MS);
    },
    cancel() { clearTimeout(timer); },
  };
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
