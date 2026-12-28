// Library Gallery view logic (SCALE-GALLERY Phase 3.3 / spike-0004 §2, §4). Pure, headless — the
// component (Gallery.svelte) owns chrome; this owns "which views exist" and "what a search shows".
// One search box filters BOTH corpora by TITLE via the shared search of @render/core (case- and
// diacritic-insensitive), so exhibit-card and image-wall search behave identically.

import { foldForSearch, searchFor, searchIn, type ImageIndex, type Search } from "@render/core";

/** The Gallery's two views: exhibit cards (always) and the all-images wall (only when an index loaded). */
export type GalleryView = "exhibits" | "wall";

/**
 * The visitor's place in the gallery. The gallery leaves the page while an exhibit is open, so the shell
 * keeps this and gives it back when the visitor returns.
 */
export interface GalleryPlace {
  view: GalleryView;
  query: string;
  summaryExpanded: boolean;
  scrollTop: number;
  /** The address of the last card or image that the visitor opened: the one to focus on return. */
  opened: string | null;
}

/** The place of a visitor who has just arrived in a library. */
export function galleryStart(): GalleryPlace {
  return { view: "exhibits", query: "", summaryExpanded: false, scrollTop: 0, opened: null };
}

/** The wall is offered ONLY when a non-empty image index loaded (ADR-0023 degradation: a missing/empty
 *  index → no wall toggle; cards still work from exhibits.json). */
export function hasWall(index: ImageIndex | null | undefined): boolean {
  return !!index && index.images.length > 0;
}

/** Entries filtered by title (empty/whitespace query → all). */
export function filterByTitle<T extends { title: string }>(entries: readonly T[], query: string, search = searchFor(query)): T[] {
  return entries.filter((e) => search.finds(foldForSearch(e.title)));
}
/** The search for all that the gallery shows: it forgives a typing mistake only when neither the exhibits nor the images have it. */
export const searchTitles = (entries: readonly { title: string }[], query: string): Search => searchIn(entries.map((e) => foldForSearch(e.title)), query);

/**
 * The LISTED enumeration (Archie-77b2): the public hall shows only cards the producer did NOT mark
 * `unlisted`. Default LISTED — a card without the flag stays in the hall (zero change for existing
 * exhibits). An unlisted exhibit is still reachable by direct URL (its `/{slug}/` page is built); this
 * only drops it from the hall's cards. Pure — the component composes it with title-search + sort.
 */
export function listedExhibits<T extends { slug: string; unlisted?: boolean }>(cards: readonly T[]): T[] {
  return cards.filter((c) => !c.unlisted);
}

/** The order of the cards: the person's own exhibits (saved in this browser) together, then those of the site. Each
 *  library counts its `order` from 0, so by that number alone the two would alternate. */
export function hallOrder<T extends { slug: string; order: number }>(cards: readonly T[], isLive: (slug: string) => boolean): T[] {
  return [...cards].sort((a, b) => Number(isLive(b.slug)) - Number(isLive(a.slug)) || a.order - b.order);
}

/** Slugs the hall HIDES (unlisted) — so their tiles also drop from the all-images wall, keeping an
 *  unlisted exhibit out of the WHOLE hall surface, not just the cards. Empty set = nothing hidden. */
export function unlistedSlugSet(cards: readonly { slug: string; unlisted?: boolean }[]): Set<string> {
  return new Set(cards.filter((c) => c.unlisted).map((c) => c.slug));
}

/**
 * Which exhibits are saved only in this browser: one sentence for the gallery, and the slugs whose cards
 * need a mark. When most exhibits have the same place, the mark goes on the others.
 */
export function savedOnlyHere(slugs: readonly string[], isLive: (slug: string) => boolean): { sentence: string | null; marked: ReadonlySet<string> } {
  const here = slugs.filter(isLive);
  if (here.length === 0) return { sentence: null, marked: new Set() };
  if (here.length === slugs.length) {
    return { sentence: here.length === 1 ? "This exhibit is saved only in this browser." : `All ${here.length} exhibits are saved only in this browser.`, marked: new Set() };
  }
  const elsewhere = slugs.filter((slug) => !isLive(slug));
  return {
    sentence: `${here.length} of ${slugs.length} exhibits ${here.length === 1 ? "is" : "are"} saved only in this browser.`,
    marked: new Set(here.length <= elsewhere.length ? here : elsewhere),
  };
}

/**
 * Is a search live? (audit V6 — the read-side twin of Studio's W7.)
 *
 * The lens used to govern what the box searched, signalled ONLY by a placeholder swap
 * ("Search exhibits…" → "Search images…"), so a reader who typed before noticing searched the wrong
 * corpus and read an empty result as "this library doesn't have it". Studio settled this in
 * `Archie-2308`: **the lens browses, the search finds everything.** A live query filters BOTH corpora
 * and renders both result groups regardless of lens, and the lens toggle hides while it's live —
 * there is nothing left for it to govern. This predicate is that mode switch, kept here so the rule is
 * headless-testable and stated once.
 */
export function searchActive(query: string): boolean {
  return query.trim().length > 0;
}

/**
 * Cover fallback per exhibit slug (audit V7): the FIRST image-index entry for a slug, which is emitted
 * in library→reading order (ADR-0023), so "first" is the exhibit's opening object.
 *
 * Studio's `LibraryHome` has always done "explicit cover ELSE first object's thumbnail"
 * (`gallery-data.ts` `coverOf`, decision `Archie-2308`, spec SCALE-GALLERY-PLAN P3b); the viewer had no
 * fallback at all, so an exhibit without an explicit cover rendered as its title on a blank wash — in
 * the seeded library, the FIRST card, top-left, where the eye lands.
 *
 * Returns an empty map when no index loaded, which is the honest degradation: without `images.json`
 * there is no thumbnail to borrow and the title-on-a-wash placeholder remains the only option.
 */
export function coverFallbacks(index: ImageIndex | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of index?.images ?? []) {
    if (e.thumbnail && !out.has(e.exhibitSlug)) out.set(e.exhibitSlug, e.thumbnail);
  }
  return out;
}

/**
 * Merge the LIVE working-store wall over the HOSTED one (STALENESS st3) — the image-index twin of
 * `mergeGalleries`. Live images front; hosted entries for a slug the live source FRONTS (`liveSlugs`) are
 * DROPPED. Without this, `loadImageIndex` returned the hosted index alone while `mergeGalleries` fronted
 * live exhibits — so a colliding-slug wall tile routed to the LIVE exhibit but carried a HOSTED object id,
 * a dead link. Pure; returns `null` only when neither source exists (→ no wall, ADR-0023 degradation).
 */
export function mergeImageIndex(
  live: ImageIndex | null,
  hosted: ImageIndex | null,
  liveSlugs: ReadonlySet<string>,
): ImageIndex | null {
  if (!live && !hosted) return null;
  const liveImages = live?.images ?? [];
  const hostedImages = (hosted?.images ?? []).filter((e) => !liveSlugs.has(e.exhibitSlug)); // drop stale/collision
  return { images: [...liveImages, ...hostedImages] };
}
