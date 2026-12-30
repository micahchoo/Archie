// exhibits.json — the Library-level Gallery source (UX-Q7). The survey's
// MAJOR greenfield gap: nobody emits a multi-exhibit index, so this is ours to build. Studio
// library-browse and the published Gallery share this one source.
//
// Schema designed FORWARD so v1.1 curation (hero/sections/featured) is additive, not a
// migration: a top-level `library` object (not a flat array), explicit ordering, first-class
// cover/title/description, and a reserved `presentation` namespace.

import { thumbFileName } from "../publish/thumb-name.js";
import type { AObject, Exhibit, Library, Reading, RightsFields } from "../model/model.js";
import type { W3CAnnotationCollection } from "../wadm/types.js";
import { WADM_CONTEXT } from "../wadm/types.js";
import { thumbnailCandidates } from "./thumb-fallback.js";

export interface ExhibitCard {
  slug: string;
  title: string;
  cover?: string;
  description?: string;
  /** Explicit display order (array index at emit time). */
  order: number;
  /** UNLISTED lever (Archie-77b2): `true` marks an exhibit reachable by direct URL but ABSENT from the
   *  public hall (Gallery cards + wall) and the sitemap. Default (omitted) = LISTED. Consumers split on
   *  this: the `/{slug}/` page + og:image + cite card read EVERY card (reachability), while the hall and
   *  `exhibitSlugs`/sitemap read only the LISTED subset. `mergePublishedIndexes` carries it verbatim for
   *  a preserved (non-owned) card, and `loadLibrary` round-trips it back onto `Exhibit`. */
  unlisted?: boolean;
}

export interface ExhibitsJson {
  /** Library framing for the Gallery. Carries `RightsFields` (credit/license) in the friendly model
   *  shape so the Viewer renders the quiet credit line directly and `loadLibrary` restores it raw —
   *  the Archie-convenience mirror of `collection.json`'s IIIF `requiredStatement`/`rights`. */
  library: { id: string; title?: string; summary?: string } & RightsFields;
  exhibits: ExhibitCard[];
  /** Reserved namespace for v1.1 curated-landing config. Empty in v1. */
  presentation: Record<string, never>;
}

/** The name of a library whose author gave it none. Other people see it on the site, so Publish asks for a better one. */
export const UNNAMED_LIBRARY = "Archie Library";

/** Derived-cover width — matches the viewer's plate width (MediaThumbnail.svelte). */
const COVER_WIDTH = 480;

/**
 * Cover fallback (thumbnail-mitigations gap 5): when no cover is authored, derive one from the first
 * IMAGE object — the same discriminator the viewer's `thumbKind` uses (an `xyz` tileSource is a map,
 * not an image; otherwise `mediaType ?? "image"` decides) — preferring its baked `thumbnail`, else a
 * renderable URL for its source via `thumbnailCandidates` (IIIF service base → sized JPEG; plain image URL →
 * passthrough). All-AV and empty exhibits stay coverless: an `<img>` can't render an audio source, and
 * the Gallery's title-text card is the honest fallback there.
 *
 * Working `/assets/…` and `/assets-thumb/…` refs are emitted TREE-RELATIVE under the exhibit's slug
 * (`{slug}/assets-thumb/{name}` — the layout publishLibrary's asset pass writes): this projection runs
 * BEFORE that pass and deliberately takes no baseUrl (self-contained — one derivation site for hosted,
 * portable, and live galleries alike). A consumer that serves the tree from its own root resolves them
 * directly; one that can't (e.g. the hosted viewer's separate data base) degrades to the Gallery's
 * broken-cover title fallback (#10) — never worse than the pre-derivation text card.
 */
function pictureOf(o: AObject, slug: string): string {
  const ref = thumbnailCandidates(o, COVER_WIDTH)[0]!;
  const [, dir, name] = /^\/(assets(?:-thumb)?)\/(.+)$/.exec(ref) ?? [];
  return name === undefined ? ref : `${slug}/${dir}/${dir === "assets" ? name : thumbFileName(name)}`;
}
const deriveCover = (e: Exhibit): string | undefined => { const item = coverItemOf(e); return item && pictureOf(item, e.slug); };

interface ShowsPicture { id: string; mediaType?: string; tileSource?: { kind: string }; thumbnail?: string; hidden?: true | undefined }
const isImage = (o: ShowsPicture): boolean => o.tileSource?.kind !== "xyz" && (o.mediaType ?? "image") === "image";

/** Can this item be the cover? A sound has no picture, nor has a film that Archie could take none from. Visitors do not see a hidden one. */
export const canBeCover = (o: ShowsPicture): boolean => !o.hidden && (o.tileSource?.kind === "xyz" || isImage(o) || (o.mediaType === "video" && !!o.thumbnail));

/** The item that the author chose, when it can be the cover now. */
export const chosenItemOf = <T extends ShowsPicture>(e: { objects: readonly T[]; coverItem?: string }): T | undefined =>
  (e.coverItem === undefined ? undefined : e.objects.find((o) => o.id === e.coverItem && canBeCover(o)));

/** The item whose picture stands for the exhibit: the one that the author chose, else the first image that visitors see. */
export const coverItemOf = <T extends ShowsPicture>(e: { objects: readonly T[]; coverItem?: string }): T | undefined =>
  chosenItemOf(e) ?? e.objects.find((o) => !o.hidden && isImage(o));

/** The cover that somebody chose by its address. A path in the exhibit's own files is one that an earlier publish derived, and a library
 *  that an Archie from before 29 December 2026 opened from that publish carries it. Its file can have another name now,
 *  so it is derived again. */
export const chosenCover = (e: Exhibit): string | undefined => (e.cover && !/^\/?(?:[^/:]+\/)?assets(-thumb)?\//.test(e.cover) ? e.cover : undefined);

/** The picture that stands for an exhibit: on its card, and at the start of its text page. */
export const coverOf = (e: Exhibit): string | undefined => (chosenItemOf(e) ? undefined : chosenCover(e)) ?? deriveCover(e);

/** The cover on a published card that somebody chose, for the exhibit as it is opened again. One that `deriveCover` makes
 *  from the same objects is Archie's own, so it has to follow them. A copy cannot tell it from a choice of the same picture.
 *  An older Archie also made it from a hidden item, in the author's own copy. */
export function chosenCoverOf(card: ExhibitCard, opened: Exhibit): string | undefined {
  const asOlder = { ...opened, objects: opened.objects.map(({ hidden: _, ...o }) => o) };
  return card.cover === undefined || [opened, asOlder].some((e) => card.cover === deriveCover(e)) ? undefined : chosenCover({ ...opened, cover: card.cover });
}

export function toExhibitsJson(library: Library): ExhibitsJson {
  return {
    library: {
      id: library.id,
      ...(library.title !== undefined ? { title: library.title } : {}),
      ...(library.summary !== undefined ? { summary: library.summary } : {}),
      ...(library.rights !== undefined ? { rights: library.rights } : {}),
      ...(library.requiredStatement !== undefined ? { requiredStatement: library.requiredStatement } : {}),
      // Library-level descriptive metadata passes through raw (Archie-c6bf), exactly as
      // rights/requiredStatement do — loadLibrary restores it from here (the IIIF display pairs
      // live on collection.json via rightsProps; THIS is the lossless model-shape mirror).
      ...(library.metadata && library.metadata.length ? { metadata: library.metadata } : {}),
    },
    exhibits: library.exhibits.map((e, order) => {
      const cover = coverOf(e);
      return {
        slug: e.slug,
        title: e.title,
        ...(cover !== undefined ? { cover } : {}),
        ...(e.summary !== undefined ? { description: e.summary } : {}),
        order,
        ...(e.unlisted ? { unlisted: true } : {}), // default LISTED — only tag the card when the producer opts out
      };
    }),
    presentation: {},
  };
}

/**
 * One IIIF AnnotationCollection per Reading (ADR-0007): the `partOf` target each per-canvas reading
 * page cites. Header-only (no `total`/`first` — the member annotations live in the per-canvas pages,
 * not embedded here), carrying the Reading's name/description as `label`/`summary` so a pure IIIF
 * consumer can label the group. The `id` is supplied by the caller (the published collId path), so
 * this serializer stays origin-agnostic. Uses the `en` language tag to match the Reading's authored
 * copy (NOT the `none` map the spatial layers use).
 */
export function toReadingCollection(reading: Reading, id: string): W3CAnnotationCollection {
  return {
    "@context": WADM_CONTEXT,
    id,
    type: "AnnotationCollection",
    label: { en: [reading.name] },
    // The reading's own voice: full prose when authored, else the one-line description. Raw markdown,
    // like note bodies in the pages — a pure IIIF consumer treats summary as plain-ish text either way.
    ...(reading.prose || reading.description ? { summary: { en: [reading.prose ?? reading.description!] } } : {}),
  };
}
