// Publish primitive (CONTEXT: "Publish = zip-primitive + per-host adapters"). Assemble the
// whole published-site DATA tree through the Filesystem seam:
//   collection.json · exhibits.json · images.json (library-level image index, ADR-0023) · search.json (ADR-0030)
//   {slug}/manifest.json
//   {slug}/canvas/{objId}/annotations.json   — PER-CANVAS heads page (what the manifest links to)
//   {slug}/annotations/history/{logicalId}.json + index.json   — history sidecar (reload/merge); in a copy for the
//                                              public, one version for each note (ADR-0028)
// The zip is the architectural primitive; the GH-Pages Contents-API adapter (~200 LOC, network)
// is a thin browser layer over the resulting tree. This module also writes the static
// archival pages, sitemaps and CITATION.cff, and the tree's own viewer (viewer.html + _viewer/) when
// the app supplies the bundle.

import { isNotFound, type Filesystem, type FsDirectory } from "../fs/seam.js";
import { canRead } from "../fs/can-read.js";
import { MemoryFilesystem } from "../fs/memory.js";
import { ZipFilesystem } from "../fs/zip.js";
import type { Library } from "../model/model.js";
import { sanitizeMetadataEntries, withoutOriginal } from "../model/model.js";
import { readReadings } from "../model/colour.js";
import { fromHistoryPage } from "../spine/deserialize.js";
import type { AnnotationLog, AnnotationRecord, W3CAnnotation, W3CAnnotationPage } from "../wadm/types.js";
import { publicLibrary } from "./public-library.js";
import { buildLinkIndex, encodeLinkRef, resolveViewerLink, validateLink, rewriteArchieLinks, type LinkTarget } from "../link/link.js";
import { toCollection } from "../iiif/collection.js";
import { chosenCoverOf, toExhibitsJson, toReadingCollection, type ExhibitsJson } from "../iiif/exhibits.js";
import { buildImageIndex } from "../iiif/image-index.js";
import { toManifest, coverItemIn, objectsFromManifest, canvasIdMap, sectionsFromManifest, sectionsToAnnotationCollection, sectionName, embedHeadsIntoManifest, findCanvasesMissingDimensions, type HeadsEmbed } from "../iiif/manifest.js";
import { rightsFromIIIF } from "../iiif/rights.js";
import { canvasIdFor, rebaseCanvasId } from "../iiif/canvasid.js";
import type { AnnotationLike } from "../geometry/selector.js";
import { readyForShapes } from "../geometry/shapes-on-demand.js";
import { withParts } from "../geometry/section-part.js";
import { isIdentityScale, scaleMediaFragmentValue, scaleTarget, withoutPixelUnit, type SelectorScale } from "../geometry/rescale.js";
import { langMap, type IIIFManifest, type LangMap } from "../iiif/presentation.js";
import type { Exhibit, AObject, Section, Reading, RightsFields } from "../model/model.js";
import type { DziTileSource, TileSourceDescriptor } from "../iiif/resolve.js";
import { fsJsonSource, migratedFsJsonSource, type JsonSource } from "./read.js";
import { libraryPageHtml, exhibitPageHtml, sitemapTxt, sitemapXml, viewerShellHtml, readerParts, type ReaderPage, treeViewerBase, NOT_FOUND_PAGE, notFoundPageHtml, savedPageHtml, TREE_VIEWER_DIR, TREE_VIEWER_ENTRY, type StaticPageOptions } from "./static-pages.js";
import { TREE_VIEWER_PAGE } from "./tree-viewer-page.js";
import { fontsForPage, READER_FONTS_CSS } from "./reader-fonts.js";
import { citationCff } from "../cite/citation.js";
import { readAnnotationsReport, AnnotationsCorruptError } from "../spine/persist.js";
import { writeJson } from "../spine/page-store.js";
import { writeStructure } from "../spine/structure-persist.js";
import { sectionRecordsFromPage } from "../spine/structure-serialize.js";
import { localSectionId, type SectionLog } from "../spine/structure.js";
import { asExhibitId, asLibraryId, type ExhibitId } from "../wadm/brand.js";
import { toHistory } from "../spine/serialize.js";
import { inListedReading, projectHeads } from "../spine/heads.js";
import { headsPageFromRecords, headsPagesByReading, citationIdMap, targetSource, recordsByLogicalId } from "../spine/serialize.js";
import { stamp } from "../migrate/migrate.js";
import { ARCHIE_LIBRARY_MARKER, classifyArchieMarker, NotAnArchieLibraryError, type ArchieMarker } from "./marker.js";
import { SEARCH_FILE, buildSearchFile } from "./search-file.js";
import { ASSET_PREFIX, THUMB_PREFIX } from "./asset-prefix.js";
import { logFromPages, presentLog } from "./present-log.js";
import { thumbFileName } from "./thumb-name.js";
import { publicNames, STORED_NAMES, type PublicNames } from "./public-names.js";
import { inLine, mapLimit, PUBLISH_CONCURRENCY } from "../concurrency.js";
import { HashingFilesystem, type FixityRecord } from "../fs/hashing.js";
import { OwnFiles, asDiskCompares } from "./own-files.js";
import { OWN_LIST_FILE } from "./own-list-names.js";
import { FIXITY_MANIFEST_NAME, formatFixityManifest, mergeFixity, parseFixityManifest, type FixityEntry } from "./fixity.js";

export interface PublishOptions {
  /** Absolute base for ids, e.g. `https://user.github.io/lib/`. */
  baseUrl?: string;
  /**
   * Provide bytes for an imported-asset object (source `"/assets/{name}"`, e.g. a Studio file
   * import). When given, publishLibrary writes the bytes into the published tree at
   * `{slug}/assets/{name}` and rewrites the canvas image URL to the published path. Without it,
   * `/assets/` sources are left as-is (the asset won't be served — see P2-X). Keyed by (slug, name).
   *
   * Only this read finds out whether a file could be converted. If the bytes are not what the library said, give
   * them with the object that is true of them (its `/assets/` source, type and size): it is published in place of
   * `obj`, so the names of the thumbnail and the tiles, and every index, follow from it. `scaleSelectors` is asked
   * about an exhibit after all of its assets.
   */
  getAsset?: (slug: string, name: string, obj: AObject) => Promise<ArrayBuffer | Blob | AssetInstead | null>;
  /**
   * Provide bytes for an object's PRESERVED ORIGINAL (the untouched pre-bake source).
   * When given, publishLibrary writes each object's `originalName` into `{slug}/assets-original/{name}`
   * for citation, and names it in the manifest. Opt-in — without it, originals stay in the working store and
   * never ship, and the manifest does not name them. Keyed by (slug, name). Give a lazy `Blob`: only one per
   * exhibit is read at a time. Null = it could not be had; the publish goes on and reports `missingOriginals`.
   */
  getOriginal?: (slug: string, name: string) => Promise<ArrayBuffer | Blob | null>;
  /**
   * Provide bytes for an imported asset's BAKED THUMBNAIL — a small gallery/overview derivative so the
   * published grid loads a shrunk plate, not the full-resolution master (the multi-object load win).
   * Keyed by (slug, asset name), same name as the master. When given AND the object carries a
   * `thumbnail`, publishLibrary writes the bytes to `{slug}/assets-thumb/{thumbFileName(name)}` and rewrites
   * `object.thumbnail` to that published URL. Without it (or without bytes) the thumbnail is dropped, so
   * the manifest never references a thumbnail that wasn't published (the grid then derives at runtime).
   */
  getThumbnail?: (slug: string, name: string) => Promise<ArrayBuffer | Blob | null>;
  /**
   * The assets of an exhibit that `getThumbnail` has a thumbnail for, by asset name. Asked at most once for an
   * exhibit, and only when its images are written and one of them has no `thumbnail`: a library that was opened
   * from a published copy before 28 December 2026 has the files and lost the names. Images that never had a
   * thumbnail ask too, so this must be one listing and not a look at each file.
   */
  thumbnailNames?: (slug: string) => Promise<ReadonlySet<string>>;
  /**
   * Generate a Deep Zoom (DZI) tile pyramid for an imported-asset object AT PUBLISH TIME (Q-9/Q-11).
   * App-supplied: the slicer uses OffscreenCanvas (browser-only), so core stays browser-agnostic by
   * injection — Node/tests simply omit it. Given the asset bytes, return the sliced tiles (keyed
   * `{level}/{col}_{row}.{ext}`) plus the DZI descriptor, or null to leave the object a single image.
   * publishLibrary writes the tiles to `{slug}/{name}_files/…` and stamps `tileSource` (its `filesPath`
   * rewritten to the published pyramid) so the viewer deep-zooms from fast local tiles instead of the
   * full master / a slow remote IIIF. The single-image `source` stays as a fallback. Keyed by (slug, name).
   *
   * The 4th argument is the object being published. A RE-USE caller (republish-tree.mts, loading with
   * loadLibrary's `preservePublishFields`) reads the preserved DZI descriptor off `obj.tileSource` and
   * returns the tree's own tiles — publish re-stamps `filesPath` at the new base, nothing is re-sliced.
   */
  tileObject?: (slug: string, name: string, bytes: ArrayBuffer | Blob, obj: AObject) => Promise<{ descriptor: DziTileSource; tiles: Map<string, Blob> } | null>;
  /**
   * Bake a REMOTE IIIF/image object into a LOCAL DZI pyramid at publish time (Q-9) — so the published
   * viewer deep-zooms from local tiles instead of depending on a slow / cross-origin IIIF service (e.g.
   * a 504ing archive.org). App-supplied (browser): fetches the full-resolution source + slices. Given the
   * object, return the tiles + descriptor, or null to leave the remote source as-is. publishLibrary writes
   * the tiles to `{slug}/{objId}_files/…` and stamps `tileSource`; the remote `source` stays a fallback.
   */
  tileRemote?: (slug: string, obj: AObject) => Promise<{ descriptor: DziTileSource; tiles: Map<string, Blob> } | null>;
  /**
   * The interactive Viewer's base URL (the canonical instance, ADR-0013) — when given, the static
   * archival pages (ADR-0014) link each exhibit/note out to the live experience. App-supplied;
   * core never hardcodes an origin.
   */
  viewerBase?: string;
  /**
   * Markdown → SAFE html for the static archival pages' note bodies (ADR-0014 / P-1 Q3): Studio
   * injects the SAME snarkdown+DOMPurify pipeline the live Viewer uses, so static and live
   * sanitization policy cannot drift. Default: entity-escape everything (the non-DOM floor).
   */
  renderBody?: (md: string) => string;
  /**
   * When this site is published (ISO 8601). App-supplied; absent = nothing says a date (no fabricated one).
   * `archie.json` holds all of it. The pages and the sitemap hold only the year, for the citations: so a publish
   * changes the pages whose content changed, and not every page of the site.
   */
  publishedAt?: string;
  /**
   * Publish-generation id (STALENESS / Issue 24), stamped into the root `archie.json` marker (the LAST
   * write = commit point). App-supplied for full control; ABSENT = derived deterministically from the
   * authored library, annotation histories, image projection and the year of `publishedAt`. Identical
   * content is deterministic; note-only changes invalidate hosted caches even without a timestamp.
   * The Viewer keys hosted fetches on `?g=<generation>`.
   */
  generation?: string;
  /**
   * Incremental scope (spike-0002 / SCALE-GALLERY Phase 1.1) — restrict which exhibits this publish
   * (re)writes (the folder-autosave hot path). ABSENT = full projection: the zip / GitHub / preview
   * paths pass nothing, write every file, and stay byte-identical. PRESENT: a text that the file on the
   * disk has already is not written again; only `exhibits` slugs are (re)written; within
   * those, the expensive asset-copy + DZI-tiling + thumbnail BYTE passes run only for `reassets` slugs —
   * others recover their published object projection from the existing manifest (bytes untouched).
   * Library-global projections (collection/exhibits/index/sitemaps) are ALWAYS made again regardless —
   * they are cheap (ADR-0023).
   */
  incremental?: IncrementalScope;
  /**
   * Nobody pressed Save: leave each file that the folder has already. A text is compared whole. A picture, small copy or
   * original by its size and its last 4 KB, and the tiles of a picture stay with it when the last write ended well
   * (`publish/own-files.ts`). ABSENT = each file is written, so a Save repairs all. {@link incremental} has it always.
   */
  leaveSame?: true;
  /** A name for this write. It is in the folder while the write runs, and after one that stopped, so that whoever comes next
   *  knows whose it is (`by` in `publish/own-files.ts`). A tree that is complete does not have it. */
  savedBy?: string;
  /**
   * Orphan pruning (spike-0002) — DELETE these stale entries. DECOUPLED from `incremental` on purpose:
   * a full republish overwrites but never removes, so removals must run on BOTH the incremental hot path
   * AND the full resync / explicit-Save writes (else a deletion is silently forfeited). Processed BEFORE
   * the exhibit-write loop, so a remove-then-recreate in one publish prunes the old tree, then rewrites.
   */
  removedExhibits?: string[];
  removedObjects?: RemovedObject[];
  /**
   * Provide the SECTION REV-LOG for an exhibit at publish time (Archie-aef4 — the collab exchange
   * leg). When it returns a non-empty log, the exhibit's tree carries
   * `{slug}/structure/history/{localId}.json` + `history/index.json` — written by `writeStructure`
   * (pages first, index LAST), the EXACT layout that opening a
   * zip or folder (`readStructureReport`) reads, so publish → exchange → import is a
   * real round trip. Absent callback, `null` or empty log → NO `structure/` dir is written and the
   * published tree stays byte-identical to the pre-structure output (the no-log compatibility pin).
   *
   * FLAG POSTURE: emission is deliberately NOT gated on the `archie.structureRevlog` flag at
   * publish time — it is driven by log EXISTENCE. A log only exists if the flag was ON while
   * authoring; a library that HAS section history must carry it in every published/exported tree
   * regardless of the flag's current position, or a flag flip would silently strand history at the
   * next exchange.
   */
  getStructure?: StructureLookup;
  /** What the marker calls the library ({@link ArchieMarker.library}), so that the next write knows this folder again. */
  libraryMark?: string | undefined;
  /**
   * SELF-REPLICATING PUBLISH (Archie-e09d) — hand the publish step the `<archie-viewer>` embed
   * bundle and the tree carries its OWN interactive viewer: `_viewer/…` + a `viewer.html` shell,
   * with every static page's viewer link rewritten to that tree-relative page instead of
   * {@link PublishOptions.viewerBase}. The result is self-contained: no CDN, no hosted Archie
   * instance, no origin the tree does not control.
   *
   * INJECTED, like `getAsset`/`tileObject`, for the same reason: core cannot read
   * `packages/archie-viewer/dist` (it has no filesystem in a browser, and no dependency on the
   * embed package). The app supplies the bytes; core decides the layout. It is asked
   * before anything is written, and when it fails, so does the publish: a site without its reader is not a site.
   *
   * Returns the bundle's files keyed by the FLAT name they take under `{root}/_viewer/` — the
   * esbuild output is flat (`archie-viewer.js` plus `chunk-*.js` / `reader-*.js` siblings that the
   * entry imports relative to itself), so a name containing `/` is rejected rather than silently
   * written somewhere unexpected. Must include {@link TREE_VIEWER_ENTRY}.
   *
   * ABSENT (the default) = byte-identical output to before: no `_viewer/`, no `viewer.html`, no
   * `.nojekyll`, and `viewerBase` keeps its current meaning. That is for a tree that a viewer opens: a working
   * folder, a `.archie.zip`, a deposit.
   */
  getViewerBundle?: () => Promise<ViewerBundleFiles>;
  /** Write a `404.html` at the root, for a tree that will be a website. A page there that Archie did not
   *  write stays. Absent = no such file: it would be clutter in a working folder or a zip. */
  notFoundPage?: boolean;
  /**
   * FIXITY MANIFEST (Archie-039e) — write `manifest-sha256.txt` at the tree root, listing a SHA-256
   * for every payload file, in BagIt RFC 8493 line format. Written SECOND-TO-LAST: after all content,
   * immediately BEFORE `archie.json`, so the marker stays the sole commit point
   * (render-core-data-integrity rule 1) and a torn publish leaves a tree that reads as stale, never
   * as complete-and-verified.
   *
   * OPT-IN, like every other tree-shaping option here: absent = byte-identical output to before, no
   * extra file, no hashing cost. See `publish/fixity.ts` for why a separate manifest agrees with
   * ADR-0020's rejection of a hash on the marker rather than reversing it.
   *
   * The manifest covers everything except itself and `archie.json` (which is written after it and so
   * cannot be in it). Under {@link PublishOptions.incremental} the manifest is still complete: hashes
   * for files this pass did not rewrite are carried forward from the prior manifest — see
   * `mergeFixity` for why that is sound.
   */
  fixity?: boolean;
  /**
   * SELECTOR RESCALE (Archie-4b0a) — the per-object linear factor from the AUTHORED master's pixel
   * space to the pixel space of the image this publish actually SERVES. Return `null` (or omit the
   * option) for an object whose pixels did not move.
   *
   * WHY IT IS A CALLBACK AND NOT A COMPUTATION. Annotation geometry is absolute image pixels against
   * the master (`xywh=pixel:…`, SvgSelector polygons), and the viewer maps it off the LOADED image's
   * content size (render-mount `overlay-core.ts` / `fitbounds.ts`, OSD `viewport.imageToViewportRectangle`). Any
   * tier that re-encodes an image smaller — Studio's web tier at 2400 px — therefore has to move the
   * selectors with it, and only the tier knows by how much: it computed the served dimensions with
   * `fitWithin` before any encode ran (`apps/studio/src/publish-tier.ts` `projectLibraryForTier`).
   * render-core cannot re-derive the factor from the library it is handed, because that library
   * ALREADY carries the served dimensions — the master's are gone by the time it gets here.
   *
   * PROJECTION ONLY, the same posture as `rebaseCanvasId`: the per-canvas heads pages and the
   * manifest's Range `start` are scaled; the history sidecar (`annotations/history/`) keeps the
   * authored master-space coordinates verbatim, so a load→publish round trip rescales from canonical
   * each time instead of compounding.
   *
   * ABSENT = byte-identical output. Returning `{ sx: 1, sy: 1 }` is likewise a no-op (`isIdentityScale`).
   * With {@link PublishOptions.presentOnly} the history is scaled too: it is then made of the same versions as the
   * pages, and whoever opens the copy gets the smaller images with it.
   * Anything that cannot be scaled EXACTLY is left untouched and reported in
   * {@link PublishResult.unscaledSelectors} rather than shipped with wrong coordinates.
   */
  scaleSelectors?: (slug: string, objectId: string) => SelectorScale | null;
  /**
   * A COPY FOR THE PUBLIC (ADR-0028): it holds what a visitor can see now, and nothing that the author took away or
   * hides (`publicLibrary`). It never has an original, also when {@link PublishOptions.getOriginal} is given.
   * One version of each living note, no deleted note, no earlier wording, no section history, and no name of a person
   * who only wrote an earlier version. A note's box in pixels has no `pixel:`, which other viewers need. What an earlier publish left in this tree goes as well: those files, the pages
   * and the media of items that are gone, and the histories of exhibits that are gone.
   *
   * ABSENT = the whole history is in the tree. Give that to the author, or to a person who works on the library.
   */
  presentOnly?: true;
  /** THE AUTHOR'S OWN COPY, a save or a working copy. It has no page, no sitemap and no list for a search: with those it looks
   *  like the website, and shows hidden items to everyone when somebody puts it online. Its one page says what it is. */
  saved?: true;
  /** Files get the public names of ADR-0034, not those of the store. {@link presentOnly} has it too. The callbacks above are
   *  still asked by the stored name, and the report names a file by it. */
  neutralNames?: true;
}

/** An answer of {@link PublishOptions.getAsset}: these bytes, and the object they are. */
export interface AssetInstead { bytes: ArrayBuffer | Blob; object: AObject }

/** The embed bundle's files for {@link PublishOptions.getViewerBundle}, keyed by flat filename. */
export type ViewerBundleFiles = ReadonlyMap<string, string | ArrayBuffer | Blob>;

/**
 * Which exhibits an incremental publish must rewrite (spike-0002). `reassets` is a subset of `exhibits`:
 * a slug there reruns the asset-copy + tiling byte passes; a slug only in `exhibits` rewrites its
 * JSON/HTML but recovers its object projection from the prior manifest (bytes untouched). Slugs are the
 * per-exhibit directory names. Removals live in `PublishOptions.removedExhibits/removedObjects` (they
 * apply to full writes too), NOT here.
 */
export interface IncrementalScope {
  /** Exhibit slugs whose data-tree files to rewrite; exhibits not listed are skipped entirely. */
  exhibits: Set<string>;
  /** Subset of `exhibits` whose asset/tile/thumbnail byte passes must rerun (object added / asset changed). */
  reassets: Set<string>;
}

/** Look up the annotation log for an Exhibit (by Exhibit id). */
export type LogLookup = (exhibitId: string) => AnnotationLog;

/** Look up the section rev-log for an Exhibit — the structure sibling of {@link LogLookup}.
 *  Async-friendly (app stores read it off disk); the `slug` rides along because app stores key
 *  their per-exhibit structure dirs by slug. Return `null` for an exhibit without a log: a history that an
 *  earlier write left in the tree is then deleted. Return `[]` when the log could not be read: it stays. */
export type StructureLookup = (exhibitId: string, slug: string) => Promise<SectionLog | null> | SectionLog | null;

/** An in-body `archie:` link whose target didn't resolve in the Library at publish time. */
export interface BrokenLink {
  exhibitSlug: string;
  logicalId: string;
  target: LinkTarget;
}

/** A published Canvas with an Image body but no `width`/`height` — spec-non-conformant (IIIF
 *  Presentation 3 §Canvas); usually a failed ingest-time dimension probe (see manifest.ts
 *  `findCanvasesMissingDimensions`). */
export interface IncompleteCanvas {
  exhibitSlug: string;
  canvasId: string;
  label: string;
}

/** An `/assets/{name}`-sourced object whose bytes the wired `getAsset` could not produce: the
 *  manifest ships with the raw working source (there is nothing better to write), which no server
 *  will satisfy — the published exhibit's image is BROKEN. Reported, not thrown: one lost asset
 *  must not veto the rest of the library, but shipping it silently is how an assetless export
 *  passes for a complete one (the 2026-07-19 round-trip loss). Only populated when `getAsset` is
 *  wired — a caller that omits it has opted out of asset handling entirely (see PublishOptions). */
export interface MissingAsset {
  exhibitSlug: string;
  objectId: string;
  name: string;
}

/** A selector on a RESCALED object that this publish could not scale exactly, and therefore shipped
 *  in the AUTHORED master's pixel space — i.e. in the wrong place, by the object's rescale factor.
 *  Reported for the same reason `missingAssets` is: the alternatives are inventing a transform for
 *  geometry the shape vocabulary does not cover, or shipping the loss silently. Empty whenever
 *  {@link PublishOptions.scaleSelectors} is absent or returns identity — there is nothing to miss. */
export interface UnscaledSelector {
  exhibitSlug: string;
  objectId: string;
  /** The note's stable logical id, or the SECTION id when the selector is a narrative Range `start`. */
  logicalId: string;
  /** Which coordinate form defeated the scaler (a `<path>`, a transform, a torn fragment). */
  reason: string;
}

/** A published manifest ref (`source` or `thumbnail`) pointing at an asset file that is NOT in the
 *  tree this publish produced — the 404 class. Distinct from MissingAsset: that one is "getAsset
 *  could not give me the bytes", known at write time and specific to the asset pass. This one is a
 *  CLOSING INVARIANT over the finished manifest, so it catches a dangling ref whatever produced it —
 *  a working-store path that escaped rewriting, or a stale ref inherited from a previous publish and
 *  mirrored forward by the JSON-only recovery path (Archie-19d7's second hole, which no write-time
 *  check can see because that path writes no bytes and inspects no files). Reported, not thrown, for
 *  MissingAsset's reason: one bad ref must not veto the library. */
export interface DanglingRef {
  exhibitSlug: string;
  objectId: string;
  field: "source" | "thumbnail";
  ref: string;
}

/** What publishLibrary reports back: the broken intra-Library links it degraded, any
 *  spec-non-conformant Canvases (missing dimensions) it shipped anyway, any imported-asset
 *  sources whose bytes were unavailable, any manifest asset ref with no file behind it (both
 *  shipped dangling — surface these to the publisher), and any selector a rescaling publish had
 *  to leave in the authored pixel space. */
/** An exhibit that the library has not at this address, and whose folder is still in the tree. `now`: where the library
 *  has it. Without that, it is gone from the library. */
export interface LeftExhibit { slug: string; title: string; now?: { slug: string; title: string } }

export interface PublishResult {
  brokenLinks: BrokenLink[];
  incompleteCanvases: IncompleteCanvas[];
  missingAssets: MissingAsset[];
  /** Originals that `getOriginal` could not give. One that the tree already holds stays there. */
  missingOriginals: MissingAsset[];
  unscaledSelectors: UnscaledSelector[];
  danglingRefs: DanglingRef[];
  /** Exhibits of an earlier publish that are gone from the library, or whose old folder could not go after they got another
   *  address. Their folders are still here, with their pages,
   *  notes and pictures, and go online with the rest. Empty without {@link PublishOptions.presentOnly}. */
  leftExhibits: LeftExhibit[];
  /** Exhibits that were NOT written: the folder with that name has files that Archie did not make. */
  taken: LeftExhibit[];
  /** Files that were not written, because another file is there that Archie did not make. */
  inTheWay: string[];
  /** Files of Archie's that were not as it had left them. They are written again: a page that stays could show what the
   *  author deleted since. */
  changed: string[];
  /** Files in Archie's own directories that stay because nothing proves that Archie made them. They go online with a
   *  site. Without {@link PublishOptions.presentOnly} nobody looks for them, so only those that a removal met are here. */
  unproven: string[];
  /** Asked to go, and still here: the thing is in the library at another place, and that is not completely written. The
   *  caller asks again at its next write. */
  waiting: Waiting[];
  /**
   * The fixity manifest this publish wrote, as records — present only when
   * {@link PublishOptions.fixity} was set. Exactly the lines of `manifest-sha256.txt`, plus each
   * file's byte length, which the manifest FORMAT does not carry: a BagIt `Payload-Oxum` needs the
   * octet count, and re-reading the tree to get it would defeat the point of hashing in the write
   * pass. `bytes` is `null` for a line CARRIED FORWARD from a prior manifest on an incremental
   * publish — that pass never saw those bytes and the prior manifest recorded no size.
   */
  fixity?: PublishedFixity[];
}

/** An exhibit, or one of its items. */
export interface Waiting { slug: string; objId?: string }

/** One line of the written `manifest-sha256.txt`; `bytes` is null for a carried-forward entry
 *  (see {@link PublishResult.fixity}). */
export interface PublishedFixity extends FixityEntry {
  bytes: number | null;
}

interface LinkRewrite {
  resolve: (target: LinkTarget) => string;
  validate: (target: LinkTarget) => boolean;
}

/**
 * Rewrite a head record's in-body `archie:` refs to published display URLs (the PROJECTION step —
 * the history sidecar keeps raw refs as the round-trip source). Returns the record unchanged unless
 * a body actually carried a ref; broken refs are pushed to `sink` for publish-time warnings.
 */
function rewriteHeadBodies(rec: AnnotationRecord, exhibitSlug: string, rw: LinkRewrite, sink: BrokenLink[]): AnnotationRecord {
  if (rec.body === undefined) return rec;
  const arr = Array.isArray(rec.body) ? rec.body : [rec.body];
  let changed = false;
  const next = arr.map((b) => {
    const v = (b as { value?: unknown }).value;
    if (typeof v !== "string" || !v.includes("archie:")) return b;
    const { md, broken } = rewriteArchieLinks(v, rw);
    for (const t of broken) sink.push({ exhibitSlug, logicalId: rec.logicalId, target: t });
    if (md === v) return b;
    changed = true;
    return { ...b, value: md };
  });
  if (!changed) return rec;
  return { ...rec, body: Array.isArray(rec.body) ? next : next[0]! };
}

/** Re-mint a head's canvas target onto the base being published to, when it provably denotes one of
 *  THIS exhibit's canvases at some other origin (see `rebaseCanvasId` for why this is not a fuzzy
 *  match). Applied to the CONSUMER PROJECTION only — the same posture as `rewriteHeadBodies` beside
 *  it: the history sidecar keeps the authored target verbatim, so a load→publish round trip rebases
 *  from canonical each time rather than compounding. Returns the record unchanged when nothing moves. */
function rebaseHeadTarget(rec: AnnotationRecord, base: string, slug: string, isObjectId: (id: string) => boolean): AnnotationRecord {
  const t = rec.target;
  if (typeof t === "string") {
    const next = rebaseCanvasId(t, base, slug, isObjectId);
    return next === t ? rec : { ...rec, target: next };
  }
  const next = rebaseCanvasId(t.source, base, slug, isObjectId);
  return next === t.source ? rec : { ...rec, target: { ...t, source: next } };
}

/**
 * Rescale a head's selector from the AUTHORED master's pixel space into the space of the image this
 * publish serves (Archie-4b0a). CONSUMER PROJECTION ONLY, beside `rebaseHeadTarget` and for the same
 * reason: the history sidecar keeps the authored coordinates, so a load→publish round trip rescales
 * from canonical rather than compounding.
 *
 * `record.geo` is deliberately NOT touched — a `GeoAnchor` is WGS84 lng/lat (`wadm/types.ts:279`),
 * not image pixels, so re-encoding the image at 40% moves nothing about where on Earth a note points.
 */
function scaleHeadTarget(rec: AnnotationRecord, s: SelectorScale | null, exhibitSlug: string, objectId: string, sink: UnscaledSelector[]): AnnotationRecord {
  if (s === null || isIdentityScale(s)) return rec;
  const r = scaleTarget(rec.target, s);
  if (r.unscalable !== undefined) {
    sink.push({ exhibitSlug, objectId, logicalId: rec.logicalId, reason: r.unscalable });
    return rec;
  }
  return r.value === rec.target ? rec : { ...rec, target: r.value };
}

async function writeFile(dir: FsDirectory, name: string, content: string | Blob | ArrayBuffer): Promise<void> {
  const file = await dir.getFile(name, { create: true });
  const w = await file.writable();
  await w.write(content);
  await w.close();
}

/** What {@link writeAboutLibrary} needs beside the library. */
interface AboutLibrary {
  fs: Filesystem;
  own: OwnTree;
  root: FsDirectory;
  opts: PublishOptions;
  baseUrl: string;
  publishedYear: string | undefined;
  viewerFiles: ViewerBundleFiles | undefined;
  viewerAt: (depth: number) => Pick<StaticPageOptions, "viewerBase" | "ownReader">;
  livingNotes: (exhibit: Exhibit) => AnnotationRecord[];
  logsBySlug: Record<string, AnnotationLog>;
  folder: typeof FOR_A_FOLDER | null;
}
/** Every file about the library as a whole: its lists, the index for a search, and its pages. `library` is the one that this
 *  copy shows, in which each file has the name that it has in this copy (ADR-0034). The library with the names of the author's
 *  store is out of reach here, so that no writer can take a name from it: `collection.json` once did. Gives the generation. */
async function writeAboutLibrary(library: Library, { fs, own, root, opts, baseUrl, publishedYear, viewerFiles, viewerAt, livingNotes, logsBySlug, folder }: AboutLibrary): Promise<string> {
  await writeJson(root, "collection.json", toCollection(library, { baseUrl }));
  // After the exhibits, because a card's cover is an object's thumbnail. Stamp the Gallery source with the schema
  // version so it stays migratable. Keep the object for the generation hash (below) so the generation id is a pure
  // function of published content.
  const exhibitsJson = stamp(toExhibitsJson(library));
  await writeJson(root, "exhibits.json", exhibitsJson);
  // Library-level image index (ADR-0023, spike-0004): a cheap always-rewritten projection like
  // exhibits.json — built by reading the just-written / prior manifests, so it stays correct on both full
  // and incremental publishes. Exempt from dirty-tracking; the Viewer Gallery wall reads this one file.
  const imageIndex = stamp(await buildImageIndex(fs, library));
  await writeJson(root, "images.json", imageIndex);
  // From memory, so an exhibit that this publish skips is in it too. On one line: a visitor downloads it.
  if (!opts.saved) await writeFile(root, SEARCH_FILE, JSON.stringify(stamp(buildSearchFile(library, livingNotes, baseUrl))));

  // Marker-last identifies a completed publish. It does not make in-place replacements atomic.
  // Hash authored content in bounded pieces: a note-only edit must change the default generation,
  // without allocating a second serialization of the entire version log.
  const generation = opts.generation ?? generationHash((function* () {
    yield JSON.stringify(library);
    yield JSON.stringify(exhibitsJson);
    yield JSON.stringify(imageIndex);
    yield publishedYear ?? "";
    for (const slug of Object.keys(logsBySlug).sort()) {
      yield slug;
      for (const record of logsBySlug[slug]!) yield JSON.stringify(record);
    }
  })());

  if (opts.saved) await folder?.writeSavedPages(own, root, library);
  else await folder?.writeSitePages(own, root, library, { baseUrl, publishedYear, viewerFiles, generation, exhibitsJson, viewer: viewerAt(0), notFoundPage: opts.notFoundPage === true });
  return generation;
}

/**
 * Write the tree's own viewer (Archie-e09d): the embed bundle under `_viewer/`, the `viewer.html`
 * shell, and `.nojekyll`.
 *
 * `.nojekyll` is not decoration. GitHub Pages runs Jekyll over a pushed tree by default, and Jekyll
 * EXCLUDES every top-level directory whose name starts with `_` — so `_viewer/` would be silently
 * absent on exactly the host this feature is aimed at, while working perfectly everywhere else.
 *
 * What an earlier publish wrote and this reader does not have goes last: until then the page that is there works.
 */
async function writeTreeViewer(own: OwnTree, root: FsDirectory, files: ViewerBundleFiles, library: Library, generation: string): Promise<ReaderPage> {
  const dir = await root.getDirectory(TREE_VIEWER_DIR, { create: true });
  const text = async (name: string) => { const file = files.get(name); return typeof file === "string" || !file ? file ?? "" : new Blob([file]).text(); };
  for (const [name, content] of files) if (name !== TREE_VIEWER_ENTRY) await writeFile(dir, name, content);
  const entry = files.get(TREE_VIEWER_ENTRY)!;
  await writeFile(dir, TREE_VIEWER_ENTRY, entry); // after the parts it asks for
  const code = await text(TREE_VIEWER_ENTRY);
  const version = generationHash([code]);
  const page: ReaderPage = { version, generation, fonts: fontsForPage(await text(READER_FONTS_CSS)), parts: readerParts(code, (name) => files.has(name)) };
  await writeFile(root, TREE_VIEWER_PAGE, viewerShellHtml(library, page));
  // Jekyll off. Empty file; its NAME is the whole signal.
  await writeFile(root, ".nojekyll", "");

  await own.sweep(TREE_VIEWER_DIR, () => false);
  return page;
}

/** Large pictures that are read, cut and written as tiles at one time, in the whole publish. Each holds its file, its pixels
 *  (108 MB for 6000 x 4500) and its tiles, so all at once took 13 GB for 165 photos in the desktop app. Three keep the
 *  computer as busy as that did: the next one is cut while the tiles of two are written. With one or two it waits. */
const CUTS_AT_ONCE = 3;
/** Media files that are copied at one time, and tiles of one picture that are written at one time. The desktop app has each
 *  file whole in memory. With 6, a library of 300 small pictures took longer than without a limit; with 12 it did not. */
const FILES_AT_ONCE = 12;

/** Write a DZI tile pyramid into `{slug}/{name}/` through the fs seam. Tile keys are `{level}/{col}_{row}.{ext}`;
 *  each level subdirectory is created once and reused (the pyramid is hundreds–thousands of tiles).
 *  False: a person's file is at the path of one, so none is written. A picture with a hole is worse than one without
 *  tiles, and the next save that finds no tiles in the manifest cuts them again. */
async function writeTilePyramid(own: OwnTree, exDir: FsDirectory, slug: string, name: string, tiles: Map<string, Blob>): Promise<boolean> {
  if (await own.areTilesInTheWay(`${slug}/${name}`, tiles)) return false;
  await own.willWrite(`${slug}/${name}`, tiles);
  const filesDir = await exDir.getDirectory(name, { create: true });
  const levelDirs = new Map<string, FsDirectory>();
  for (const path of tiles.keys()) {
    const level = path.slice(0, path.indexOf("/"));
    if (!levelDirs.has(level)) levelDirs.set(level, await filesDir.getDirectory(level, { create: true }));
  }
  const write = ([path, blob]: [string, Blob]) => {
    const slash = path.indexOf("/");
    return writeFile(levelDirs.get(path.slice(0, slash))!, path.slice(slash + 1), blob);
  };
  // Several at one time, because only a few pictures are in work, and one tile after the other is slow for each of them.
  // The last one stays the last: `keepsTiles` looks at that one only.
  const all = [...tiles], last = all.pop();
  await mapLimit(all, FILES_AT_ONCE, write);
  if (last) await write(last);
  return true;
}

/** Remove a child if present; a missing entry is not an error (incremental orphan cleanup). */
async function removeIfExists(dir: FsDirectory, name: string): Promise<void> {
  try { await dir.remove(name); } catch (e) { if (!isNotFound(e)) throw e; }
}
/** `{slug}/section-prose.json`: section id → authored prose. Written from 25 to 27 December 2026 only; the
 *  Range's `archie:prose` replaced it. It is still read, and the next write of the exhibit removes it. */
const OLD_SECTION_PROSE_FILE = "section-prose.json";
/** Remove a directory that a prune left empty. One with anything else in it stays. */
async function removeIfEmpty(parent: FsDirectory, name: string): Promise<void> {
  const dir = await getDirOptional(parent, name);
  if (!dir) return;
  for await (const _ of dir.entries()) return;
  await removeIfExists(parent, name);
}
/** A file that would come into the library again when somebody opens this copy. If it is the author's own, they must know. */
async function removeOrReport(own: OwnTree, exDir: FsDirectory, slug: string, name: string): Promise<void> {
  await removeIfExists(exDir, name);
  if (own.unproven.has(`${slug}/${name}`)) own.inTheWay.push(`${slug}/${name}`);
}
/** Delete what an earlier write stored for readings that the exhibit no longer has. */
async function removeStaleReadings(own: OwnTree, exDir: FsDirectory, { slug, readings }: Library["exhibits"][number]): Promise<void> {
  const current = new Set<string>((readings ?? []).map((r) => r.id));
  await own.removeListed(slug, (path) => {
    const id = /^(?:annotations\/readings\/|canvas\/[^/]+\/annotations-)([^/]+)\.json$/.exec(path)?.[1];
    return id !== undefined && !current.has(id);
  });
  const annotationsDir = current.size === 0 && await getDirOptional(exDir, "annotations");
  if (annotationsDir) await removeIfEmpty(annotationsDir, "readings");
}
/**
 * Which files of the exhibit are part of the site now: those that this run wrote (`written`), and those that its
 * manifest names, because a run can leave the pictures as they are. An item whose file could not be read this time
 * (`unread`) keeps what is there under its name, in each quality.
 */
function partOfSite(written: Iterable<string>, { slug, objects }: Library["exhibits"][number], baseUrl: string, unread: readonly string[]): (path: string) => boolean {
  const files = new Set([...written].map(asDiskCompares));
  const starts: string[] = [];
  const here = `${baseUrl}${slug}/`;
  for (const o of objects) {
    for (const ref of [o.source, o.thumbnail]) if (ref?.startsWith(here)) files.add(asDiskCompares(ref.slice(here.length)));
    if (o.originalName !== undefined) files.add(asDiskCompares(`assets-original/${o.originalName}`));
    if (o.tileSource?.kind !== "dzi" || !o.tileSource.filesPath.startsWith(here)) continue;
    const pyramid = `${asDiskCompares(o.tileSource.filesPath.slice(here.length))}/`;
    if (![...files].some((f) => f.startsWith(pyramid))) starts.push(pyramid);
  }
  for (const name of unread) {
    const stem = `${asDiskCompares(name.replace(/\.[^.]*$/, ""))}.`;
    starts.push(stem, `assets/${stem}`, `assets-thumb/${stem}`, `assets-original/${stem}`);
  }
  return (path) => { const p = asDiskCompares(path); return files.has(p) || starts.some((start) => p.startsWith(start)); };
}
/** The exhibits that Archie wrote here before and that the library has not at that address, with the name of each one's
 *  folder. `isHere`: did this folder have the exhibit at `slug` before this write? */
async function leftExhibitsIn(own: OwnTree, src: JsonSource, exhibits: readonly Exhibit[], written: Library, isHere: (slug: string) => boolean): Promise<LeftExhibit[]> {
  return Promise.all((await own.leftFolders(written.exhibits.map((e) => e.slug))).map(async (slug) => {
    const manifest = await src.getOptional<IIIFManifest>(`${slug}/manifest.json`).catch(() => null); // a write can have stopped before it
    const title = Object.values(manifest?.label ?? {})[0]?.[0];
    const items = manifest && Array.isArray(manifest.items) ? objectsFromManifest(manifest).map((o) => o.id) : [];
    const now = exhibits.find((e) => hasMoved(slug, items, e, isHere));
    return { slug, title: typeof title === "string" && title.trim() !== "" ? title : now?.title ?? slug, ...(now ? { now: { slug: now.slug, title: now.title } } : {}) };
  }));
}
/** Is `e` the exhibit that was at `slug` with these items, at another address? A file has no id of an exhibit (ADR-0031). In
 *  the browser where it moved, its id is still made from its first address. Else it has all the items, and is new here: an
 *  exhibit that was here before only got them, and then the author deleted the other one. */
function hasMoved(slug: string, items: readonly string[], e: Exhibit, isHere: (slug: string) => boolean): boolean {
  if (e.slug === slug) return false;
  const has = (id: string) => e.objects.some((o) => o.id === id);
  if (e.id === `ex-${slug}` || e.id === slug) return items.length === 0 || items.some(has);
  return items.length > 0 && !isHere(e.slug) && items.every(has);
}
/** An exhibit that is gone keeps its folder and its pages: only the author can say that they must go. The histories in it
 *  go. No page shows them, and they hold what the author deleted. */
async function removeHistories(own: OwnTree, left: readonly LeftExhibit[]): Promise<void> {
  for (const { slug } of left) await own.sweep(slug, (path) => !/^(?:annotations|structure)\/history\//.test(path));
}
/** Is something of the exhibit that was at `slug` in the library, but not written at its new place? The items say it,
 *  because an exhibit has no id in a file (ADR-0031). One without items looks like each other one without items. */
async function isWaitedFor(src: JsonSource, slug: string, isUnwritten: (id: string) => boolean, notWritten: readonly Exhibit[]): Promise<boolean> {
  const manifest = await src.getOptional<IIIFManifest>(`${slug}/manifest.json`).catch(() => null);
  const items = manifest && Array.isArray(manifest.items) ? objectsFromManifest(manifest) : [];
  return items.length === 0 ? notWritten.some((e) => e.objects.length === 0) : items.some((o) => isUnwritten(o.id));
}
/** An item that went from an exhibit, or one of its files. `history`: the page of a note or a section on it, which goes also
 *  when the item stays. Without that, a write keeps it: the file can be the only good copy of a note. `replaced`: the item
 *  stays, with another picture. Without that, the original of an item that came back stays, whatever the library says. */
export interface RemovedObject { slug: string; objId: string; assetName?: string; originalName?: string; history?: string; replaced?: boolean }
/** Delete the history of each note that went from `slug` to another exhibit with its item: the index does not name it any
 *  more, and it holds old wordings. Only when another exhibit has every version that the file has. A note that no exhibit has
 *  could not be read in this browser, and then the file can be the only good copy. */
async function removeMovedHistory(own: OwnTree, src: JsonSource, slug: string, logs: Readonly<Record<string, AnnotationLog>>): Promise<void> {
  const here = new Set<string>(logs[slug]!.map((r) => r.logicalId)), left: string[] = [], moved = new Set<string>();
  // The list of own files says what is there, so a save reads no directory.
  await own.removeListed(slug, (path) => {
    const id = /^annotations\/history\/([^/]+)\.json$/.exec(path)?.[1];
    if (id !== undefined && id !== "index" && !here.has(id)) left.push(path);
    return false;
  });
  for (const path of left) {
    const page = await src.getOptional<W3CAnnotationPage>(`${slug}/${path}`).catch(() => null);
    const revs = page && Array.isArray(page.items) ? fromHistoryPage(page).map((r) => r.rev) : [];
    if (revs.length > 0 && Object.entries(logs).some(([at, log]) => at !== slug && revs.every((rev) => log.some((r) => r.rev === rev)))) moved.add(path);
  }
  if (moved.size > 0) await own.removeListed(slug, (path) => moved.has(path));
}
/** Delete the section history of an exhibit that has none now. This may be the only copy, so one file that
 *  cannot be read, or that `writeStructure` did not write, keeps all of it. The index goes last: a removal
 *  that stopped part-way is finished by the next write. */
async function removeStaleStructure(src: JsonSource, exDir: FsDirectory, exhibitId: ExhibitId, slug: string): Promise<void> {
  const at = `${slug}/structure/history`;
  let ids: string[];
  try {
    const index = await src.getOptional<Record<string, unknown>>(`${at}/index.json`);
    ids = Object.keys(index ?? {});
    if (ids.length === 0 || !ids.every((id) => !/[\\/]/.test(id) && index![id] === `structure/history/${id}.json`)) return;
    for (const id of ids) {
      const page = await src.getOptional(`${at}/${id}.json`);
      if (page !== null) sectionRecordsFromPage(page, exhibitId); // throws on anything but a history page
    }
  } catch { return; }
  const structDir = await getDirOptional(exDir, "structure");
  const histDir = structDir && await getDirOptional(structDir, "history");
  if (!histDir) return;
  for (const name of [...ids.map((id) => `${id}.json`), "index.json"]) await removeIfExists(histDir, name);
  await removeIfEmpty(structDir, "history");
  await removeIfEmpty(exDir, "structure");
}
/** A file at the top of the tree that not every write has: write it, or remove the one of an earlier write when
 *  `text` is undefined. One that the author made or changed stays as it is. */
async function putOrRemove(own: OwnTree, root: FsDirectory, name: string, text: string | undefined): Promise<void> {
  if (!await own.mayPut(name, text === undefined ? "delete" : "write")) return;
  if (text === undefined) await removeIfExists(root, name); else await writeFile(root, name, text);
}
/** The byte count of `name` in `dir`; 0 when it is not there. */
async function storedSize(dir: FsDirectory, name: string): Promise<number> {
  try { return await (await dir.getFile(name)).size(); } catch (e) {
    if (isNotFound(e)) return 0;
    throw e;
  }
}
/**
 * Copy the originals of an exhibit to `{slug}/assets-original/`, one at a time. `held` = those that are there
 * afterwards. `missing` = those that the source could not give; one that is there already stays.
 * Both have the stored names. An autosave leaves one that is there with the same size and end, as it does a picture (`leaveSame`).
 */
async function writeOriginals(exDir: FsDirectory, { slug, objects }: Library["exhibits"][number], getOriginal: NonNullable<PublishOptions["getOriginal"]>, called: PublicNames): Promise<{ held: Set<string>; missing: Set<string> }> {
  const held = new Set<string>(), missing = new Set<string>();
  const names = new Set(objects.flatMap((o) => o.originalName || []));
  if (names.size === 0) return { held, missing };
  const dir = await exDir.getDirectory("assets-original", { create: true });
  for (const name of names) {
    const bytes = await getOriginal(slug, name), file = called.original(name);
    if (bytes) {
      try {
        await writeFile(dir, file, bytes);
        held.add(name);
        continue;
      } catch (e) {
        if (!(bytes instanceof Blob) || await canRead(bytes)) throw e; // the source is good, so the sink failed
      }
    }
    missing.add(name);
    if (await storedSize(dir, file) > 0) held.add(name);
    else await removeIfExists(dir, file); // the write made the file before it failed
  }
  return { held, missing };
}

/** Where a manifest ref should live inside `{slug}/`, or null if it isn't an asset ref this publish owns.
 *  Two accepted shapes, and both must resolve to a real file (Archie-19d7):
 *    `{baseUrl}{slug}/assets-thumb/x.jpg`  a PUBLISHED ref — the normal case
 *    `/assets/x.jpg`                       a WORKING-STORE path that escaped rewriting; it can never
 *                                          resolve, and mapping it into the exhibit dir is what makes
 *                                          the invariant report it rather than shrug.
 *  A remote source, a IIIF service URL, or another origin's `/assets/` is none of our business — null. */
function assetRelPath(ref: string, baseUrl: string, slug: string): { dir: string; name: string } | null {
  const published = `${baseUrl}${slug}/`;
  const tail = ref.startsWith(published) ? ref.slice(published.length)
    : ref.startsWith(ASSET_PREFIX) || ref.startsWith(THUMB_PREFIX) || ref.startsWith("/assets-original/") ? ref.slice(1) // "/assets/x" -> "assets/x"
    : null;
  if (tail === null) return null;
  const m = /^(assets|assets-thumb|assets-original)\/([^/]+)$/.exec(tail);
  return m ? { dir: m[1]!, name: m[2]! } : null;
}

/** Open a child directory, or null if it doesn't exist (create:false throws on the FSA/OPFS backends). */
async function getDirOptional(dir: FsDirectory, name: string): Promise<FsDirectory | null> {
  try { return await dir.getDirectory(name); } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

/** The names of the files in a child directory; none if it doesn't exist. */
async function fileNames(dir: FsDirectory, name: string): Promise<Set<string>> {
  const names = new Set<string>();
  const child = await getDirOptional(dir, name);
  if (child) for await (const entry of child.entries()) if (entry.kind === "file") names.add(entry.name);
  return names;
}

/** A remote image object eligible for publish-time DZI baking: an http(s) source that is NOT a local
 *  `/assets/` import (the asset pass — which runs FIRST and rewrites those to published `…/assets/…` URLs —
 *  owns its own tiling), no existing `tileSource` (a map/xyz/dzi is already structured), and image medium
 *  (AV is never tiled). The `/assets/` guard is load-bearing: without it the asset pass's rewritten https
 *  sources would be re-tiled here as if remote. */
function isRemoteTileable(o: AObject): boolean {
  return o.bakeTiles === true // explicit per-object opt-in (Q-9): remote baking is OFF by default
    && !o.tileSource
    && /^https?:\/\//i.test(o.source)
    && !/\/assets\//.test(o.source)
    && (o.mediaType === undefined || o.mediaType === "image");
}

/** Is this dzi descriptor a pyramid THIS PASS owns — `filesPath` ending in the bare `/{name}_files`
 *  dir publish writes (the loadLibrary `preservePublishFields` shape)? Publish-derived pyramids are
 *  the only ones in that exact shape: an authored dzi (a desktop-tiled store's `assets-tiles/…_files/`,
 *  a remote DZI service) carries a trailing slash or a foreign path, so it is left alone. */
function isOwnPyramid(ts: TileSourceDescriptor, name: string): boolean {
  return ts.kind === "dzi" && ts.filesPath.endsWith(`/${name}_files`);
}

/**
 * Write the full published-site data tree into `fs`. Per-canvas heads pages are written at the
 * exact paths the Manifest's `canvas.annotations[].id` reference (the Phase-2 interop gate);
 * history is exhibit-level (per-logicalId). Pure idempotent projection of the Library + its logs.
 */
export const publishLibrary = (sink: Filesystem, library: Library, getLog: LogLookup, opts: PublishOptions = {}): Promise<PublishResult> =>
  writeTree(sink, library, getLog, opts, FOR_A_FOLDER);

/** The same data in memory, for the reader in this page. It has no pages, no list of own files and no checksums, and a program
 *  that only does this does not carry their code. */
export async function treeInMemory(library: Library, getLog: LogLookup, opts: Pick<PublishOptions, "baseUrl" | "getAsset" | "getThumbnail">): Promise<MemoryFilesystem> {
  const fs = new MemoryFilesystem({ keepBlobs: true });
  await writeTree(fs, library, getLog, opts, null);
  return fs;
}

/** What only a copy in a folder needs. A value, and not a condition in {@link writeTree}: a bundler drops what no caller gives. */
const FOR_A_FOLDER = {
  open: (fs: Filesystem, sink: Filesystem, opts: Parameters<typeof OwnFiles.open>[2]): Promise<OwnTree> => OwnFiles.open(fs, sink, opts),
  hashing: (sink: Filesystem) => new HashingFilesystem(sink),
  readPriorFixity, writeFixity, exhibitPageHtml, writeSavedPages, writeSitePages,
};

/** Which files in the tree are Archie's, as {@link writeTree} asks it. */
type OwnTree = Pick<OwnFiles, "root" | "claim" | "begin" | "doubts" | "willWrite" | "keepsTiles" | "areTilesInTheWay" | "mayPut" | "writtenIn" | "leftFolders" | "removeExhibit" | "removeListed" | "sweep" | "finish" | "done" | "inTheWay" | "changed" | "unproven">;
/** A new tree in memory has no other file, and nothing from an earlier write. */
const ownInMemory = (fs: Filesystem): OwnTree => ({
  root: () => fs.root(), inTheWay: [], changed: new Set(), unproven: new Set(),
  claim: async () => true, mayPut: async (_, to) => to === "write", keepsTiles: async () => false, areTilesInTheWay: async () => false,
  writtenIn: () => [], leftFolders: async () => [],
  doubts() {}, async begin() {}, async willWrite() {}, async removeExhibit() {}, async removeListed() {}, async sweep() {}, async finish() {}, async done() {},
});

async function writeTree(sink: Filesystem, library: Library, getLog: LogLookup, opts: PublishOptions, folder: typeof FOR_A_FOLDER | null): Promise<PublishResult> {
  if (opts.presentOnly) {
    // Before anything is written, so that no writer below can meet a hidden item. And an original is never for visitors,
    // whatever the caller gives: it is larger than what they see, and nothing on a page leads to it.
    ({ library, getLog } = publicLibrary(library, getLog));
    const { getOriginal: _notForVisitors, ...rest } = opts;
    opts = rest;
  }
  const baseUrl = opts.baseUrl ?? "";
  const publishedYear = opts.publishedAt?.slice(0, 4);
  const inc = opts.incremental; // spike-0002: present = incremental (dirty-set) publish; absent = full
  // FIXITY (Archie-039e). The decorator goes on HERE, around the sink, so every write below — every
  // write site in this file, plus writeStructure's in another module — is hashed without knowing it.
  // With `fixity` unset this is `null` and `fs` IS the sink: zero wrapper, zero cost, byte-identical.
  const hashing = folder && opts.fixity === true ? folder.hashing(sink) : null;
  // Every write and every removal below goes through it, so each file that Archie did not make stays (ADR-0029).
  // An autosave leaves each file that the folder has already. Not with checksums: a file that is not written gets no sum.
  const own = folder ? await folder.open(hashing ?? sink, sink, { leavesSame: (opts.leaveSame === true || inc !== undefined) && !hashing, by: opts.savedBy }) : ownInMemory(sink);
  const fs: Filesystem = own;
  const src = fsJsonSource(fs); // for the incremental recover-from-existing-manifest path
  const root = await fs.root();
  // Before the first write or removal: this version would drop what a newer one stored. ONLY a newer marker
  // refuses. A torn one must pass, or one interrupted write would block every later save.
  const existing = await src.getOptional<Partial<ArchieMarker>>("archie.json").catch(() => null);
  if (classifyArchieMarker(existing).kind === "newer") {
    throw new NotAnArchieLibraryError(
      "A newer version of Archie saved the library in this folder, so nothing was written to it. Update Archie, or reload the page, then save again.",
    );
  }
  // Before the first write as well: the tree must never link to a `viewer.html` that it then does not get (Archie-e09d).
  const viewerFiles = await opts.getViewerBundle?.();
  if (viewerFiles) {
    for (const name of viewerFiles.keys()) {
      if (name.includes("/") || name.includes("\\") || name === "" || name === "." || name === "..") {
        throw new Error(`getViewerBundle: "${name}" is not a flat file name — ${TREE_VIEWER_DIR}/ is one directory deep`);
      }
    }
    if (!viewerFiles.has(TREE_VIEWER_ENTRY)) {
      throw new Error(`getViewerBundle: the bundle must include "${TREE_VIEWER_ENTRY}" — ${TREE_VIEWER_PAGE} loads it by that name`);
    }
  }
  // Read the PRIOR manifest before the write pass overwrites it — the carry-forward source for an
  // incremental publish (mergeFixity). Absent (a first publish, a fresh zip sink) reads as no prior
  // entries; a torn/unreadable one degrades to the same, which is safe in the only direction that
  // matters: this pass then lists what it actually wrote and nothing it did not verify.
  const priorFixity: FixityEntry[] = folder && hashing ? await folder.readPriorFixity(root) : [];
  // ADR-0020 marker (archie.json) is written LAST, not here — see the end of this function. Issue 25b: a
  // marker written FIRST validates a tree that a crash mid-publish left torn; writing it last makes it the
  // completion marker. In-place republish retains the prior marker until this pass completes;
  // marker-last alone does not isolate readers from partially replaced existing content.
  //
  // An exhibit whose folder has files of the author's own is left out, and the caller says so: its page would replace
  // theirs. Nothing else has to wait for that.
  const taken: LeftExhibit[] = [];
  for (const { slug, title } of library.exhibits) if (!await own.claim(slug)) taken.push({ slug, title });
  const notWritten = library.exhibits.filter((e) => taken.some((t) => t.slug === e.slug));
  if (taken.length > 0) library = { ...library, exhibits: library.exhibits.filter((e) => !taken.some((t) => t.slug === e.slug)) };
  const known = new Set<string>(); // the exhibits that Archie wrote here before
  for (const { slug } of opts.presentOnly ? library.exhibits : []) if (await getDirOptional(root, slug)) known.add(slug);
  await own.begin();

  // What a link can point at, over EVERY exhibit of this copy: a link in one exhibit may target a note in
  // another, so build it complete before rewriting any.
  const logsBySlug: Record<string, AnnotationLog> = {};
  const citations = new Map<string, ReturnType<typeof citationIdMap>>();
  for (const ex of library.exhibits) {
    const log = getLog(ex.id);
    // From the author's whole log, also for a public copy: the address of a version must not change when an earlier one goes.
    citations.set(ex.slug, { ...citationIdMap(log, `${baseUrl}${ex.slug}/annotations/`), hidesEarlierNames: opts.presentOnly === true });
    if (!opts.presentOnly) { logsBySlug[ex.slug] = log; continue; }
    const items = new Set<string>(ex.objects.map((o) => o.id));
    const canvases = new Set([...items].map((id) => canvasIdFor(baseUrl, ex.slug, id)));
    logsBySlug[ex.slug] = presentLog(log, await opts.getStructure?.(ex.id, ex.slug) ?? null,
      (note) => {
        const on = rebaseCanvasId(targetSource(note), baseUrl, ex.slug, (id) => items.has(id));
        return canvases.has(on) || !/\/canvas\/[^/]+$/.test(on); // a note on the exhibit itself is on its text page
      });
  }
  const slugOf = new Map<string, string>(library.exhibits.map((ex) => [ex.id, ex.slug]));
  // REBASE BEFORE GROUPING. The notes of an item are found by exact canvas-IRI equality against `baseUrl`, so a
  // log authored at another origin (a Studio library on WORKING_IRI_BASE, a loaded tree being
  // re-published elsewhere) would match nothing and drop every note with a healthy-looking publish.
  // `rebaseCanvasId` re-mints only IRIs that provably denote this exhibit's own canvases.
  const livingNotes = (exhibit: Exhibit): AnnotationRecord[] => {
    const items = new Set<string>(exhibit.objects.map((o) => o.id));
    return projectHeads(logsBySlug[exhibit.slug]!).map((h) => inListedReading(rebaseHeadTarget(h, baseUrl, exhibit.slug, (id) => items.has(id)), exhibit.readings ?? []));
  };
  const linkIndex = buildLinkIndex(library.exhibits, (id) => logsBySlug[slugOf.get(id)!]!);
  const rw: LinkRewrite = {
    // One text is read from many places: the tree's viewer, a viewer elsewhere, an embed, a zip, a IIIF viewer. So the
    // data holds the address of the place in THIS copy, absolute when the copy has an address of its own, as its other
    // identifiers are. Every reader of Archie finds the place in it and stays where it is (`placeInLibrary`), also when
    // the copy has moved. A copy without a viewer has text pages, and the link names one of those.
    resolve: (t) => resolveViewerLink(t, { ...(viewerFiles ? { viewerBase: `${baseUrl}${TREE_VIEWER_PAGE}` } : opts.viewerBase !== undefined ? { viewerBase: opts.viewerBase } : {}), dataBase: baseUrl }),
    validate: (t) => validateLink(t, linkIndex),
  };
  /** On a text page a link leads to a text page: that opens from a disk, without a script, and wherever the copy is. */
  const forTextPage: LinkRewrite = { resolve: (t) => resolveViewerLink(t, { dataBase: "../" }), validate: rw.validate };
  /** The text that the author gets back when the copy is opened: its links as written. In a public copy, a link to
   *  something that is not there is plain text here too, because its address can name what was deleted. */
  const forAuthor: LinkRewrite = { resolve: encodeLinkRef, validate: rw.validate };
  const brokenLinks: BrokenLink[] = [];
  const incompleteCanvases: IncompleteCanvas[] = [];
  const missingAssets: MissingAsset[] = [];
  const missingOriginals: MissingAsset[] = [];
  const unscaledSelectors: UnscaledSelector[] = [];
  const danglingRefs: DanglingRef[] = [];
  const namesOf = ({ objects }: Exhibit): PublicNames => (opts.presentOnly || opts.neutralNames ? publicNames(objects) : STORED_NAMES);
  const instead = new Map<AObject, AObject>(); // the objects that `getAsset` gave in place of the library's

  /** The viewer a page at `depth` links to: the tree's own when it carries one, else the hosted
   *  canonical instance (or nothing, which degrades every link to the static-archival anchor). */
  const viewerAt = (depth: number): Pick<StaticPageOptions, "viewerBase" | "ownReader"> => (viewerFiles ? { viewerBase: treeViewerBase(depth), ownReader: true }
    : opts.viewerBase !== undefined ? { viewerBase: opts.viewerBase } : {});

  // PERF (SCALE-GALLERY): exhibits are independent — each writes only its own {slug}/ subtree, reads the
  // shared read-only linkIndex/rw, and pushes to brokenLinks/incompleteCanvases (synchronous array pushes,
  // atomic on the single JS thread; cross-exhibit push order is advisory and untested). Fan them out under
  // a bounded pool instead of a serial waterfall (the 100-exhibit wall). The `await` on mapLimit is a hard
  // barrier: EVERY exhibit's writes complete before the library-level projections (index.html / sitemaps /
  // images.json) and the archie.json COMMIT MARKER below — the marker-LAST ordering contract (Issue 25b) is
  // preserved exactly, now "strictly after ALL exhibits" rather than "after the last serial exhibit".
  const writtenAgain: Library["exhibits"] = []; // as the site has them now
  // Over all exhibits together. A picture that waits for its cut keeps its place among the files, so files do not run ahead.
  const fileInLine = inLine(FILES_AT_ONCE), cutInLine = inLine(CUTS_AT_ONCE);
  await mapLimit(library.exhibits, PUBLISH_CONCURRENCY, async (exhibit) => {
    if (inc && !inc.exhibits.has(exhibit.slug)) return; // incremental: only dirty exhibits are (re)written
    const exDir = await root.getDirectory(exhibit.slug, { create: true });
    const again = known.has(exhibit.slug);
    const names = namesOf(exhibit);
    let runAssets = !inc || inc.reassets.has(exhibit.slug); // rerun the expensive asset-copy + tiling passes?

    let manifestExhibit = exhibit;
    let originals: ReadonlySet<string> = new Set(); // the originals that the tree holds after this write
    // JSON-only rewrite (byte passes skipped): recover the already-published object projection (rewritten
    // source, tileSource, baked thumbnail) from the existing manifest and reuse it — rebuilding from the
    // working model would re-emit raw /assets/ sources and DROP tileSource/thumbnail, since those publish
    // decisions aren't persisted in the model (spike-0002 §manifest-recovery trap). Model order + authored
    // fields win; only the asset triple comes from disk. objectsFromManifest is the round-trip loadLibrary relies on.
    if (!runAssets) {
      const existing = await src.getOptional<IIIFManifest>(`${exhibit.slug}/manifest.json`);
      const publishedNow = existing ? new Map(objectsFromManifest(existing).map((o) => [o.id, o])) : null;
      // A just-added ASSET object has no published projection, so this pass cannot recover its asset
      // triple — and the `!p` branch below would then emit the MODEL's refs, i.e. a raw `/assets/{name}`
      // source and a working `/assets-thumb/{name}` thumbnail, both pointing at files a JSON-only pass
      // never writes. That shipped a manifest referencing a thumbnail that does not exist (Archie-19d7:
      // a repeating 404 on {slug}/assets-thumb/{name}). Force the byte passes for this exhibit, exactly
      // as the missing-manifest self-heal below does, and for the same reason.
      if (publishedNow && exhibit.objects.some((o) => o.source.startsWith(ASSET_PREFIX) && !publishedNow.has(o.id))) {
        runAssets = true;
      } else if (publishedNow) {
        originals = new Set([...publishedNow.values()].flatMap((o) => o.originalName ?? []));
        manifestExhibit = {
          ...exhibit,
          objects: exhibit.objects.map((o) => {
            const p = publishedNow.get(o.id);
            if (!p) return o; // no prior published projection (e.g. a just-added object) — keep the model
            // The published projection is authoritative for the asset triple — MIRROR it exactly, including
            // its ABSENCES: a working /assets-thumb/ ref or a stale tileSource in the model must be dropped
            // when the published manifest carries none, matching the full pass's `delete next.thumbnail`.
            const next: AObject = { ...o, source: p.source };
            if (p.tileSource) next.tileSource = p.tileSource; else delete next.tileSource;
            if (p.thumbnail !== undefined) next.thumbnail = p.thumbnail; else delete next.thumbnail;
            return next;
          }),
        };
      } else {
        // Self-heal (spike-0002 §API footgun): a scoped exhibit whose published manifest is missing/unreadable
        // can't recover its asset projection — falling back to the raw model would publish raw /assets/ sources
        // and drop tiles. Force the byte passes for this exhibit instead (treat it as `reassets`).
        runAssets = true;
      }
    }

    // The items as the folder has them. One that cannot be read says nothing.
    let read: Promise<Map<string, AObject>> | undefined;
    const itemsBefore = () => read ??= src.getOptional<IIIFManifest>(`${exhibit.slug}/manifest.json`)
      .then((m) => new Map((m ? objectsFromManifest(m) : []).map((o) => [o.id as string, o]))).catch(() => new Map());
    const looks = opts.leaveSame === true || inc !== undefined;
    // Imported-asset objects (source "/assets/{name}"): write the bytes into the published tree at
    // {slug}/assets/{name} and rewrite the canvas image URL to that published path. The annotation
    // log targets canvas IRIs (by obj.id), NOT the image source, so heads grouping is unaffected.
    if (runAssets && opts.getAsset && exhibit.objects.some((o) => o.source.startsWith(ASSET_PREFIX))) {
      const assetsDir = await exDir.getDirectory("assets", { create: true });
      // The baked-thumbnail sibling dir, created only when an object actually carries one + the
      // callback is wired (keeps a thumbnail-less publish byte-identical to before).
      const nameless = !!opts.getThumbnail && exhibit.objects.some((o) => o.thumbnail === undefined && o.source.startsWith(ASSET_PREFIX));
      const stored = nameless ? await opts.thumbnailNames?.(exhibit.slug) : undefined;
      const hasThumb = (o: AObject) => o.thumbnail !== undefined || !!stored?.has(o.source.slice(ASSET_PREFIX.length));
      const wantThumbs = !!opts.getThumbnail && exhibit.objects.some(hasThumb);
      const thumbDir = wantThumbs ? await exDir.getDirectory("assets-thumb", { create: true }) : null;
      const objects = await Promise.all(
        exhibit.objects.map((o) => (!o.source.startsWith(ASSET_PREFIX) ? o : fileInLine(async () => {
          const wanted = o.source.slice(ASSET_PREFIX.length);
          const got = await opts.getAsset!(exhibit.slug, wanted, o);
          if (!got) {
            // Bytes unavailable — the manifest keeps the raw /assets/ source (nothing better to
            // write), which IS dangling in the published tree. Report it so the publisher can say
            // so instead of shipping the loss silently.
            missingAssets.push({ exhibitSlug: exhibit.slug, objectId: o.id, name: wanted });
            return o;
          }
          const { bytes, object } = "object" in got ? got : { bytes: got, object: o };
          if (object !== o) instead.set(o, object);
          const name = object.source.slice(ASSET_PREFIX.length);
          const shown = names.asset(o, object);
          const before = looks ? (await itemsBefore()).get(o.id) : undefined, isOther = looks && !before?.source.endsWith(`${exhibit.slug}/assets/${shown}`);
          if (isOther) own.doubts(`${exhibit.slug}/assets/${shown}`);
          await writeFile(assetsDir, shown, bytes);
          const next: AObject = { ...object, source: `${baseUrl}${exhibit.slug}/assets/${shown}` };
          // DZI tiling (Q-9): if the app supplies a slicer and it returns a pyramid for this asset, write
          // the tiles to {slug}/{name}_files/… and stamp tileSource (filesPath → the published pyramid) so
          // the viewer deep-zooms from fast local tiles. `source` stays a fallback (mount prefers tileSource).
          // The branch ALSO fires for a PRESERVED pyramid — a dzi whose filesPath is the `{name}_files`
          // dir this pass writes (loadLibrary's `preservePublishFields` shape, Archie-8d3d): the caller's
          // tileObject re-uses the tree's own tiles (the 4th arg carries the object's preserved descriptor;
          // its pixels are origin-independent) and filesPath is re-stamped at the NEW base. Authored dzi
          // descriptors (a desktop-tiled store's `assets-tiles/…_files/`, a remote DZI service) do not
          // match the bare `/{name}_files` suffix (isOwnPyramid) and are left untouched.
          if (opts.tileObject && (!object.tileSource || isOwnPyramid(object.tileSource, name))) {
            const filesDirName = `${shown}_files`, at = `${exhibit.slug}/${filesDirName}`;
            // By item and by path: another item can have had this path, and this item another picture.
            const had = before?.tileSource;
            const stays = had?.kind === "dzi" && had.filesPath.endsWith(at) && await own.keepsTiles(`${exhibit.slug}/assets/${shown}`, at, had, object);
            const cut = stays ? null : await cutInLine(async () => {
              const sliced = await opts.tileObject!(exhibit.slug, name, bytes, object);
              return sliced && sliced.tiles.size > 0 && await writeTilePyramid(own, exDir, exhibit.slug, filesDirName, sliced.tiles) ? sliced.descriptor : null;
            });
            if (stays) next.tileSource = { ...had, filesPath: `${baseUrl}${at}` };
            else if (cut) next.tileSource = { ...cut, filesPath: `${baseUrl}${at}` };
            else {
              // A preserved pyramid that cannot be carried would name the OLD origin in the new tree —
              // drop it rather than ship the dead ref (the same no-pyramid degraded path as a fresh
              // slice that returned nothing). Also when the tiles could not be written.
              delete next.tileSource;
            }
          }
          // Publish a baked thumbnail iff its bytes exist — else strip the working `/assets-thumb/` ref so
          // the manifest can't point at an unpublished file (gen-published has no thumbnails → all dropped).
          delete next.thumbnail;
          if (thumbDir && hasThumb(o)) {
            const tb = await opts.getThumbnail!(exhibit.slug, name);
            if (tb) {
              const file = thumbFileName(shown);
              if (isOther) own.doubts(`${exhibit.slug}/assets-thumb/${file}`);
              await writeFile(thumbDir, file, tb);
              next.thumbnail = `${baseUrl}${exhibit.slug}/assets-thumb/${file}`;
            }
          }
          return next;
        }))),
      );
      manifestExhibit = { ...exhibit, objects };
    }

    // Remote-IIIF tiling (Q-9): bake a remote IIIF/image source into a LOCAL pyramid so the published
    // viewer deep-zooms from local tiles instead of depending on a slow / cross-origin IIIF service.
    // App-supplied tileRemote fetches the full-res image + slices (browser); writes {slug}/{objId}_files/
    // and stamps tileSource. The remote `source` stays as a fallback if the local tiles ever 404.
    if (runAssets && opts.tileRemote && manifestExhibit.objects.some(isRemoteTileable)) {
      const objects = await Promise.all(
        manifestExhibit.objects.map((o) => (!isRemoteTileable(o) ? o : cutInLine(async () => {
          const sliced = await opts.tileRemote!(exhibit.slug, o);
          if (!sliced || sliced.tiles.size === 0) return o;
          const filesDirName = `${o.id}_files`;
          if (!await writeTilePyramid(own, exDir, exhibit.slug, filesDirName, sliced.tiles)) return o;
          return { ...o, tileSource: { ...sliced.descriptor, filesPath: `${baseUrl}${exhibit.slug}/${filesDirName}` } };
        }))),
      );
      manifestExhibit = { ...manifestExhibit, objects };
    }
    // The untouched files the author imported, for citation and for the author's own copy. The canvas shows the
    // display master, and only names this one.
    if (runAssets && opts.getOriginal) {
      if (looks) for (const o of exhibit.objects) {
        const name = o.originalName && names.original(o.originalName);
        if (name && (await itemsBefore()).get(o.id)?.originalName !== name) own.doubts(`${exhibit.slug}/assets-original/${name}`);
      }
      const { held, missing } = await writeOriginals(exDir, exhibit, opts.getOriginal, names);
      originals = held;
      for (const o of exhibit.objects) if (o.originalName && missing.has(o.originalName)) missingOriginals.push({ exhibitSlug: exhibit.slug, objectId: o.id, name: o.originalName });
    }
    if (opts.presentOnly) manifestExhibit = { ...manifestExhibit, objects: manifestExhibit.objects.map(({ turned: _forAJoin, replaced: _too, asAdded: _also, ...o }) => o) };
    manifestExhibit = { ...manifestExhibit, objects: manifestExhibit.objects.map((o) => {
      const item = names.working(o), { originalName } = item; // one whose file is not in this copy still has a working address
      return originalName !== undefined && originals.has(originalName) ? { ...item, originalName: names.original(originalName) } : withoutOriginal(item);
    }) };
    // Resolve in-body `archie:` cites in SECTION prose, on a COPY for the manifest: the in-memory working
    // model keeps its raw refs. The Range summary carries the REWRITTEN prose, so the authored text goes
    // beside it as `archie:prose`, which loadLibrary reads back; notes get the same from their history pages.
    // Broken refs degrade to plain text and report under the section id (no logicalId).
    const authoredProse = new Map<string, string>();
    if (manifestExhibit.sections?.some((s) => s.prose?.includes("archie:"))) {
      manifestExhibit = {
        ...manifestExhibit,
        sections: manifestExhibit.sections.map((s) => {
          if (s.prose === undefined || !s.prose.includes("archie:")) return s;
          const { md, broken } = rewriteArchieLinks(s.prose, rw);
          for (const t of broken) brokenLinks.push({ exhibitSlug: exhibit.slug, logicalId: s.id, target: t });
          if (md === s.prose) return s;
          authoredProse.set(s.id, opts.presentOnly ? rewriteArchieLinks(s.prose, forAuthor).md : s.prose);
          return { ...s, prose: md };
        }),
      };
    }
    if (manifestExhibit.sections) manifestExhibit = { ...manifestExhibit, sections: await withParts(manifestExhibit.sections) };
    // SELECTOR RESCALE, half 1 of 2 (Archie-4b0a): a Section's `start` is a media fragment in the SAME
    // image-pixel space as a note selector (`model.ts:245` — `xywh=…` for an image object, `t=…` for
    // AV), and it becomes the Range's `start` id + FragmentSelector in the manifest
    // (`iiif/manifest.ts:282`,`:316`) and the narrative AnnotationCollection. A web-tier publish that
    // moved only the notes would leave every narrative beat's camera 2.5x out of place, which is the
    // same defect wearing different clothes. Projected on the manifest COPY, like the prose rewrite
    // above; the working model's authored fragment stays canonical.
    if (opts.scaleSelectors && manifestExhibit.sections?.some((s) => s.start !== undefined)) {
      manifestExhibit = {
        ...manifestExhibit,
        sections: manifestExhibit.sections.map((s) => {
          if (s.start === undefined) return s;
          const scale = opts.scaleSelectors!(exhibit.slug, s.objectId);
          if (scale === null || isIdentityScale(scale)) return s;
          const r = scaleMediaFragmentValue(s.start, scale);
          if (r.unscalable !== undefined) {
            unscaledSelectors.push({ exhibitSlug: exhibit.slug, objectId: s.objectId, logicalId: s.id, reason: r.unscalable });
            return s;
          }
          return r.value === s.start ? s : { ...s, start: r.value };
        }),
      };
    }
    // Build the bare manifest, then EMBED each canvas's heads items inline into its annotations entries
    // (below) before writing it — a pure IIIF viewer / portable zip can't dereference a bare reference
    // off a placeholder or blob: origin. The per-canvas loop COLLECTS the inline content keyed by page id
    // into `embeds`; `embedHeadsIntoManifest` folds them in afterward as a pure transform (no in-place
    // mutation of the manifest — the byte contract is pinned by publish/voynich-readings.test.ts).
    const bareManifest = toManifest(manifestExhibit, { baseUrl, authoredProse });
    for (const ic of findCanvasesMissingDimensions(bareManifest)) {
      incompleteCanvases.push({ exhibitSlug: exhibit.slug, canvasId: ic.canvasId, label: ic.label });
    }
    const embeds = new Map<string, HeadsEmbed>();

    const log = logsBySlug[exhibit.slug]!;
    if (opts.scaleSelectors) await readyForShapes(log as readonly AnnotationLike[]);
    const citeBase = `${baseUrl}${exhibit.slug}/annotations/`;
    const historyBaseAbs = `${baseUrl}${exhibit.slug}/annotations/history/`;
    const objectIds = new Set<string>(exhibit.objects.map((o) => o.id));
    const isObjectId = (id: string) => objectIds.has(id);
    const readings = exhibit.readings ?? [];
    const ids = citations.get(exhibit.slug)!;

    // History sidecar (exhibit-level, per logicalId) — the reload/merge + citation target.
    const itemOf = new Map(exhibit.objects.map((o) => [canvasIdFor(baseUrl, exhibit.slug, o.id), o.id as string]));
    /** A version as a public copy holds it, on the images of that copy. What cannot be scaled is reported below, with the pages. */
    const asPublished = (note: AnnotationRecord): AnnotationRecord => {
      note = { ...note, target: withoutPixelUnit(note.target) };
      const item = itemOf.get(rebaseCanvasId(targetSource(note), baseUrl, exhibit.slug, isObjectId));
      const words = rewriteHeadBodies(inListedReading(note, readings), exhibit.slug, forAuthor, []);
      return item === undefined ? words : scaleHeadTarget(words, opts.scaleSelectors?.(exhibit.slug, item) ?? null, exhibit.slug, item, []);
    };
    const { index, pages } = toHistory(opts.presentOnly ? log.map(asPublished) : log, { baseUrl: citeBase, historyBase: historyBaseAbs }, ids.ids);
    const annotationsDir = await exDir.getDirectory("annotations", { create: true });
    const histDir = await annotationsDir.getDirectory("history", { create: true });
    // The discovery index must not reference a page until that page has landed.
    const texts = Object.entries(pages).map(([logicalId, page]): [string, string] => [`${logicalId}.json`, JSON.stringify(page, null, 2)]);
    await own.willWrite(`${exhibit.slug}/annotations/history`, texts);
    await mapLimit(texts, PUBLISH_CONCURRENCY, ([name, text]) => writeFile(histDir, name, text));
    await writeJson(histDir, "index.json", index);

    // Structure rev-log sidecar (Archie-aef4): {slug}/structure/history/ beside the annotation
    // history — so that opening an Archie-produced zip/folder
    // brings the section history back. Same writer the studio store uses (writeStructure:
    // pages first, index LAST — rule #1), and the whole emission sits inside the exhibit loop,
    // well before the archie.json commit point at the end of this function (the global
    // marker-LAST ordering contract is untouched). Emitted ONLY when the exhibit HAS a log —
    // see PublishOptions.getStructure for the existence-not-flag posture and the no-log
    // byte-identical pin.
    if (opts.getStructure && !opts.presentOnly) { // a public copy has its sections in the manifest
      const structLog = await opts.getStructure(exhibit.id, exhibit.slug);
      if (structLog === null) {
        await removeStaleStructure(src, exDir, exhibit.id, exhibit.slug);
      } else if (structLog.length > 0) {
        await writeStructure(await exDir.getDirectory("structure", { create: true }), "published", structLog);
      }
    }

    // Per-canvas heads pages — grouped by the canvas (target.source) they annotate, at the path
    // the manifest references: {slug}/canvas/{objId}/annotations.json.
    const heads = livingNotes(exhibit);
    const canvasDir = await exDir.getDirectory("canvas", { create: true });
    const collId = (rid: string) => `${baseUrl}${exhibit.slug}/annotations/readings/${rid}.json`;
    if (!opts.presentOnly) await removeStaleReadings(own, exDir, exhibit);
    // ADR-0007: one IIIF AnnotationCollection per Reading (the partOf target the reading-pages cite).
    if (readings.length > 0) {
      // Archie-viewer convenience index (the legend reads this); pure IIIF consumers use the
      // AnnotationCollections below instead. Three-tier, like exhibits.json for the Gallery.
      // A link in the text of one leads to its place, as in a section's, with the authored text beside it.
      const published = readings.map((r): StoredReading => {
        if (!r.prose?.includes("archie:")) return r;
        const { md, broken } = rewriteArchieLinks(r.prose, rw);
        for (const target of broken) brokenLinks.push({ exhibitSlug: exhibit.slug, logicalId: r.id, target });
        return { ...r, prose: md, "archie:prose": opts.presentOnly ? rewriteArchieLinks(r.prose, forAuthor).md : r.prose };
      });
      await writeJson(exDir, "readings.json", published);
      const rdDir = await annotationsDir.getDirectory("readings", { create: true });
      // One AnnotationCollection per Reading — independent {rid}.json files (readings.json written above); fan out.
      await mapLimit(published, PUBLISH_CONCURRENCY, async (r) => {
        await writeJson(rdDir, `${r.id}.json`, toReadingCollection(r, collId(r.id)));
      });
    } else if (!again) { // else at the end, with the other leftovers
      // A full or incremental rewrite of a surviving exhibit must also remove optional
      // reading projections that the authored model no longer carries. Leaving the old
      // registry behind makes readExhibitTree treat deleted readings as current.
      await removeOrReport(own, exDir, exhibit.slug, "readings.json");
    }
    // Narrative spine as a WADM AnnotationCollection (ADR-0017): each Section ALSO serialized as a
    // `supplementing` annotation, so pure-WADM/IIIF annotation tools (which read AnnotationPages, NOT IIIF
    // Ranges) can consume the narrative. The Range in structures[] stays canonical — Archie reads that — and
    // each Range links here via `supplementary`. The section-annotations omit the archie DAG fields, so
    // loadLibrary's importer ignores them (no double-count with the Range round-trip). Uses manifestExhibit
    // so the prose body gets the same archie:-link rewrite the Range summaries do (above).
    const narrativeColl = sectionsToAnnotationCollection(manifestExhibit, { baseUrl });
    if (narrativeColl) {
      await writeJson(annotationsDir, "narrative.json", narrativeColl);
    } else if (!again) {
      await removeIfExists(annotationsDir, "narrative.json");
    }
    // PERF: per-object pages are independent — each writes its OWN {slug}/canvas/{objId}/ dir and
    // records its OWN `embeds` entries (distinct page ids), so fan them out instead of a per-object
    // waterfall (the multi-object projection cost the live viewer pays at boot). Not bounded per exhibit:
    // up to PUBLISH_CONCURRENCY exhibits run at once, each fanning out all its objects.
    // Safe on every backend: every write targets a DISTINCT path, Memory/Zip mutate
    // their shared Map only on distinct keys with no await between check and set, and `brokenLinks.push`
    // / distinct-key `embeds.set` are atomic on the single JS thread.
    await Promise.all(exhibit.objects.map(async (obj) => {
      const canvasId = canvasIdFor(baseUrl, exhibit.slug, obj.id);
      const objDir = await canvasDir.getDirectory(obj.id, { create: true });
      // SELECTOR RESCALE, half 2 of 2 (Archie-4b0a). Applied HERE rather than beside the rebase at
      // `heads` because the factor is per OBJECT and this is the one place the object is known — the
      // grouping filter below is what turns a canvas IRI back into `obj`.
      const scale = opts.scaleSelectors?.(exhibit.slug, obj.id) ?? null;
      const projected = heads
        .filter((h) => targetSource(h) === canvasId)
        // Resolve in-body `archie:` links on the consumer projection only (history stays canonical).
        .map((h) => rewriteHeadBodies(h, exhibit.slug, rw, brokenLinks))
        .map((h) => scaleHeadTarget(h, scale, exhibit.slug, obj.id, unscaledSelectors))
        .map((h) => (opts.presentOnly ? { ...h, target: withoutPixelUnit(h.target) } : h));
      const fileFor = (r: string | undefined) => (r === undefined ? "annotations.json" : `annotations-${r}.json`);
      const pageId = (r: string | undefined) => `${canvasId}/${fileFor(r)}`;
      // NB: `pageOpts`, not `opts` — this block reads the OUTER `opts` (PublishOptions.scaleSelectors
      // above), and a local named `opts` shadowed it into a TDZ error.
      const pageOpts = { historyBase: historyBaseAbs };
      const partition = new Map(headsPagesByReading(projected, ids, pageId, collId, pageOpts).map((p) => [p.reading, p.page]));
      // Record the page's items as the manifest's matching annotations-entry embed (so a pure IIIF
      // viewer renders inline, no fetch/CORS) AND write the standalone sidecar file (citation target).
      const record = (page: W3CAnnotationPage, extra: Pick<HeadsEmbed, "label" | "summary"> = {}) => {
        embeds.set(page.id, {
          items: page.items,
          ...(Array.isArray(page.partOf) ? { partOf: page.partOf as Array<{ id: string; type: "AnnotationCollection" }> } : {}),
          ...extra,
        });
      };
      // Base page — always written (the manifest lists it unconditionally). A "Base" label only when the
      // exhibit has Readings (so the viewer can name the always-on toggle alongside the reading toggles).
      const basePage = partition.get(undefined) ?? headsPageFromRecords([], pageId(undefined), ids, pageOpts);
      record(basePage, readings.length > 0 ? { label: langMap("Base") } : {});
      await writeJson(objDir, "annotations.json", basePage);
      // One page per REGISTRY reading — empty (with partOf) if this canvas has no notes for it,
      // so every `Canvas.annotations` entry the manifest lists has real (possibly empty) inline items.
      // Name the page inline (label/summary from the Reading) so a viewer can label the toggle and
      // group by `partOf` WITHOUT dereferencing the AnnotationCollection at a placeholder/host origin.
      for (const r of readings) {
        const page = partition.get(r.id) ?? Object.assign(headsPageFromRecords([], pageId(r.id), ids, pageOpts), { partOf: [{ id: collId(r.id), type: "AnnotationCollection" }] });
        record(page, { label: langMap(r.name), ...(r.description ? { summary: langMap(r.description) } : {}) });
        await writeJson(objDir, fileFor(r.id), page);
      }
    }));
    // Fold the collected inline content into the manifest (pure transform), then write it.
    const manifest = embedHeadsIntoManifest(bareManifest, embeds);
    await writeJson(exDir, "manifest.json", manifest);
    // After the manifest: until that has landed, this file may be the only copy of the authored text.
    await removeOrReport(own, exDir, exhibit.slug, OLD_SECTION_PROSE_FILE);

    // CLOSING INVARIANT (Archie-19d7): no asset ref in the manifest we just wrote may point at a file
    // that is not in the tree. Runs at the END of the exhibit write, over the finished projection, which
    // is what makes it catch causes no write-time check can — see DanglingRef. Two shapes are dangling:
    // a working-store path that never got rewritten (`/assets/{name}`, i.e. published as-is), and a
    // published-looking `{slug}/assets…` URL whose bytes this pass didn't write (a stale ref inherited
    // through the JSON-only recovery path). Cost is bounded: at most two existence probes per
    // asset-bearing object, and none at all for a library of remote sources.
    await Promise.all(manifestExhibit.objects.flatMap((o) =>
      ([["source", o.source], ["thumbnail", o.thumbnail]] as const)
        .filter((e): e is readonly ["source" | "thumbnail", string] => typeof e[1] === "string")
        .map(async ([field, ref]) => {
          const rel = assetRelPath(ref, baseUrl, exhibit.slug);
          if (rel === null) return; // not an asset ref (remote source, IIIF service, data URL, …)
          const dir = await getDirOptional(exDir, rel.dir);
          const present = dir !== null && await dir.getFile(rel.name).then(() => true, () => false);
          if (!present) danglingRefs.push({ exhibitSlug: exhibit.slug, objectId: o.id, field, ref });
        })));

    if (again) writtenAgain.push(manifestExhibit);
    if (opts.saved || !folder) return;
    // Static archival page (ADR-0014): the FULL heads projection's note texts with per-note
    // anchors — the durable ref `{slug}/index.html#note-<logicalId>`. Bodies get the same
    // archie:-link rewrite the JSON heads pages get; the throwaway sink keeps the brokenLinks
    // advisory counts identical to the JSON path (canvas-matched refs already reported above).
    const htmlRecords = heads.map((h) => rewriteHeadBodies(h, exhibit.slug, forTextPage, []));
    const proseOf = new Map((exhibit.sections ?? []).map((s) => [s.id, s.prose]));
    const htmlReadings = manifestExhibit.readings?.map((r) => (r.prose === undefined ? r : { ...r, prose: rewriteArchieLinks(r.prose, forTextPage).md }));
    const htmlSections = manifestExhibit.sections?.map((s) => (s.prose === undefined ? s : { ...s, prose: rewriteArchieLinks(proseOf.get(s.id) ?? s.prose, forTextPage).md }));
    // `manifestExhibit`, NOT `exhibit` (Archie-5a15). The static page emits schema.org ImageObject
    // `contentUrl` and resolves its og:image from `objects[].source`; the working model still holds
    // the pre-publish path, so the shipped page advertised `/assets/01KX….JPG` — a URL that exists
    // only in the author's OPFS. `manifestExhibit` is the same exhibit with the published asset
    // triple (source / tileSource / thumbnail) already substituted, which is exactly what the
    // manifest one line above is built from; the page and the manifest now agree by construction.
    // Everything else the page reads (title, summary, rights,
    // requiredStatement, readings, object labels and ids) is copied through untouched.
    // The note biography (Archie-a1d4): the SAME grouping the history sidecar above was built from,
    // so a rendered "v2" and the citation id minted for v2 cannot disagree.
    const historyByLogical = recordsByLogicalId(log);
    // An exhibit page sits ONE directory below the root, so its link to the tree's own viewer is
    // `../viewer.html` (Archie-e09d). Without a tree viewer this is `opts.viewerBase`, unchanged.
    await writeFile(exDir, "index.html", folder.exhibitPageHtml({ ...manifestExhibit, ...(htmlSections ? { sections: htmlSections } : {}), ...(htmlReadings ? { readings: htmlReadings } : {}) }, htmlRecords, { baseUrl, library, history: historyByLogical, ...viewerAt(1), ...(opts.renderBody !== undefined ? { renderBody: opts.renderBody } : {}), ...(publishedYear !== undefined ? { publishedYear } : {}) }));
  });
  const served: Library = { ...library, exhibits: library.exhibits.map((e) => { const names = namesOf(e); return { ...e, objects: e.objects.map((o) => names.working(o, instead.get(o))) }; }) };
  const generation = await writeAboutLibrary(served, { fs, own, root, opts, baseUrl, publishedYear, viewerFiles, viewerAt, livingNotes, logsBySlug, folder });
  if (!hashing) await putOrRemove(own, root, FIXITY_MANIFEST_NAME, undefined); // its sums are of the last tree
  // What went from the library, or to another place in it. Only now, when all that has a new place is there and nothing in
  // the tree names the old one: a write that stopped before this point took nothing away, and one that stops in the middle
  // of a deletion leaves an index that opens. A list of removals can be older than the library, and the write may be
  // unable to read a file again: so what the library has at that place stays.
  const waiting: Waiting[] = [];
  const homeless = library.exhibits.filter((e) => own.inTheWay.some((path) => path.startsWith(`${e.slug}/`)));
  /** Does another exhibit have the item, but not all of its files? */
  const isUnwritten = (slug: string, id: string): boolean =>
    [...notWritten, ...homeless].some((e) => e.slug !== slug && e.objects.some((o) => o.id === id)) || [...missingAssets, ...missingOriginals].some((m) => m.exhibitSlug !== slug && m.objectId === id);
  for (const slug of opts.removedExhibits ?? []) {
    if (library.exhibits.some((e) => asDiskCompares(e.slug) === asDiskCompares(slug))) continue; // on some disks one folder
    if (await isWaitedFor(src, slug, (id) => isUnwritten(slug, id), notWritten)) waiting.push({ slug }); else await own.removeExhibit(slug);
  }
  for (const r of opts.removedObjects ?? []) {
    if (isUnwritten(r.slug, r.objId)) { waiting.push({ slug: r.slug, objId: r.objId }); continue; }
    const exDir = await getDirOptional(root, r.slug);
    if (!exDir) continue;
    const now = library.exhibits.find((e) => e.slug === r.slug), kept = now?.objects ?? [];
    const [, layer, id] = /^(annotations|structure)\/history\/([^/]+)\.json$/.exec(r.history ?? "") ?? [];
    if (now && id !== undefined) {
      const has = layer === "annotations" ? logsBySlug[r.slug]!.some((v) => v.logicalId === id) : (await opts.getStructure?.(now.id, r.slug) ?? []).some((v) => localSectionId(v.logicalId) === id);
      if (!has) await own.removeListed(r.slug, (path) => path === r.history);
    }
    if (!kept.some((o) => o.id === r.objId)) {
      const canvasDir = await getDirOptional(exDir, "canvas");
      if (canvasDir) await removeIfExists(canvasDir, r.objId);
      await removeIfExists(exDir, `${r.objId}_files`); // remote-baked DZI pyramid (tileRemote keys by objId)
    }
    if (r.assetName && !kept.some((o) => o.source === `${ASSET_PREFIX}${r.assetName}`)) {
      const assetsDir = await getDirOptional(exDir, "assets");
      if (assetsDir) await removeIfExists(assetsDir, r.assetName);
      const thumbDir = await getDirOptional(exDir, "assets-thumb");
      // Both names of a poster: the tree can be from before posters had one of their own.
      if (thumbDir) for (const name of new Set([r.assetName, thumbFileName(r.assetName)])) await removeIfExists(thumbDir, name);
      await removeIfExists(exDir, `${r.assetName}_files`); // publish-time-tiled imported asset (keys by name)
    }
    const { originalName } = r;
    if (originalName && !kept.some((o) => (o.id === r.objId && !r.replaced) || o.originalName === originalName)) {
      const originals = await getDirOptional(exDir, "assets-original");
      if (originals) await removeIfExists(originals, originalName);
    }
  }
  if (!opts.presentOnly) for (const { slug } of library.exhibits) if (!inc || inc.exhibits.has(slug)) await removeMovedHistory(own, src, slug, logsBySlug);
  // The folder of a website is online, so what the last publish left and this one does not have must go (ADR-0028):
  // pictures of another quality, files of removed items, histories. Only now, when the whole new site is there: a write
  // that stopped before this point took nothing away.
  let leftExhibits: LeftExhibit[] = [];
  if (opts.presentOnly) {
    leftExhibits = await leftExhibitsIn(own, src, [...library.exhibits, ...notWritten], library, (slug) => known.has(slug));
    // One that has another address now is all there, so its old folder can go. A page that a person changed stays there, and
    // still shows the exhibit; any other file that stays has its name in `unproven`.
    const isLeft = await Promise.all(leftExhibits.map(async ({ slug, now }) => {
      if (!now || await isWaitedFor(src, slug, (id) => isUnwritten(slug, id), notWritten)) return true;
      await own.removeExhibit(slug);
      const old = await getDirOptional(root, slug);
      return old !== null && await old.getFile("index.html").then(() => true, () => false);
    }));
    leftExhibits = leftExhibits.filter((_, i) => isLeft[i]);
    await removeHistories(own, leftExhibits);
    await mapLimit(writtenAgain, PUBLISH_CONCURRENCY, async (exhibit) => {
      const { objects } = library.exhibits.find((e) => e.slug === exhibit.slug)!, names = publicNames(objects);
      // Under both names: a site from before ADR-0034 has the picture under the stored one, and this can be the only copy.
      const unread = missingAssets.flatMap((m) => (m.exhibitSlug === exhibit.slug ? [m.name, names.asset(objects.find((o) => o.id === m.objectId)!)] : []));
      await own.sweep(exhibit.slug, partOfSite(own.writtenIn(exhibit.slug), exhibit, baseUrl, unread));
    });
  }
  await own.finish(generation, opts.presentOnly === true);
  // FIXITY MANIFEST — SECOND-TO-LAST (Archie-039e). Every payload byte is on disk by this point; the
  // marker below is still the commit point. The two orderings this sits between are both load-bearing:
  //   • AFTER all content — a manifest cannot list a file that has not been written;
  //   • BEFORE archie.json — the marker is the commit point (render-core-data-integrity rule 1), so a
  //     fresh tree interrupted here has no new completion marker. On republish an older marker
  //     may remain, so this ordering does not establish snapshot isolation.
  // The marker itself is therefore NOT in the manifest, and neither is the manifest. That is a
  // deliberate consequence of the ordering, not an oversight: the alternative is hashing the marker,
  // which is exactly the L2 seal ADR-0020 rejected.
  let fixity: PublishedFixity[] | undefined;
  if (folder && hashing) fixity = await folder.writeFixity(root, hashing, priorFixity);

  await writeJson(root, "archie.json", { ...ARCHIE_LIBRARY_MARKER, generation, files: OWN_LIST_FILE, ...(opts.libraryMark !== undefined ? { library: opts.libraryMark } : {}), ...(opts.publishedAt !== undefined ? { publishedAt: opts.publishedAt } : {}), ...(opts.presentOnly ? { history: "present" as const } : {}), ...(opts.saved ? { saved: true as const } : {}) });
  await own.done();
  return { brokenLinks, incompleteCanvases, missingAssets, missingOriginals, unscaledSelectors, danglingRefs, leftExhibits, taken, waiting, inTheWay: own.inTheWay, changed: [...own.changed].sort(), unproven: [...new Set([...own.inTheWay, ...own.unproven])].sort(), ...(fixity !== undefined ? { fixity } : {}) };
}

/** A save is not a site. */
async function writeSavedPages(own: OwnTree, root: FsDirectory, library: Library): Promise<void> {
  // A save from before December 2026 has the pages of a site.
  for (const name of [SEARCH_FILE, NOT_FOUND_PAGE, "CITATION.cff", "sitemap.txt", "sitemap.xml"]) await putOrRemove(own, root, name, undefined);
  for (const { slug } of library.exhibits) await own.removeListed(slug, (path) => path === "index.html");
  await writeFile(root, "index.html", savedPageHtml());
}

interface SitePages {
  baseUrl: string;
  publishedYear: string | undefined;
  viewerFiles: ViewerBundleFiles | null | undefined;
  generation: string;
  exhibitsJson: ExhibitsJson;
  viewer: Pick<StaticPageOptions, "viewerBase" | "ownReader">;
  notFoundPage: boolean;
}
async function writeSitePages(own: OwnTree, root: FsDirectory, library: Library, { baseUrl, publishedYear, viewerFiles, generation, exhibitsJson, viewer, notFoundPage }: SitePages): Promise<void> {
  // The tree's own viewer (Archie-e09d) — written BEFORE index.html so the page that links to it
  // cannot exist without it, and well before the archie.json commit marker.
  const reader = viewerFiles && await writeTreeViewer(own, root, viewerFiles, library, generation);
  // Library landing + sitemap (ADR-0014): the human/crawler entry the data repo never had.
  await writeFile(root, "index.html", libraryPageHtml(library, { baseUrl, ...viewer, ...(reader ? { reader } : {}), covers: new Map(exhibitsJson.exhibits.flatMap(({ slug, cover }) => (cover ? [[slug, cover] as const] : []))), ...(publishedYear !== undefined ? { publishedYear } : {}) }));
  await putOrRemove(own, root, NOT_FOUND_PAGE, notFoundPage ? notFoundPageHtml(library, baseUrl) : undefined);
  // CITATION.cff (Archie-321c): the file GitHub's "Cite this repository" widget reads, and the one a
  // data-repo depositor is asked for. Written ONLY when the library records a creator — CFF 1.2.0
  // makes `authors` required, so a creator-less library cannot produce a VALID file, and an invalid
  // one is worse than none: it teaches every downstream tool a wrong fact with the repo's authority
  // behind it. `citationCff` returns undefined in that case; no file, no stub, and none of an earlier write.
  const cff = citationCff({ title: library.title ?? "Library", url: baseUrl, rights: library, id: String(library.id), type: "webpage" });
  await putOrRemove(own, root, "CITATION.cff", cff);
  // Crawler sitemaps: keep sitemap.txt (the simple, already-cited surface) AND add the standard
  // sitemap.xml (sitemaps.org 0.9) so search engines ingest it directly with <lastmod> (Q-8).
  await writeFile(root, "sitemap.txt", sitemapTxt(library, baseUrl));
  await writeFile(root, "sitemap.xml", sitemapXml(library, baseUrl, publishedYear));
}

async function writeFixity(root: FsDirectory, hashing: HashingFilesystem, priorFixity: readonly FixityEntry[]): Promise<PublishedFixity[]> {
  const written = hashing.written();
  const sizeOf = new Map(written.map((r: FixityRecord) => [r.path, r.bytes]));
  const entries = mergeFixity(priorFixity, written, hashing.removedPrefixes(), [FIXITY_MANIFEST_NAME, "archie.json"]);
  await writeFile(root, FIXITY_MANIFEST_NAME, formatFixityManifest(entries));
  return entries.map((e) => ({ ...e, bytes: sizeOf.get(e.path) ?? null }));
}

/** Read the tree's existing `manifest-sha256.txt`, or `[]` when there is none / it cannot be read.
 *  Absence is the normal case (a first publish, a fresh zip sink) and needs no ceremony; a read
 *  FAULT degrades to the same empty result on purpose — see the call site for why that direction is
 *  the safe one. */
async function readPriorFixity(root: FsDirectory): Promise<FixityEntry[]> {
  try {
    const file = await root.getFile(FIXITY_MANIFEST_NAME);
    return parseFixityManifest(new TextDecoder().decode(await file.readable()));
  } catch {
    return [];
  }
}

/** A tiny, dependency-free stable string hash (djb2) → base36 — the default publish-generation id when
 *  none is app-supplied. Deterministic (same input → same id) so byte-stable republishes stay byte-stable;
 *  not cryptographic (it identifies a generation, it doesn't authenticate — ADR-0020's marker stance). */
function generationHash(parts: Iterable<string>): string {
  let h = 5381;
  for (const part of parts) {
    for (let i = 0; i < part.length; i++) h = (Math.imul(h, 33) ^ part.charCodeAt(i)) | 0;
    h = Math.imul(h, 33) | 0; // delimiter between serialized values
  }
  return (h >>> 0).toString(36);
}

/** Assemble the whole site into an in-memory ZipFilesystem (the EAGER publish primitive): the tree
 *  fully materializes, then `fs.toZip()` serializes it — the non-Chromium fallback, size-guarded by
 *  the caller. Bounded-memory export goes through `ZipStreamFilesystem` (fs/zip-stream.ts) instead:
 *  publish straight into the streaming sink, skipping this function entirely. */
export async function libraryToZipFs(library: Library, getLog: LogLookup, opts: PublishOptions = {}): Promise<{ fs: ZipFilesystem } & PublishResult> {
  const fs = new ZipFilesystem();
  const result = await publishLibrary(fs, library, getLog, opts);
  return { fs, ...result };
}

/** Assemble the whole site into a `.archie.zip` (eager: builds the entire archive in memory). */
export async function libraryToZip(library: Library, getLog: LogLookup, opts: PublishOptions = {}): Promise<{ zip: Uint8Array } & PublishResult> {
  const { fs, ...result } = await libraryToZipFs(library, getLog, opts);
  return { zip: fs.toZip(), ...result };
}

export interface LoadedLibrary {
  library: Library;
  /** Reloaded annotation log per exhibit slug. */
  logs: Record<string, AnnotationLog>;
}


/** Options for {@link loadLibrary}. */
export interface LoadLibraryOptions {
  /**
   * Keep the publish-DERIVED projections on recovered objects as this tree has them: the baked DZI
   * `tileSource` and `thumbnail`. Both name THIS tree's origin, so the default drops the pyramid, which
   * the next publish makes again, and gives the thumbnail its working `/assets-thumb/` ref.
   * A re-publisher that wants to REUSE the tree's own bytes (republish-tree.mts: the pyramid is
   * already sliced, the thumbnail already baked) sets this so the descriptors ride through, and
   * publishLibrary re-bases them (its asset pass fires `tileObject` with the preserved object and
   * re-stamps `filesPath`; `getThumbnail` re-bakes the thumbnail at the new base).
   */
  preservePublishFields?: boolean;
}

/** Invert the publish-time asset rewrite (the `runAssets` pass above): a source published as
 *  `{base}{slug}/assets/{name}` becomes the working form `/assets/{name}` again, and the
 *  publish-DERIVED DZI pyramid riding on it (at `{base}{slug}/…_files`) is dropped so the next publish
 *  re-derives it —
 *  otherwise a re-publish sees no ASSET_PREFIX match, copies no bytes, and silently emits an
 *  assetless zip whose manifests still reference the images (the 2026-07-19 round-trip data loss).
 *  The exhibit's baked base comes from the manifest's own `id` (`{base}{slug}/manifest.json`), so
 *  recovery works for whatever origin the zip was baked against — but ONLY when the bytes are
 *  actually in the tree: rewriting without them would turn a still-working absolute URL into a
 *  dead relative pointer (the defective-export shape).
 *
 *  Nothing bakes a thumbnail again after import. So an object gets its working ref `/assets-thumb/{name}`
 *  back when the file is in the tree, under either of its names, and also when the manifest lost the ref:
 *  a copy that an Archie from before 28 December 2026 opened and saved again has the file only.
 *
 *  `preservePublishFields` opts out of the projection strip (loadLibrary's lossless-on-request
 *  option): the baked DZI `tileSource` and `thumbnail` ride through so a re-publisher can REUSE the
 *  tree's own bytes (republish-tree.mts) — publish re-bases them at the new origin (see the asset
 *  pass's isOwnPyramid / `getThumbnail` re-bake). */
async function recoverAssetSources(objects: AObject[], manifestId: string, exDir: FsDirectory, preservePublishFields: boolean): Promise<AObject[]> {
  const MARK = "manifest.json";
  if (!manifestId.endsWith(`/${MARK}`)) return objects; // not a publishLibrary-shaped id — nothing to invert
  const exhibitBase = manifestId.slice(0, -MARK.length); // `{base}{slug}/`
  const assetBase = `${exhibitBase}assets/`;
  if (!objects.some((o) => o.source.startsWith(assetBase))) return objects;
  let assetsDir: FsDirectory;
  try {
    assetsDir = await exDir.getDirectory("assets");
  } catch (e) {
    if (!isNotFound(e)) throw e; // unreadable: "none" would open the library without its images
    return objects; // no asset bytes in this tree at all — leave every source absolute
  }
  const thumbs = preservePublishFields ? null : await fileNames(exDir, "assets-thumb");
  return Promise.all(objects.map(async (o) => {
    if (!o.source.startsWith(assetBase)) return o;
    const name = o.source.slice(assetBase.length);
    if (name.length === 0 || name.includes("/")) return o; // not the direct-child shape publish writes
    try {
      await assetsDir.getFile(name);
    } catch (e) {
      if (isNotFound(e)) return o; // these bytes are missing — keep the absolute source rather than dangle
    }
    const next: AObject = { ...o, source: `/assets/${name}` };
    if (thumbs) {
      if (next.tileSource?.kind === "dzi" && next.tileSource.filesPath.startsWith(exhibitBase)) delete next.tileSource;
      if (thumbs.has(thumbFileName(name)) || thumbs.has(name)) next.thumbnail = `${THUMB_PREFIX}${name}`;
      else if (next.thumbnail?.startsWith(`${exhibitBase}assets-thumb/`)) delete next.thumbnail;
    }
    return next;
  }));
}

/** Drop the name of an original that is not in the tree. One that is there and cannot be read keeps its name:
 *  whoever copies the files finds that out, and says so. */
async function linkedOriginals(objects: AObject[], exDir: FsDirectory): Promise<AObject[]> {
  if (!objects.some((o) => o.originalName !== undefined)) return objects;
  const dir = await getDirOptional(exDir, "assets-original");
  return Promise.all(objects.map(async (o) => {
    if (o.originalName === undefined) return o;
    if (dir === null) return withoutOriginal(o);
    return dir.getFile(o.originalName).then(() => o, (e: unknown) => (isNotFound(e) ? withoutOriginal(o) : o));
  }));
}

/** Prose without the targets of its links. Publishing changes nothing else in it. */
const withoutLinkTargets = (md: string): string => md.replace(/\[([^\]]*)\]\([^)\s]*\)/g, "$1");

/** A reading in `readings.json`. `archie:prose`: its text as the author wrote it, where its links made the two differ. */
type StoredReading = Reading & { "archie:prose"?: string };
const authoredReadings = (stored: StoredReading[] | null): Reading[] =>
  readReadings(stored?.map(({ "archie:prose": authored, ...r }) => (typeof authored === "string" ? { ...r, prose: authored } : r)));

/** The sections with their titles and prose as the author wrote them. */
async function authoredSections(src: JsonSource, slug: string, manifest: IIIFManifest): Promise<Section[]> {
  const ranges = manifest.structures ?? [];
  // A label that something else changed since is a title that somebody wrote.
  const madeUp = (s: Section, i: number) => ranges[i]?.["archie:untitled"] && s.title === sectionName({ title: "" }, i);
  const sections = sectionsFromManifest(manifest).map((s, i) => (madeUp(s, i) ? { ...s, title: "" } : s));
  const authored = ranges.map((r): unknown => r["archie:prose"]); // in the order of `sections`
  const old = sections.some((s, i) => s.prose !== undefined && authored[i] === undefined)
    ? await src.getOptional<Record<string, unknown>>(`${slug}/${OLD_SECTION_PROSE_FILE}`)
    : null;
  return sections.map((s, i) => {
    const inManifest = authored[i], inOldFile = old?.[s.id];
    if (typeof inManifest === "string") return { ...s, prose: inManifest };
    // An Archie older than that file changed the manifest only, so the file can hold text that was replaced.
    if (typeof inOldFile !== "string" || s.prose === undefined) return s;
    return withoutLinkTargets(inOldFile) === withoutLinkTargets(s.prose) ? { ...s, prose: inOldFile } : s;
  });
}

/**
 * Inverse of publishLibrary: reconstruct the Library + per-exhibit logs from a published site
 * tree (exhibits.json + per-exhibit manifest + the history sidecar). Exhibit ids are recovered
 * as slugs (the internal id is not published). Completes the publish↔load symmetry.
 *
 * {@link LoadLibraryOptions.preservePublishFields} makes the inverse LOSSLESS on request — see there.
 */
export async function loadLibrary(fs: Filesystem, opts: LoadLibraryOptions = {}): Promise<LoadedLibrary> {
  const root = await fs.root();
  const src = await migratedFsJsonSource(fs); // Archie-69f9: an older tree migrates on read, not refuses
  const ex = await src.get<ExhibitsJson>("exhibits.json");
  const cards = [...ex.exhibits].sort((a, b) => a.order - b.order);
  // A folder on a network drive answers each question late, so the exhibits do not wait for each other.
  const read = await mapLimit(cards, PUBLISH_CONCURRENCY, async (card) => {
    const exDir = await root.getDirectory(card.slug);
    const manifest = await src.get<IIIFManifest>(`${card.slug}/manifest.json`);
    const annotationsDir = await getDirOptional(exDir, "annotations");
    const annotations = annotationsDir ? await readAnnotationsReport(annotationsDir, "published") : { log: [], corrupt: [] };
    // Adoption must not replace working data with a silently partial archive. Recovery callers
    // can use the reporting reader on the original filesystem without modifying its bytes.
    if (annotations.corrupt.length > 0) throw new AnnotationsCorruptError(annotations.corrupt, `exhibit "${card.slug}"`);
    const sections = await authoredSections(src, card.slug, manifest);
    const readings = authoredReadings(await src.getOptional<StoredReading[]>(`${card.slug}/readings.json`));
    const exhibit: Exhibit = {
      id: asExhibitId(card.slug),
      slug: card.slug,
      title: card.title,
      objects: await linkedOriginals(await recoverAssetSources(objectsFromManifest(manifest), manifest.id, exDir, opts.preservePublishFields === true), exDir),
      ...(sections.length > 0 ? { sections } : {}),
      ...(readings.length > 0 ? { readings } : {}),
      ...(card.description !== undefined ? { summary: card.description } : {}),
      ...(card.unlisted ? { unlisted: true } : {}), // the UNLISTED lever round-trips via the card (Archie-77b2)
      ...rightsFromIIIF(manifest), // exhibit-level credit/license round-trips via the manifest
    };
    const coverItem = coverItemIn(manifest);
    if (coverItem !== undefined) exhibit.coverItem = coverItem;
    const cover = chosenCoverOf(card, exhibit);
    if (cover !== undefined) exhibit.cover = cover;
    // A site can come without its history files. Its pages have the notes.
    return { exhibit, log: annotations.log.length > 0 ? annotations.log : logFromPages(manifest) };
  });
  const library: Library = {
    id: asLibraryId(ex.library.id),
    exhibits: read.map(({ exhibit }) => exhibit),
    ...(ex.library.title !== undefined ? { title: ex.library.title } : {}),
    ...(ex.library.summary !== undefined ? { summary: ex.library.summary } : {}),
    // Library-level credit/license round-trips via exhibits.json (the friendly model shape lives there).
    ...(ex.library.rights !== undefined ? { rights: ex.library.rights } : {}),
    ...(ex.library.requiredStatement !== undefined ? { requiredStatement: ex.library.requiredStatement } : {}),
    // Library-level descriptive metadata rides the same mirror — sanitized (a published tree is an
    // untrusted read boundary; skip malformed entries per-item, never throw).
    ...(() => { const md = sanitizeMetadataEntries(ex.library.metadata); return md ? { metadata: md } : {}; })(),
  };
  const logs: Record<string, AnnotationLog> = Object.fromEntries(read.map(({ exhibit, log }) => [exhibit.slug, log]));
  return { library, logs };
}

/** One published exhibit read from a Filesystem (the in-memory PREVIEW shape). Carries the
 *  exhibit-level `RightsFields` (credit/license) recovered from the manifest, for the Viewer's
 *  per-exhibit credit line; per-object rights ride on each `objects[]` entry. */
export interface PublishedExhibitData extends RightsFields {
  slug: string;
  title: string;
  summary?: string;
  objects: AObject[];
  /** Published head notes per object id (the per-canvas heads-page items). */
  annotationsByObject: Record<string, W3CAnnotation[]>;
  /** Narrative spine recovered from the manifest's Ranges (empty for non-narrative exhibits). */
  sections: Section[];
  /** Object id → full canvas IRI from the manifest. */
  canvasIdByObject: Record<string, string>;
  /** Issue 23: set `true` when an OPTIONAL authored layer (readings, a base/per-reading annotation sidecar)
   *  FAILED to load (5xx / torn JSON) — as opposed to being genuinely absent. The exhibit still renders
   *  (that layer degraded to empty), but the Viewer surfaces a visible "some notes couldn't load" indicator
   *  so a transient failure is never mistaken for a complete exhibit. Omitted when the read was clean. */
  incomplete?: boolean;
  /** The address that the library was published for. Empty when it had none. */
  base?: string;
  /** When the website that the exhibit is on was published (ISO 8601). Its reader adds it, from `archie.json`. */
  publishedAt?: string;
}
