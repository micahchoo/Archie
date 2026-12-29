// Studio Library-Gallery data shaping (SCALE-GALLERY Phase 3.2) — pure, framework-free (cf.
// overview-selection.ts), so the flatten / cover-pick / filter logic is unit-testable headless; the
// Svelte components (LibraryHome, GalleryWall, GalleryThumb) render what these return.
//
// The wall item shape is CONGRUENT to the published `images.json` index entry (render-core
// buildImageIndex: { objectId, exhibitSlug, title, thumbnail?, width?, height? }) so a future shared
// component could render both — but Studio reads OPFS LIVE (never the baked index; unpublished edits
// would make it stale), so it carries `source`/`mediaType` for OPFS thumb resolution instead of a baked
// `thumbnail` ref, plus `exhibitTitle` (Studio has no exhibits.json to join against). No apps/viewer reach.
import { bestFirst, creditWords, dctermsLabel, foldForSearch, searchFor, valueWords, type MetadataEntry, type Search, type XyzTileSource } from "@render/core";
import { exhibitNames } from "./exhibit-names.js";
import { searchItems, wordsToFind } from "./found-line.js";
import { dateOf, isoDates } from "./item-date.js";
import { EXAMPLE_COVERS } from "./seed-data.js";
import type { ExhibitMeta, ObjectMeta } from "./store.js";

// PERF: the words of an item are folded ONCE, at flatten time. matchesTitle re-folds both arguments per call —
// fine for filterExhibits (tens of exhibits), but ~10k folds per keystroke on a wall of 10k Objects.

/** One tile on the all-images wall — every Object across every Exhibit, in library → reading order. */
export interface GalleryImage {
  objectId: string;
  exhibitSlug: string;
  exhibitTitle: string;
  /** The item's name. */
  title: string;
  /** `title`, folded: a search shows the items that have it there first. */
  titleKey: string;
  /** All words of the item (itemWords), folded, so that a key in the search field folds nothing. */
  searchKey: string;
  /** The title of its exhibit, folded (Search.findsAt). */
  placeKey: string;
  summary?: string;
  /** Visitors do not see it. */
  hidden?: boolean;
  /** Its own license. */
  rights?: string;
  metadata?: readonly MetadataEntry[];
  credit?: string;
  /** For the author only: no copy for visitors has it. */
  fileName?: string;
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
  const out: GalleryImage[] = [], nameOf = exhibitNames(exhibits);
  for (const e of exhibits) {
    const exhibitTitle = nameOf(e), placeKey = foldForSearch(e.title);
    for (const o of e.objects) {
      out.push({
        objectId: o.id,
        exhibitSlug: e.slug,
        exhibitTitle,
        title: o.label,
        titleKey: foldForSearch(o.label),
        searchKey: wordsToFind(o),
        placeKey,
        ...(o.summary ? { summary: o.summary } : {}),
        ...(o.hidden ? { hidden: true } : {}),
        ...(o.rights ? { rights: o.rights } : {}),
        ...(o.metadata?.length ? { metadata: o.metadata } : {}),
        ...(o.requiredStatement ? { credit: creditWords(o) } : {}),
        ...(o.fileName ? { fileName: o.fileName } : {}),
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
const ownWords = (e: ExhibitMeta): string => foldForSearch([e.title, valueWords(e.summary ?? ""), ...(e.metadata ?? []).map((m) => valueWords(m.value)), creditWords(e)].join("\n"));

/** The search for all that the library page shows: it forgives a typing mistake only when no exhibit, item or note has it. */
export const searchLibrary = (exhibits: ReadonlyArray<ExhibitMeta>, images: ReadonlyArray<GalleryImage>, query: string, notes: ReadonlyArray<{ find: string; place: string }> = []): Search =>
  (query.trim() ? searchItems([...exhibits.map(ownWords), ...images.map((im) => im.searchKey), ...notes.map((n) => n.find)], query, [...exhibits.map(() => ""), ...images.map((im) => im.placeKey), ...notes.map((n) => n.place)]) : searchItems([], query));

/** The exhibits that a search finds, each group in the order it came in: first by their own words, then by their
 *  items. `mediaHits` has the number of those for each slug (countByExhibit). An empty or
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
  return search.finds(ownWords(e)) ? "found in its details" : `${n} ${n === 1 ? "item" : "items"} found`;
}

/** A long text from a little before the first word that was typed, so that a cut at its end cannot hide that word.
 *  `before`: how many letters may stand in front of it. */
export function excerpt(text: string, query: string, before = 40): string {
  const words = text.trim().split(/\s+/), typed = foldForSearch(query).split(/[\s"“”„«»]+/).filter(Boolean);
  const at = words.findIndex((w) => typed.some((t) => foldForSearch(w).includes(t)));
  let from = at;
  for (let room = before; from > 0 && (room -= words[from - 1]!.length + 1) >= 0; from--);
  return from > 0 ? `… ${words.slice(from).join(" ")}` : words.join(" ");
}

/** Where a search found this item, when its title does not say it: the detail, by its name. */
export function whyItemFound(im: GalleryImage, query: string, search = searchFor(query)): string | null {
  if (!query.trim() || search.finds(im.titleKey)) return null;
  const details = [{ name: "Description", value: valueWords(im.summary ?? "") }, ...(im.metadata ?? []).map((m) => ({ name: m.label ?? dctermsLabel(m.property ?? "") ?? "Details", value: valueWords(m.value) })), { name: "Credit", value: im.credit ?? "" }, { name: "File name", value: im.fileName ?? "" }];
  // The words can be in different places, and one of them is enough to show. Not one that the title has already.
  const isAllItsOwn = search.finds(im.searchKey); // else the tile shows the other words too: it has the name of its exhibit
  const single = query.split(/\s+/).filter(Boolean).map((w) => searchFor(w)).filter((s) => !s.finds(im.titleKey) && (isAllItsOwn || !s.finds(im.placeKey)));
  const has = (s: Search) => details.find((d) => d.value && s.finds(foldForSearch(d.value)));
  const day = isoDates(dateOf(im)), date = day && search.finds(foldForSearch(day)) ? details.find((d) => d.value.trim() === dateOf(im)) : undefined;
  const hit = has(search) ?? date ?? single.map(has).find(Boolean);
  if (!hit && (!isAllItsOwn || search.finds(foldForSearch(im.exhibitTitle)))) return null; // the tile has the name of its exhibit already
  return hit ? `${hit.name}: ${excerpt(hit.value, query, 16)}` : "found in its details"; // two lines of about 28 letters each
}

/** For choosing items: after those that a search finds, all of an exhibit whose name has the words, because no exhibit is on
 *  the screen then. */
export function itemsToChoose(images: readonly GalleryImage[], query: string, search: Search): readonly GalleryImage[] {
  const hits = filterImages(images, query, search), found = new Set(hits);
  const named = new Set([...new Set(images.map((im) => im.exhibitTitle))].filter((title) => search.finds(foldForSearch(title))));
  return named.size === 0 ? hits : [...hits, ...images.filter((im) => !found.has(im) && named.has(im.exhibitTitle))];
}

export function countByExhibit(images: ReadonlyArray<GalleryImage>): Map<string, number> {
  const n = new Map<string, number>();
  for (const im of images) n.set(im.exhibitSlug, (n.get(im.exhibitSlug) ?? 0) + 1);
  return n;
}

/** Those of `images` whose title says why they were found, for the number on the card of their exhibit. */
export const itemsNamed = (images: readonly GalleryImage[], search: Search): GalleryImage[] => images.filter((im) => search.findsAt(im.titleKey, im.placeKey));

/** The items that a search finds: first those with all of it in the title, then those with all of it in their words, then
 *  those that have a part of it, and the title of their exhibit the rest. Each group is in the order it came in. An empty query returns the input array itself, so nothing is drawn again. */
export function filterImages(images: ReadonlyArray<GalleryImage>, query: string, search = searchFor(query)): ReadonlyArray<GalleryImage> {
  if (!query.trim()) return images;
  return bestFirst(images, (im) => search.finds(im.titleKey), (im) => search.finds(im.searchKey), (im) => search.findsAt(im.searchKey, im.placeKey));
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
