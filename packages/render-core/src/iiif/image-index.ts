// Library-level image index (ADR-0023 / SCALE-GALLERY Phase 3, spike-0004 §1). A flat, publish-time
// projection of every Object across the Library — the Viewer Gallery's all-images wall reads THIS one
// file (`images.json`) instead of eager-fetching every manifest at landing.
//
// Built by reading each exhibit's PUBLISHED `manifest.json` AFTER the write loop, so it is uniform for
// freshly-written AND incrementally-skipped exhibits (a skipped exhibit's manifest is the untouched prior
// one — still correct).

import type { Filesystem } from "../fs/seam.js";
import type { Library, MediaType } from "../model/model.js";
import { fsJsonSource } from "../publish/read.js";
import { notesOnHidden, objectsFromManifest } from "./manifest.js";
import { hiddenNames, type HiddenNames } from "../publish/hidden-links.js";
import type { IIIFManifest } from "./presentation.js";
import type { XyzTileSource } from "./resolve.js";
import { thumbnailCandidates } from "./thumb-fallback.js";
import { mapLimit, PUBLISH_CONCURRENCY } from "../concurrency.js";

/** One Object in the library-level image index (ADR-0023 pinned format). */
export interface ImageIndexEntry {
  objectId: string;
  exhibitSlug: string;
  title: string;
  /** The picture to show. A file of this tree is named from the tree's root (`{slug}/assets-thumb/…`), as a
   *  cover in `exhibits.json` is, so it is found wherever the tree is: on a server, in a zip or in a browser's
   *  storage. A small image has no baked thumbnail and is its own picture. Omitted for a recording without a
   *  poster and for a map: they show the sign of their type. */
  thumbnail?: string;
  /** Omitted for an image. */
  mediaType?: MediaType;
  /** Present for a map only. */
  tileSource?: XyzTileSource;
  /** Canvas dimensions when known — lets the wall lay out a justified grid without measuring each thumb. */
  width?: number;
  height?: number;
}

/** The `images.json` payload (pre-`stamp()`): entries in library order, then per-exhibit reading order. */
export interface ImageIndex {
  images: ImageIndexEntry[];
  /** Only in an author's own copy with items that are hidden from visitors, which are not in `images`: how a reader that
   *  opens such a copy knows what must not be shown (shown-source.ts). */
  hidden?: HiddenNames;
}

/**
 * Project the published tree into the library-level image index. Reads each `{slug}/manifest.json` in
 * `library.exhibits` order, then each manifest's canvas (reading) order.
 *
 * Issue 25a (absent-vs-failed reconciliation): the manifest read goes through `getOptional`, whose Issue-23
 * contract is **absent (404 / not-found) → null; failed (torn JSON / read fault) → throw `FailedReadError`**.
 * So a genuinely-ABSENT manifest (an empty / never-written exhibit) contributes nothing — an empty Library
 * still yields the valid empty index `{ images: [] }` — but a TORN manifest **propagates loud** rather than
 * silently vanishing from the wall. This deliberately matches `loadLibrary`'s hard-throw on the same file
 * (site.ts): one corrupt file no longer means two policies (silent-omit here, hard-throw there). The
 * absent→omit branch is retained on purpose — a missing exhibit directory is not a corruption.
 */
export async function buildImageIndex(fs: Filesystem, library: Library): Promise<ImageIndex> {
  const src = fsJsonSource(fs);
  // Read every {slug}/manifest.json under a bounded pool (SCALE-GALLERY: this ran serially post-loop on
  // EVERY publish, incremental included — a 100-manifest sequential re-read). `mapLimit` preserves input
  // order, so entries stay in library order then per-exhibit canvas order (the ADR-0023 pinned format).
  const perExhibit = await mapLimit(library.exhibits, PUBLISH_CONCURRENCY, async (exhibit) => {
    const { slug } = exhibit;
    const manifest = await src.getOptional<IIIFManifest>(`${exhibit.slug}/manifest.json`); // torn → throws (loud); absent → null (omit)
    if (!manifest) return { slug, objects: [], notesOn: [], images: [] };
    const objects = objectsFromManifest(manifest);
    const images = objects.flatMap((object, i): ImageIndexEntry | [] => {
      if (object.hidden) return [];
      const canvas = manifest.items[i]!;
      const map = object.tileSource?.kind === "xyz" ? object.tileSource : undefined;
      const isImage = !map && object.mediaType === undefined;
      const picture = canvas.thumbnail?.[0]?.id ?? (isImage ? thumbnailCandidates(object, 240)[0] : undefined);
      // `{baseUrl}{slug}/`: the address the exhibit was published for, which need not be where it is read.
      const published = canvas.id.slice(0, canvas.id.lastIndexOf("/canvas/") + 1);
      const thumbnail = picture?.startsWith(published) ? `${exhibit.slug}/${picture.slice(published.length)}` : picture;
      return {
        objectId: object.id,
        exhibitSlug: exhibit.slug,
        title: object.label,
        ...(thumbnail !== undefined ? { thumbnail } : {}),
        ...(object.mediaType !== undefined ? { mediaType: object.mediaType } : {}),
        ...(map ? { tileSource: map } : {}),
        ...(object.width !== undefined ? { width: object.width } : {}),
        ...(object.height !== undefined ? { height: object.height } : {}),
      };
    });
    return { slug, objects, notesOn: notesOnHidden(manifest), images };
  });
  const hidden = hiddenNames(perExhibit);
  return { images: perExhibit.flatMap((e) => e.images), ...(hidden ? { hidden } : {}) };
}
