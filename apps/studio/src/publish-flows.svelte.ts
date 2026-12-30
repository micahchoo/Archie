// The publish flows (worklist 0.3 cut 2 out of App.svelte). One module for every "Library → the
// world" path: the unified Publish menu's two destinations (local folder / GitHub Pages), the
// project-zip download, the site projection + its cache, the broken-links advisory, and the
// large-library size guards. The App injects its DATA primitives (logs, library, exhibit flush);
// the binding store consumes `writeToFolder`/`downloadProjectZip` from here — "publish = zip
// primitive + per-host adapters" now has one home. A `.svelte.ts` rune module (cf.
// library-meta.svelte.ts): the $state container is never reassigned, getters stay live.
import {
  MemoryFilesystem, ZipFilesystem, addressOf, publishLibrary, forDisk, collectFiles, publishToGitHub, whatPublishRemoves, pagesUrlFor, renderMarkdown, readStructureReport, asClientId, asExhibitId, thumbFileName,
  bytesFrom, preflightTree, presentLog, publicLibrary, signerOf, rightsCoverageFinding, undecidedFinding, blocksPublish, writeBag, type HiddenReport, type PreflightFinding,
  type Filesystem, type FsDirectory, type Library, type AnnotationLog, type BrokenLink, type ClientId, type IncompleteCanvas, type LeftExhibit, type MissingAsset, type GitHubTarget, type PublishProgress, type SectionLog, type PublishResult, type RemovedEntry, type RemovedFromSite,
  type SelectorScale, type UnscaledSelector, type PublishOptions, type LogLookup,
  partOfLibrary, type LeftLink, type PartOfLibrary, resolveTileSource, iiifServiceBase, isPrecompressed, SRC_MAX_BYTES, type AObject,
} from "@render/core";
import "./foreign-shapes.js"; // before any note is written for another size of picture
import { probeArchive, probedKind, TILE_MIN_EDGE, type ArchiveProbe, type ProbedFile } from "./archive-probe.js";
import { headerEdge } from "./image-size.js";
import { neededPart } from "./missing-part.svelte.js";
import { inlineFonts, oneFileReader, readerFiles } from "./reader-files.js";
import { libraryInventory } from "./archive-inventory.js";
import { folderSinkSupported, pickFolderBinding, placeIn, type AskLike } from "./folder-backend.js";
import { supportsStreamingZipSave, openStreamingZipSave, saveZipToDisk, saveBagZip, downloadHtml, type SavedAt } from "./binding.js";
import type { CorruptLogFinding } from "./publish-warnings.js";
import { sliceToDziAuto } from "./dzi-slice-pool.js";
import { lastVisitorsFile, openLibrarySiteId, rememberVisitorsFile, rememberTokenRepo, siteAddress, tokenRepo } from "./deploy/remembered.js";
import type { LikeSite } from "./folder-place.js";
import { shownToo, type ShownToo } from "./same-picture.js";
import { hiddenFileNames, namedAfterHidden, type NamedAfterHidden } from "./hidden-items.js";
import { madeWhenRead } from "./when-read.js";
import type { TooLarge } from "./export-surface.js";
import { libraryMark } from "./library-mark.js";
import { openLibraryId } from "./open-library.js";
import { readFolderMarker } from "./mirror-stamp.js";
import { assertLibraryStays, readAssetBlob, readOriginalBlob, readThumbBytes, storedThumbNames, assetSize, isAsset, ASSET_PREFIX, openExhibitStructureDirIfExists, type ExhibitMeta, type LibraryMeta } from "./store.js";
import { catchUp } from "./structure-reconcile.js";
import { bakeDisplayMasterAsync, canWriteWebp } from "./bake-async.js";
import {
  DEFAULT_TIER, applyTier, assetMime, capsFor, projectLibraryForTier, resetTierFallbacks, selectorScaleOf, tierDecision, tierFallbackCount,
  type QualityTier, type TierEncoders, type TierFallbackReason, type TierRescale, type WebImageType,
} from "./publish-tier.js";
import type { TierFallbacks } from "./kept-full-size.js";
import { elsewhereIn, type Elsewhere } from "./elsewhere-items.js";
import { playsNowhere } from "./cannot-play.js";
import { missingOriginalsText, type PlaceDoubt } from "./missing-originals.js";
// The TWO video encoder paths (Archie-7e6f), resolved per platform: the ffmpeg sidecar on desktop
// (via the Blob↔file bridge in video-sidecar-bridge.ts), mediabunny/WebCodecs in Chromium. Both are
// cheap to import — `mediabunny` and every `@tauri-apps/*` sit behind `await import`, so a library
// with no video never downloads either heavy path.
import { ask } from "./ask.js";
import { isTauri } from "./tauri-fs.js";
import { probeVideoEncoders, videoTierTell, type VideoInventory } from "./video-transcode.js";
import { transcodeVideoViaTempFile } from "./video-sidecar-bridge.js";
import { probeBrowserVideoCaps, transcodeVideoInBrowser } from "./video-transcode-web.js";
import { KEPT_PHOTO_BYTES, KEPT_VIDEO_BYTES, createConvertedMedia } from "./converted-media.js";
// The ONE shared decision (video-profiles.ts imports nothing — the neutral contract both seams use).
import { pickTarget, unavailableReason, type VideoCapabilities, type VideoTargetParams } from "./video-profiles.js";

/** Shared static-page options for every publish sink (folder / zip / GH / memory projection).
 *  `renderBody` is the same sanitize pipeline the live Viewer uses, so the two cannot drift
 *  (ADR-0014, P-1 Q3). No `viewerBase`: Archie's own site does not hold the author's library, so no copy may lead there. */
const STATIC_PAGE_OPTS = { renderBody: renderMarkdown } as const;

/** What the next publish takes away. `originalsOf`: the title of the exhibit whose original photos these are. Until December
 *  2026 the token form could put them online, though no page led to them. The library here still has them. */
export interface Going extends RemovedFromSite { entries: (RemovedEntry & { originalsOf?: string })[] }

/** What a folder held after a write that left nothing to repair. The holder hands it back with the next
 *  write; that write may leave the images alone only while every field still matches. */
export interface FolderReceipt {
  base: string;
  /** How many full folder writes this session had begun. A later one may have changed this folder. */
  fullWrites: number;
  /** The folder's `archie.json`. Another tab's save changes it and nothing in this tab's memory. */
  marker: string;
}

/** What the binding store hands `writeToFolder` (spike-0002): what it knows of the images already there
 *  (absent = full write), plus the orphan removals, which apply to full writes too. */
export interface FolderWritePlan {
  /** Rewrite all JSON and HTML, but copy and tile images only for the exhibits in `reassets`. Ignored,
   *  so the write is full, when the receipt no longer describes the folder. */
  reuse?: { receipt: FolderReceipt; reassets: ReadonlySet<string> };
  /** Nobody pressed Save: also a full write leaves what the folder has already (`PublishOptions.leaveSame`). */
  leaveSame?: true;
  /** The token of this save (`PublishOptions.savedBy`). */
  savedBy?: string;
  removedExhibits?: string[];
  removedObjects?: NonNullable<PublishOptions["removedObjects"]>;
}

/** What a written tree is. Every writer below takes this as a required argument, so a new one has to choose.
 *  `history`: "all" = earlier versions and deleted notes too, for a copy that somebody works on or keeps. It has the
 *  places of the marks on the full-size pictures, so such a copy is never made smaller: the type says so.
 *  "present" = only what a visitor can see (ADR-0028).
 *  `forOthers`: it goes to other people, so its files hold no private data (location/what-stays.ts). */
type CopyKind = { history: "all"; tier: "archival"; forOthers: boolean } | { history: "present"; tier: QualityTier; forOthers: true };
/** The author's library itself. A save always writes this, byte for byte, whatever Publish has selected. */
const OWN_COPY: CopyKind = { history: "all", tier: "archival", forOthers: false };
/** The library for a colleague who opens it in Archie, and for an archive that keeps it. */
const WHOLE_COPY: CopyKind = { history: "all", tier: "archival", forOthers: true };

/** The Publish dialog's working-copy export options: a custom `.archie.zip` file name (the OS save
 *  dialog remains the final arbiter) and/or the subset of exhibit slugs to include. Absent field =
 *  the derived/bound name, the whole library. `originals` = put the photos from before Archie turned them in it
 *  too. A copy for someone else has them only when asked. */
export interface ZipExportOpts {
  name?: string;
  slugs?: string[];
  originals?: boolean;
}

export interface PublishDeps {
  /** The base to bake into manifest / canvas / annotation ids, resolved AT PUBLISH TIME (2026-07-26).
   *  Was a fixed `BASE` = `WORKING_IRI_BASE` (`https://archie.demo/`), so every published tree carried
   *  ids on a domain nobody owns and ADR-0021's cite ladder resolved to nothing. Now: the library's
   *  live URL if it has ever deployed, else `""` (relative ids) — see deploy/remembered.ts
   *  `publishBaseFor`. A first-ever deploy overrides it explicitly, since `pagesUrlFor` knows the
   *  destination before staging. */
  publishBase: () => string;
  /** Flush the CURRENT exhibit's edits to OPFS (App's save()) so the published tree is current. */
  flushExhibit: () => Promise<void>;
  /** Per-exhibit annotation logs for the publish builders. */
  loadAllLogs: () => Promise<Record<string, AnnotationLog>>;
  /** The publishable Library (authored structure; templates excluded). */
  buildFullLibrary: () => Library;
  /** An exhibit as library.json has it, with the mark of its sections. */
  storedExhibit?: (slug: string) => ExhibitMeta | undefined;
  /** Who works here now. */
  author?: () => ClientId;
  /** Torn ANNOTATION-store findings from the LAST publish-path loadAllLogs (Archie-a690): loadAllLogs
   *  detects annotation corruption (warnAnnotationPublishCorruption) as it reads each exhibit, so this
   *  returns what that pass just found. Read immediately after `loadAllLogs()` in `projectSite`, where
   *  it's combined with the structure-side findings into the dialog's pre-publish advisory. Optional —
   *  absent (e.g. the structure-only test harness) simply contributes no annotation advisory; the
   *  console warns fire independently inside loadAllLogs regardless. */
  annotationCorruption?: () => CorruptLogFinding[];
  /** Whether the folder sink exists on this browser (steers the size-guard copy). */
  canFolder: () => boolean;
  /** The zip filename for downloads — binding-aware (a file-bound Library keeps its name). */
  currentZipName: () => string;
  /** Is this folder the one that the library saves to? `key`: what the folder picker gave. */
  isLinkedFolder: (key: string) => Promise<boolean>;
  /** Show the person a message about a save that went through. It must not interrupt: an autosave calls it. */
  tell: (message: string) => void;
  /** A copy of the whole library, with its history, reads it now. What this gives is called when that copy is on the disk. */
  copying?: () => () => void;
}

// The .archie.zip / GH upload guard threshold (LARGE-MEDIA-MEMORY-CEILING #1).
const ZIP_WARN_BYTES = 250 * 1024 * 1024; // ~250 MB
// Hard early-abort ceiling for the EAGER in-memory assembly — now only the floor for a browser with
// neither `showSaveFilePicker` nor OPFS `createWritable` (Chromium, Firefox/Safari, and Tauri all
// STREAM via openStreamingZipSave, which needs no ceiling — the tree never accumulates).
// The eager path holds the whole tree in a Map AND toZip() builds a 2nd full copy → peak ≈2×; a
// browser tab OOMs on ArrayBuffer allocation around a couple GB. 1 GiB uncompressed (≈2 GiB peak) is
// the backstop — past it ZipFilesystem throws an actionable "publish to a folder / link by URL" error
// instead of OOMing (SCALE requirement #2).
const EAGER_ZIP_CEILING_BYTES = 1024 * 1024 * 1024; // 1 GiB

// The single-file export's HARD cap — a refusal, not a confirm, and the only guard in this file shaped
// that way. The others warn and let the author proceed, because the author then waits and sees what happens. Here it is
// a visitor who opens the file, on a computer or a phone that the author does not know.
//
// The reason is memory. The browser holds the whole file: as text, as bytes and as the pictures it shows. Measured in
// Chromium on a computer, the largest process took 473 MB for a library of 56 MB, and 1,285 MB for one of 182 MB. A phone
// can close such a page with no message, and nobody has measured that yet. Do not raise the limit before that.
// The time to open is not the reason any more: single-file-export.ts writes the library in parts and says that it opens.
/** Exported so the export MENU can grey the single-file row before the author enters a flow that
 *  cannot finish (Q-15). One definition — a UI copy of this literal is exactly the drift that makes
 *  a greyed row disagree with the guard behind it. */
export const SINGLE_FILE_MAX_BYTES = 50 * 1024 * 1024; // the packed library: ~50 MB in, ~68 MB out, under a second to open
/** The reader unpacks the library in memory. Photos and films have the same size then, but a WAV, an SVG or a BMP is larger. */
export const SINGLE_FILE_MAX_OPEN_BYTES = 2 * SINGLE_FILE_MAX_BYTES;

/** Which half of the publish surface the author asked for (Q-15): a SITE (a place that stays
 *  updated) or a FILE (an artifact you carry away). One entry point, two verbs. */
export type PublishIntent = "publish" | "export";

/** What the single-file export reports back. `at` = where the person put it; `dismissed` = they left that window. */
export type SelfContainedResult = { ok: true; at?: SavedAt } | { ok: false; reason: "dismissed" } | ({ ok: false; reason: "too-large" } & TooLarge);
/** Whole MB, but with a decimal just over `max`, so that a refusal never says that 50 MB is over 50 MB. */
const mbOver = (bytes: number, max: number): number =>
  bytes < max + 1024 * 1024 ? Math.ceil((bytes / (1024 * 1024)) * 10) / 10 : Math.round(bytes / (1024 * 1024));

/** Before a copy for visitors: what stays here because it is hidden, what still has the name of its file, and what two people changed and nobody chose. */
export interface ToKnow { hidden: HiddenReport; named: NamedAfterHidden[]; same: ShownToo[]; twoVersions: PreflightFinding | null; /** Links to exhibits that the copy does not have. */ left?: LeftLink[]; /** Those that visitors see under the notes. */ names?: string[]; /** All exhibits, when each is hidden from the public gallery: the first page is then empty. */ unseen?: { slug: string; title: string }[]; /** Items that no copy holds. */ elsewhere?: Elsewhere[] }

/** `failedSteps` counts the tile decodes that threw. An image whose header says "small" is not decoded, so
 *  it cannot count here even when it is damaged. The publish still succeeds, without tiles, so nothing
 *  else tells that tree from a finished one. */
type SinkResult = PublishResult & { /** Of a copy of the whole library: call it when the copy is on the disk. */ copied?: () => void; unplayable: string[]; tierFallbackReasons: TierFallbacks; failedSteps: number; placeDoubts: PlaceDoubt[] };

export function createPublishFlows(deps: PublishDeps, { keptVideoBytes = KEPT_VIDEO_BYTES, keptPhotoBytes = KEPT_PHOTO_BYTES } = {}) {
  const s = $state<{ open: boolean; intent: PublishIntent; only: string | null; ticked: string[] | undefined | null; about: string | null; toKnow: ToKnow | null; brokenLinks: BrokenLink[]; incompleteCanvases: IncompleteCanvas[]; corruptLogs: CorruptLogFinding[]; missingAssets: MissingAsset[]; missingOriginals: MissingAsset[]; leftExhibits: LeftExhibit[]; taken: LeftExhibit[]; inTheWay: string[]; changed: string[]; unproven: string[]; olderSite: string | null; likeSites: { site: LikeSite; chosen: string }[]; placeDoubts: PlaceDoubt[]; unplayable: string[]; preflight: PreflightFinding[]; tierRescaled: TierRescale[]; unscaledSelectors: UnscaledSelector[]; tierFallbacks: number; tierFallbackReasons: TierFallbacks; tier: QualityTier | null; probe: ArchiveProbe | null; probing: boolean; building: { done: number; total: number } | null; videoTell: string }>({
    open: false, // the merged Publish & Share surface
    intent: "publish" as PublishIntent, // which half of the surface the author asked for (Q-15)
    only: null, // the one exhibit that Export makes a copy of; null = the whole library
    ticked: null, // the exhibits that are ticked in the window of a file; undefined = all, null = that window is not open
    about: null, // the exhibit that the window was opened from
    toKnow: null,
    brokenLinks: [], // intra-Library links that degrade to plain text on publish (dialog advisory)
    incompleteCanvases: [], // Image objects publishing with no width/height (IIIF Pres 3 §5.3; dialog advisory)
    corruptLogs: [], // torn annotation/structure stores publishing under-represented (Archie-a690; dialog advisory)
    missingAssets: [], // imported-asset sources whose bytes the store couldn't produce — published dangling (round-trip loss advisory)
    missingOriginals: [], // originals that a shared copy was asked to carry, and the store could not give
    taken: [], inTheWay: [], changed: [], unproven: [], // see PublishResult
    likeSites: [], // websites with the same items, in the `chosen` folder, that can be of somebody else and stayed as they were
    olderSite: null, // the folder of a website from an older Archie, beside the new one
    leftExhibits: [], // exhibits gone from the library whose folders are still in the site folder
    unplayable: [],
    placeDoubts: [], // files that went out and may still say where they were taken
    // Pre-push preflight over the BUILT tree + rights coverage (Archie-0cd6 / Archie-8772). The
    // severity model lives in render-core's preflight.ts; this just carries the findings to the
    // dialog, which renders them into the advisory surface it already has.
    preflight: [],
    // Web-tier reporting (Archie-4b0a). `tierRescaled` is INFORMATIONAL as of the selector-rescale fix:
    // every object whose published pixel space differs from the authored one — worth telling an author
    // (their 6000 px plate ships at 2400 px), no longer a correctness warning, because the same report
    // is what feeds `publishLibrary`'s `scaleSelectors` and moves the notes with the image.
    // `unscaledSelectors` is the residue that IS a correctness finding: a selector the scaler could not
    // move exactly (an imported `<path>`, an SVG with a transform), shipped in the authored pixel space.
    // `tierFallbacks` is the count of assets that shipped archival bytes inside a web publish — a tier
    // that quietly did less than it promised. All three are zero for an archival publish, the default.
    tierRescaled: [],
    unscaledSelectors: [],
    tierFallbacks: 0,
    tierFallbackReasons: {}, // the same shortfall per file and by cause, for the last publish on any sink
    // The author's quality choice on the publish surface (Archie-c367). `null` = they have not chosen,
    // so `tierFor` falls through to DEFAULT_TIER. Set by `setTier` when the surface's
    // control moves, INCLUDING when it is pre-set from the probe's recommendation — a pre-selected
    // control that the engine cannot see would publish at a tier the surface never showed.
    tier: null,
    // The last archive probe (Archie-7280), and whether one is running. The surface reads both; a
    // second `probe()` while one is in flight is refused rather than queued (see `probe`).
    probe: null,
    probing: false,
    building: null, // how many media items the copy for others that is being made now holds already
    // The honest measure-and-tell (H4) for THIS platform, set by the last probe: non-empty exactly
    // when the library has video AND no transcode is reachable, in which case the probe's web-tier
    // figure is the full-size over-estimate and the surface must say why and what the alternatives
    // cost instead of letting the author discover it at publish time.
    videoTell: "",
  });
  // The projection from openPublish, reused by the push, which waits for it if it is still being
  // built. It is only sound for a push at the same base AND tier (Archie-19c5 / Archie-3504 / Archie-4b0a):
  // the author can still type another repo or change the quality after it. Reusing it at another base ships
  // every id on the wrong origin; at another tier, 2400px WebP under an "archival" publish. An import that is
  // still running can add images while the form is open, so the tree must be of the library as it is now, too.
  let cachedSite: { base: string; tier: QualityTier; library: string; projected: ReturnType<typeof projectSite> } | null = null;
  const libraryNow = () => JSON.stringify(deps.buildFullLibrary());
  // Counts the runs that report to the author. `openPublish` leaves one in the background, and it may report
  // only while it is the latest: otherwise it would put an older library, or another run's findings, back.
  let reportingRuns = 0;
  // The runs that read the library and its media and have not ended. A closed window does not end one. What a run
  // names is fixed when it begins, so an item that is deleted after that can still be needed.
  let readers = 0;
  const countsAsReader = <A extends unknown[], R>(run: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
    readers++;
    try { return await run(...args); } finally { readers--; }
  };

  // The imported-asset byte reads (`readAssetBlob`) and the baked grid/overview thumbnails
  // (`readThumbBytes`) are BOTH wired through `tierRun` below rather than passed straight to
  // `publishLibrary`: the tier decides what bytes those two callbacks return and under what published
  // name. At the archival tier they are exactly the pass-through they always were.
  // Structure rev-log lookup for every publish sink (Archie-aef4): read the exhibit's persisted
  // section history off OPFS so the published/exported tree carries {slug}/structure/history/ —
  // the pages the zip/folder import merge (mergeImportedStructure) reads on the other side.
  // Driven by log EXISTENCE, deliberately NOT by the archie.structureRevlog flag (see
  // PublishOptions.getStructure): the dir probe is non-creating, so an exhibit without a log
  // contributes nothing and no structure/ dir ever appears as a publish side effect.
  //
  // Torn-store posture — a KNOWN rule-2 tension, shared with the annotation publish path
  // (loadAllLogs → AnnotationSession.load → `.entries`, which ships the readable subset and warns
  // via publish-warnings.ts#warnAnnotationPublishCorruption, Archie-a690): publish exports what READS.
  // A partially-corrupt store therefore exports its readable pages; an ALL-corrupt store exports
  // NOTHING, and the published artifact is indistinguishable from "never authored" — a receiving
  // import will seed-from-array (the corruption→absence collapse rule #2 exists to prevent).
  // Parity decision (Archie-aef4 review): match the annotation posture rather than invent a
  // structure-only refusal; the distinct warns below make each collapse visible instead of
  // silent. Surfacing/repairing a torn store in the publish UI (for BOTH log families) is future
  // work — the session layer already refuses incremental saves over torn stores (Issue 19), so
  // the source of truth is protected; only the exported copy under-represents it.
  // Factory so `projectSite` can pass a `collect` sink that carries per-exhibit structure findings into
  // the dialog advisory (Archie-a690), while the zip/folder sinks use the plain `getStructure()` — same
  // read + same console warns either way (the warns are NEVER gated on `collect`, so every publish path
  // stays loud). `collect` is called ONLY when there's corruption, mirroring the annotation-side finding.
  const makeGetStructure = (collect?: (f: CorruptLogFinding) => void) => async (exhibitId: string, slug: string): Promise<SectionLog | null> => {
    let read: Awaited<ReturnType<typeof readStructureReport>>;
    try {
      const dir = await openExhibitStructureDirIfExists(slug);
      if (!dir) return null;
      read = await readStructureReport(dir, "working", asExhibitId(exhibitId));
    } catch (e) {
      console.warn(`Publish: exhibit "${slug}" section history was NOT exported — it could not be read. A copy that is already in the folder stays.`, e);
      return [];
    }
    const { log, corrupt } = read;
    if (log.length === 0 && corrupt.length === 0) return null;
    const allCorrupt = corrupt.length > 0 && log.length === 0;
    if (allCorrupt) {
      console.warn(`Publish: exhibit "${slug}" section history was NOT exported — all ${corrupt.length} of its history page(s) are unreadable, so the published library will look as if it never had section history. The local store is untouched; repair it before sharing.`, corrupt);
    } else if (corrupt.length > 0) {
      console.warn(`Publish: exhibit "${slug}" has ${corrupt.length} unreadable structure history page(s); publishing the readable history`, corrupt);
    }
    // The words that only library.json has go along (catchUp). So a copy needs no mark: its history is complete.
    const own = corrupt.length === 0 ? deps.storedExhibit?.(slug) : undefined;
    if (own) return catchUp(log, asExhibitId(exhibitId), own.sections ?? [], { lastEditor: deps.author?.() ?? asClientId("unknown"), from: own.sectionsFrom });
    if (corrupt.length > 0) collect?.({ slug, family: "sections", corruptCount: corrupt.length, allCorrupt });
    return log;
  };
  const getStructure = makeGetStructure();
  // Publish-time DZI tiling (Q-9, Q-11): slice an oversized imported master into a Deep Zoom pyramid so the
  // published viewer deep-zooms from fast LOCAL tiles instead of streaming the full master (or a slow remote
  // IIIF). Browser-only (OffscreenCanvas) — injected into publishLibrary so render-core stays platform-free.
  // Returns null (→ single image, unchanged) for small images or an undecodable blob.
  // `TILE_MIN_EDGE` is imported from the probe — ONE definition in the repo (archive-probe.ts).
  // Sound and video return before the read: `createImageBitmap` rejects them, but only after the whole
  // file is in memory. Without a `mediaType`, the file name must agree with the declared `format`: an
  // imported library can call a large image "video/mp4", and the Viewer refuses that image untiled.
  // For the same reason, never decide from the stored width/height.
  const isAv = (name: string, o: AObject): boolean => o.mediaType === "sound" || o.mediaType === "video"
    || [assetMime(name, o.format), assetMime(name)].every((mime) => /^(audio|video)\//.test(mime));
  /** In nearly every photo the size stands in this first part, so a small one is not read whole. */
  const HEADER_BYTES = 64 * 1024;
  // `onFailed` reports a read or decode that threw, which the null result alone cannot tell from "small".
  const tileObject = async (name: string, bytes: ArrayBuffer | Blob, o: AObject, onFailed: () => void) => {
    if (isAv(name, o)) return null;
    let bmp: ImageBitmap;
    let blob: Blob;
    let mime = "image/jpeg";
    try {
      const src = bytes instanceof Blob ? bytes : new Blob([bytes]);
      // Most images are too small to tile, and the header says so without a decode. It may only say "small":
      // an unknown or larger size is decoded, and the tiles are cut at the decoded size.
      const isSmall = (start: ArrayBuffer): boolean => { const edge = headerEdge(start); return edge !== null && edge <= TILE_MIN_EDGE; };
      if (isSmall((await bytesFrom(src, 0, HEADER_BYTES)).buffer as ArrayBuffer)) return null;
      // The bytes are copied into a Blob, because a desktop file has none inside it (`wholeFile` in lazy-file.ts). A tile candidate is decoded whole below anyway (materialize-once,
      // seam.ts). A read/decode failure degrades to null (untiled) — never a failed publish, since the
      // master already shipped via getAsset (site.ts writes it before calling this).
      const held = await src.arrayBuffer();
      if (isSmall(held)) return null; // a long colour profile or EXIF can stand before the size
      blob = new Blob([held], src.type ? { type: src.type } : {});
      if (blob.type) mime = blob.type;
      bmp = await createImageBitmap(blob);
    } catch {
      // An SVG never decodes here, so trying it again repairs nothing.
      if (assetMime(name) !== "image/svg+xml") onFailed();
      return null; // unreadable, or not a decodable raster (svg/odd mime) — leave it a single source
    }
    // Dimensions were the only reason to decode here, and the pooled slicer decodes its own copies —
    // so release this one (96-192 MB for a tile candidate) BEFORE handing the blob over, rather than
    // holding it alive across the whole slice as the pre-pool version did.
    const { width, height } = bmp;
    bmp.close();
    if (Math.max(width, height) <= TILE_MIN_EDGE) return null;
    // Throws propagate exactly as before (sliceToDziAuto has already tried the inline slicer) — a
    // decode failure degrades to null above, a slice failure is still a failed publish.
    return await sliceToDziAuto(blob, width, height, `${name}_files`, mime);
  };
  // The full-resolution image URL for a remote source: a IIIF service → `{base}/full/max/0/default.jpg`
  // (Image API 3.0); a direct image URL → itself; structured xyz/dzi → null (not a remote raster).
  const iiifFullImageUrl = (source: string): string | null => {
    const ts = resolveTileSource(source);
    if (ts.kind === "iiif") return `${iiifServiceBase(ts.infoUrl)}/full/max/0/default.jpg`;
    if (ts.kind === "image") return ts.url;
    return null;
  };
  // Remote-IIIF → local tiles (Q-9): ONE-TIME, one-way copy at publish — fetch the remote full-res image,
  // slice it, and the published tree persists the pyramid locally so the viewer no longer depends on a slow
  // / cross-origin IIIF service. Persisting a remote source's pixels is a rights consideration (the object's
  // requiredStatement/rights ride along in the manifest). Returns null on fetch/decode failure or if small.
  const tileRemote = async (_slug: string, obj: AObject) => {
    const url = iiifFullImageUrl(obj.source);
    if (!url) return null;
    let blob: Blob;
    try {
      const r = await fetch(url, { mode: "cors" });
      if (!r.ok) return null;
      blob = await r.blob();
    } catch {
      return null; // remote down (e.g. archive.org 504) / CORS — leave the object pointing at the remote
    }
    let bmp: ImageBitmap;
    try {
      bmp = await createImageBitmap(blob);
    } catch {
      return null;
    }
    // Same release-before-slice as tileObject — remote masters are the UNCAPPED case (no
    // MAX_MASTER_DIM on a IIIF /full/max fetch), so holding the decode across the slice hurts most here.
    const { width, height } = bmp;
    bmp.close();
    if (Math.max(width, height) <= TILE_MIN_EDGE) return null;
    return await sliceToDziAuto(blob, width, height, `${obj.id}_files`, blob.type || "image/jpeg");
  };

  /** The exhibits with one object for each file in the store: a copy holds a file once, however many objects show it,
   *  and nothing of a linked image. */
  const storedOnly = (slugs?: string[], forVisitors = false) => libraryForZip(slugs).exhibits.map((ex) => ({
    slug: ex.slug, objects: [...new Map(ex.objects.filter((o) => isAsset(o.source) && !(forVisitors && o.hidden)).map((o) => [o.source, o])).values()],
  }));
  // Metadata-only imported-asset byte estimate (File.size — never reads bytes). `slugs` = only these
  // exhibits count (a partial working-copy export); absent = the whole library.
  async function estimateLibraryBytes(slugs?: string[], originals = false, forVisitors = false): Promise<number> {
    let total = 0;
    for (const { slug, objects } of storedOnly(slugs, forVisitors)) {
      for (const o of objects) total += await assetSize(slug, o.source.slice(ASSET_PREFIX.length));
    }
    return total + (originals ? await estimateOriginalBytes(slugs) : 0);
  }
  /** What the stored files of a copy for visitors come to at Web quality, by their sizes in pixels and seconds. Nothing converts sound yet. */
  async function webBytes(slugs?: string[]): Promise<number> {
    const files = await libraryInventory(storedOnly(slugs, true));
    const caps = await capsForVideoIn(files);
    const { web, archival } = probeArchive(files, { videoTarget: caps && pickTarget(caps), imageType: await webImageType() }).tiers;
    return web.zipBytes - web.bytesByMedia.audio + archival.bytesByMedia.audio;
  }
  /** Before a copy is made its size is a guess, so this wants some room. */
  const willFit = (bytes: number): boolean => bytes < 0.9 * SINGLE_FILE_MAX_BYTES;
  /** The quality at which one exhibit fits in one file, if possible the chosen one. Of the exhibit that the Export window was
   *  opened from, because only that one can be chosen there. Null: none fits, or this copy is not of the whole library. */
  async function qualityOfOne(tier: QualityTier, slugs?: string[]): Promise<QualityTier | null> {
    const all = storedOnly(undefined, true).map((ex) => ex.slug);
    if (slugs || all.length < 2) return null;
    const asked = s.about === null ? all : [s.about];
    if (tier === "archival") for (const slug of asked) if (willFit(await estimateLibraryBytes([slug], false, true))) return "archival";
    for (const slug of asked) if (willFit(await webBytes([slug]))) return "web";
    return null;
  }
  /** What a tree in memory holds. */
  async function bytesUnder(dir: FsDirectory): Promise<number> {
    let total = 0;
    for await (const { name, kind } of dir.entries()) total += kind === "directory" ? await bytesUnder(await dir.getDirectory(name)) : await (await dir.getFile(name)).size();
    return total;
  }
  async function estimateOriginalBytes(slugs?: string[]): Promise<number> {
    let total = 0;
    for (const ex of libraryForZip(slugs).exhibits) {
      for (const name of new Set(ex.objects.flatMap((o) => o.originalName ?? []))) total += await assetSize(ex.slug, name, "assets-original");
    }
    return total;
  }
  /** May this zip carry the originals? Archie does not open a file over SRC_MAX_BYTES, so a save that only the
   *  originals push past it could never come back. Null = the person chose not to save. */
  async function originalsFit(slugs?: string[]): Promise<boolean | null> {
    const originals = await estimateOriginalBytes(slugs);
    if (originals === 0) return true;
    const rest = await estimateLibraryBytes(slugs);
    if (rest + originals < SRC_MAX_BYTES || rest >= SRC_MAX_BYTES) return true;
    const gb = ((rest + originals) / SRC_MAX_BYTES).toFixed(1);
    const folder = deps.canFolder() ? " To save them too, cancel and save to a folder." : "";
    return await ask(`With your original photos, this file is about ${gb} GB. Archie can't open a file over 1 GB.\n\nSave it without the original photos? They stay ${isTauri() ? "in the library on this computer" : "in this browser"}.${folder}`) ? false : null;
  }
  /** Write a file that Archie may not open again? The size is that of the media, so near the limit nobody knows. */
  async function largeFileOk(slugs: string[] | undefined, originals: boolean): Promise<boolean> {
    const share = (await estimateLibraryBytes(slugs, originals)) / SRC_MAX_BYTES;
    if (share < 0.95) return true;
    const size = share < 1.05
      ? "This file is close to 1 GB. Archie can't open a file over 1 GB, so it may not open this one again."
      : `This file is about ${share.toFixed(1)} GB. Archie can't open a file over 1 GB.`;
    const [better, where] = deps.canFolder() ? ["save to a folder", ""] : ["save fewer exhibits in one file", " in Chrome or Edge"];
    return ask(`${size} It is better to cancel and ${better}.\n\nSave this file anyway? If Archie can't open it later, unzip it and open the folder${where}.`);
  }
  /** True = ok to build the in-memory zip. Over the threshold, confirm + steer (folder / link-by-URL). */
  async function zipSizeOk(slugs?: string[], originals = false): Promise<boolean> {
    const bytes = await estimateLibraryBytes(slugs, originals);
    if (bytes < ZIP_WARN_BYTES) return true;
    const mb = Math.round(bytes / (1024 * 1024));
    const steer = deps.canFolder()
      ? "For a library of this size, a folder is better: “Save to disk” writes to a folder of your choice, with no such wait."
      : "If large media is on the web already, you can add it by its address in “Add media”. Then your library has a link, and not a copy.";
    return ask(`This library is about ${mb} MB, so the file can take a while to make.\n\n${steer}\n\nMake the file anyway?`);
  }
  /** Walk the built tree for pre-push findings and fold in the rights-coverage report. One place, so
   *  every destination that projects a site gets the same gate. */
  async function runPreflight(fs: Filesystem): Promise<PreflightFinding[]> {
    const library = deps.buildFullLibrary();
    const titleOf = (path: string): string => {
      const [slug, file = ""] = [path.split("/")[0], path.split("/").at(-1)];
      const exhibit = library.exhibits.find((e) => e.slug === slug);
      const object = exhibit?.objects.find((o) => file.startsWith(`${o.id}.`)); // ADR-0034
      return exhibit && object ? `${exhibit.title} · ${object.label}` : path;
    };
    const findings = (await preflightTree(await fs.root())).map((f) => ({ ...f, examples: f.examples.map(titleOf) }));
    const rights = rightsCoverageFinding(publicLibrary(library, () => []).library); // nobody sees a hidden item's missing credit
    return rights ? [...findings, rights] : findings;
  }

  /** The one way out to the web: show what the projection found, and refuse it when a finding blocks. Both
   *  ways to publish (the desktop deploy and the token form) await this before anything is sent. The
   *  buttons ask the same question, but only a finished preflight can answer it, and a press can come first. */
  async function assertPublishable({ fs, ...advisories }: Awaited<ReturnType<typeof projectSite>>): Promise<Filesystem> {
    Object.assign(s, advisories);
    s.preflight = await runPreflight(fs);
    if (blocksPublish(s.preflight)) throw new Error("Nothing was published. Some images in this library are Git LFS placeholders, not the real files.");
    return fs;
  }

  /** One resolution point for the publish base, so the three sinks cannot disagree. `override` is the
   *  first-deploy case (the URL is known from owner+repo before we stage). */
  const baseFor = (override?: string) => override ?? deps.publishBase();

  /**
   * THE SELF-CONTAINED TREE (Archie-e09d), default ON for the destinations that produce a SITE.
   *
   * `getViewerBundle` makes `publishLibrary` write the embed under `{root}/_viewer/` plus a
   * `viewer.html` and a `.nojekyll` beside it, so the published tree opens in a browser with no
   * hosted Archie anywhere in the picture.
   *
   * It is the reader in parts, so a site's first page loads only what it needs. Preview runs the same files
   * (`reader-files.ts`). The one-file export has a build of its own, because `file://` loads no modules.
   *
   * WHICH SINKS. The folder and GitHub sinks get it — they produce a site someone visits. The `.zip`
   * deliberately does NOT: an `.archie.zip` is opened BY a viewer (Studio, or the embed via `?src=`),
   * so carrying one inside it is a megabyte of redundancy. That split is e09d's own recommendation.
   * The deposit bag inherits the zip's opts and so is likewise lean, which is right — a bag is
   * payload for a repository, not a browsable site.
   *
   * The files are read when a site is written, not when Studio starts. When one of them does not load, nothing is
   * written or sent: a site without its reader is not what the author asked for.
   *
   * `notFoundPage`: the page that a host shows for a wrong address.
   */
  const siteOpts = { getViewerBundle: readerFiles, notFoundPage: true } as const;
  /** The quality chosen on the publish surface (`setTier`, Archie-c367), or `DEFAULT_TIER` ("archival").
   *
   *  Only a publish or export sink may read this. Opening Publish can set it with no click from the author
   *  (`applyRecommendation`), so a save that read it would shrink the author's own copy.
   *  No cache invalidation is needed on a change: `collectSiteFiles` already compares the cached tree's
   *  tier against this, so a tier switch re-projects by construction (Archie-4b0a). */
  const chosenTier = () => s.tier ?? DEFAULT_TIER;
  /** Every website, preview and single file. */
  const publicCopy = (): CopyKind => ({ history: "present", tier: chosenTier(), forOthers: true });

  /** Asked once, before the plan: it decides the name and the type of each photo, and the size that the window promises. */
  let imageTypeOnce: Promise<WebImageType> | null = null;
  const webImageType = (): Promise<WebImageType> => (imageTypeOnce ??= canWriteWebp().then((can) => (can ? "image/webp" : "image/jpeg")));

  /** The browser-side re-encode the web tier needs, reusing the ingest bake's worker pool rather
   *  than opening a second one — `bakeDisplayMasterAsync` already owns a process-wide pool with a
   *  DOM-canvas fallback and its own `bakeFallbackCount()`, which is the pattern
   *  `.claude/rules/perf-measure-the-flow.md` says a third worker path must NOT duplicate. */
  const tierEncoders: TierEncoders = {
    encodeImage: async (src, maxDim, quality, type) => {
      const { blob } = await bakeDisplayMasterAsync(src, { maxDim, mime: type, quality });
      // `webImageType` knew what the page can write. A worker could still answer otherwise, and that file would have the
      // wrong name, and be larger than the photo.
      if (blob.type === "image/png") throw new Error(`this web view cannot write ${type}`);
      return blob;
    },
    // No `encodeAudio`: WebCodecs AudioEncoder is widely available now but emits raw Opus packets with
    // no container, and this repo ships no Ogg/WebM muxer. See publish-tier.ts `TierEncoders.encodeAudio`
    // for the matrix and what closing it needs. Until then audio takes the counted passthrough.
  };

  /**
   * What THIS machine can transcode to, probed ONCE per session. Memoised on the PROMISE rather than
   * on its value, so a probe run and a projection started together share one probe instead of racing
   * two — and because the probe is not free: `probeBrowserVideoCaps` constructs real encoders to
   * ask, which is the whole reason it is not re-asked per file. Capability cannot change within a
   * session, so there is no staleness to invalidate.
   *
   * PLATFORM-AWARE (Archie-e870, the tracked gap now CLOSED): on `isTauri()` the desktop sidecar is
   * probed (`probeVideoEncoders` — WebKitGTK has no WebCodecs, so the browser path would report
   * nothing and every web-tier video took the counted passthrough); elsewhere the browser is probed.
   * Both probes report the ONE `VideoCapabilities` shape, so the single `pickTarget` decides.
   */
  let videoCapsOnce: Promise<{ tauri: boolean; caps: VideoCapabilities }> | null = null;
  function resolveVideoCapabilities(): Promise<{ tauri: boolean; caps: VideoCapabilities }> {
    videoCapsOnce ??= (async () => {
      const tauri = isTauri();
      return { tauri, caps: tauri ? await probeVideoEncoders() : await probeBrowserVideoCaps() };
    })();
    return videoCapsOnce;
  }

  /** The same answer, or null when none of `files` is a video. The question loads 134 KB of code in a browser and
   *  starts ffmpeg on the desktop, so a library of pictures and sound does not ask it. By `probedKind`, as the
   *  numbers of `probeArchive` are. */
  async function capsForVideoIn(files: ProbedFile[]): Promise<VideoCapabilities | null> {
    return files.some((f) => probedKind(f) === "video") ? (await resolveVideoCapabilities()).caps : null;
  }

  /** May a publish of `lib` meet a video? The tier sorts a stored file by `assetMime`: the projection with the
   *  item's format, the reading without it. So each of the two is enough here. */
  const mayHaveVideo = (lib: Library): boolean => lib.exhibits.some((e) => e.objects.some((o) =>
    o.mediaType === "video" || [assetMime(o.source, o.format), assetMime(o.source)].some((mime) => mime.startsWith("video/"))));

  /**
   * The video encoder for this platform, resolved only when a web-tier publish asks.
   *
   * WHY THE SIDECAR IS BRIDGED THROUGH A TEMP FILE: `transcodeVideo` takes ABSOLUTE FILE PATHS in
   * and out, while `applyTier` holds a `Blob` and expects a `Blob` back. `transcodeVideoViaTempFile`
   * is that seam — it stages the source under the app-data dir (scoped by capabilities/default.json
   * `fs:scope` `$APPDATA/**`, so no new grant), invokes the sidecar, reads the result back, and
   * unlinks both files. The browser path (`transcodeVideoInBrowser`) is the non-Tauri fallback; a
   * machine whose probe finds no reachable profile keeps the counted `no-video-encoder` passthrough,
   * which is visible in `tierFallbacksByReason()` and `videoSkipCount()` rather than invisible.
   *
   * No reachable profile ⇒ BOTH members stay absent. `capsFor` treats a half-configured pair as no
   * capability at all, but leaving neither is what makes that guard unreachable rather than merely
   * correct.
   */
  function resolveVideoEncoder(): Promise<Pick<TierEncoders, "encodeVideo" | "videoTarget">> {
    return resolveVideoCapabilities().then(({ tauri, caps }) => {
      const target = pickTarget(caps);
      if (!target) return {};
      return {
        videoTarget: target,
        encodeVideo: (src: Blob) =>
          tauri ? transcodeVideoViaTempFile(src, target) : transcodeVideoInBrowser(src, { target }),
      };
    });
  }

  /**
   * Everything one projection needs in order to publish at `tier`: the rewritten library, the two
   * tier-aware byte callbacks, and the rescale report.
   *
   * The seam is deliberately HERE and not in render-core. `publish/site.ts` derives an asset's
   * published file name from the model's own `source` and writes the bytes `getAsset`
   * returns under that name, so handing it a library that already says `folio.webp`
   * plus a `getAsset` that maps the published name back to the stored one is enough to re-tier a
   * whole publish without touching the writer. `getOriginal` is intentionally NOT tiered — it reads
   * `o.originalName` and `assets-original/` is the archival copy by definition. All three callbacks leave
   * the place out of a copy that is for others.
   *
   * Fallback counters are zeroed per projection so a reported count belongs to THIS publish. That
   * assumes projections do not overlap, which holds: the Publish surface is a modal, scrimmed dialog
   * and every sink awaits its own projection.
   */
  function tally(reasons: Iterable<TierFallbackReason>): TierFallbacks {
    const out: TierFallbacks = {};
    for (const r of reasons) out[r] = (out[r] ?? 0) + 1;
    return out;
  }
  const convertedVideos = createConvertedMedia(keptVideoBytes, "oldest goes");
  const convertedPhotos = createConvertedMedia(keptPhotoBytes, "newest is left out");
  let latestCount = 0;
  /** Say how far a copy has come. Of two that run at once, only the later one says it. */
  function countItems(lib: Library): () => void {
    const run = ++latestCount;
    let done = 0;
    const total = lib.exhibits.reduce((n, e) => n + e.objects.filter((o) => o.source.startsWith(ASSET_PREFIX)).length, 0);
    const say = () => { if (run === latestCount) s.building = done < total ? { done, total } : null; };
    say();
    return () => { done++; say(); };
  }
  /** `onlyShown`: for the preview, which sends nothing. `opened`: the exhibits that the reader has opened. A film of the desktop then stays the file on the disk, and is not
   *  read: what a copy for others leaves out of it cannot be seen. What a conversion makes is cleaned as always, because the
   *  publish after this takes it over. */
  async function tierRun({ history, tier, forOthers }: CopyKind, lib: Library, onlyShown?: { opened: ReadonlySet<string> }) {
    resetTierFallbacks();
    const itemDone = forOthers ? countItems(lib) : () => {};
    const doubts = new Map<string, PlaceDoubt>(); // one entry per file, however often it is read
    // Loaded on the first publish: a save never needs it.
    const withoutPrivateData = forOthers ? (await neededPart(import("./location/without-private-data.js"))).withoutPrivateData : null;
    const { withCredits } = forOthers ? await neededPart(import("./location/credits.js")) : { withCredits: null };
    /** The kept original of a photo that Archie turned upright, by its file. */
    const originals = new Map(lib.exhibits.flatMap((e) => e.objects.flatMap((o) => (o.originalName && o.source.startsWith(ASSET_PREFIX) ? [[`${e.slug}/${o.source.slice(ASSET_PREFIX.length)}`, o.originalName] as const] : []))));
    /** `picture` with the text that a canvas does not write: creator, rights, caption, date. A photo that was turned
     *  before Archie kept that text has it in its original only. */
    const credited = async (picture: Blob, slug: string, name: string, ...from: Blob[]): Promise<Blob> => {
      const original = originals.get(`${slug}/${name}`);
      if (!withCredits || (from.length === 0 && !original)) return picture;
      return withCredits(picture, ...from, async () => (original ? readOriginalBlob(slug, original) : null));
    };
    const outgoing = async (file: Blob, slug: string, name: string): Promise<Blob> => withoutPrivateData
      ? withoutPrivateData(file, name, () => doubts.set(`${slug}/${name}`, { exhibitSlug: slug, name }))
      : file;
    // ASYNC only because video capability is. The probe is skipped entirely at the archival tier —
    // today's default — and for a library without a video, so the ordinary publish pays nothing for a
    // question it never asks. Resolving it HERE, before `projectLibraryForTier`, is not incidental: the
    // profile decides the published file's extension and MIME, so a target that arrived after the
    // projection would name files the encoder does not produce.
    const enc: TierEncoders = tier === "archival" ? tierEncoders : { ...tierEncoders, imageType: await webImageType(), ...(mayHaveVideo(lib) ? await resolveVideoEncoder() : {}) };
    const caps = capsFor(enc);
    const proj = projectLibraryForTier(lib, tier, caps);
    // What the author is told, one entry per FILE. The module counters cannot say it: they count reads, so
    // an image and its thumbnail are two, and a second projection running at once resets them.
    const kept = new Map<string, TierFallbackReason>();
    const unplayable = new Map<string, string>(); // the title of each film that goes out as a kind that no browser plays
    // Published photos this run drew again: at most WEB_TIER.maxDim, so never large enough to tile.
    // It lives in the run because the same name can carry the original in the next one.
    const reencoded = new Set<string>();
    const unconverted = new Set<string>(); // stored files that go out as they are: a conversion failed in this run, or made no smaller file
    const fewerPixels = new Set(proj.rescaled.map((r) => `${r.slug}/${r.objectId}`));
    const reduced = new Set(proj.library.exhibits.flatMap((e) => e.objects.flatMap((o) => (fewerPixels.has(`${e.slug}/${o.id}`) ? [`${e.slug}/${o.source.slice(ASSET_PREFIX.length)}`] : []))));
    let failedSteps = 0;
    const read = (source: (slug: string, name: string) => Promise<Blob | null>, report: boolean) => async (slug: string, published: string): Promise<Blob | null> => {
      const stored = proj.stored.get(slug)?.get(published) ?? published;
      const src = await source(slug, stored);
      if (!src) return null;
      // The poster of a video is already a small JPEG, and is published as one (`thumbFileName`). By the video's
      // name it would go to the video converter.
      const poster = !report && thumbFileName(stored) !== stored;
      // Only the full picture gets its credits back. Thumbnails and tiles lie beside it, are many, and would each grow by 2 to 4 KB.
      const isFilmOnDisk = onlyShown !== undefined && report && addressOf(src) !== undefined && /^(audio|video)\//.test(assetMime(stored));
      const asStored = async () => isFilmOnDisk ? src : outgoing(report ? await credited(src, slug, stored) : src, slug, stored);
      if (tier === "archival" || poster || (!report && unconverted.has(`${slug}/${stored}`))) return asStored();
      // The stored name is the honest MIME source: `Blob.type` is "" for an OPFS read on some
      // backends, and the extension is what ingest itself agreed the file was (`assetMime`).
      const srcMime = assetMime(stored, src.type || undefined);
      // Always through `applyTier`, including for a passthrough: a passthrough the tier was FORCED
      // into (no encoder for a type it owns) is a counted degradation, and short-circuiting here
      // would be exactly the silent fallback this engine is not allowed to have.
      const { orStored, ...plan } = tierDecision(srcMime, tier, caps);
      // Not for a thumbnail: it has the name and the ending of its picture. Not for a picture that gets fewer pixels
      // as a WebP: as it is stored it would get tiles, and these are three times as large.
      const mayStay = orStored && report && !(plan.action === "image-webp" && reduced.has(`${slug}/${published}`));
      const decision = { ...plan, ...(mayStay ? { orStored } : {}) };
      // A new photo is made from pixels, and `withCredits` cleans what it adds. A video encoder copies the place into its output.
      const drawn = decision.action === "image-webp" || decision.action === "image-jpeg";
      if (!report && decision.action === "image-jpeg") return asStored(); // a thumbnail that is a JPEG is small already
      const encodeVideo = enc.encodeVideo && (async (file: Blob, target: VideoTargetParams): Promise<Blob> => {
        const id = `${slug}/${stored}`;
        const { media, unsure } = await convertedVideos.once({ library: openLibraryId(), slug, name: stored, file: src, target }, async () => {
          const media = await enc.encodeVideo!(file, target);
          return { media, unsure: doubts.has(id) }; // only now: a desktop file is looked into while it is read
        });
        if (unsure) doubts.set(id, { exhibitSlug: slug, name: stored });
        return media;
      });
      // Not a thumbnail: it has the name of its photo, and it is quick to make.
      const encodeImage = report && enc.encodeImage && (async (file: Blob, maxDim: number, quality: number, type: WebImageType): Promise<Blob> =>
        (await convertedPhotos.once({ library: openLibraryId(), slug, name: stored, file, target: { maxDim, quality } }, async () => ({ media: await credited(await enc.encodeImage!(file, maxDim, quality, type), slug, stored, file), unsure: false }))).media);
      const given = drawn ? src : await outgoing(src, slug, stored);
      const out = await applyTier(given, decision, { ...enc, ...(encodeVideo ? { encodeVideo } : {}), ...(encodeImage ? { encodeImage } : {}) }, (reason) => { if (report) kept.set(`${slug}/${stored}`, reason); });
      const isAsItWas = out === given;
      if (report && isAsItWas && decision.action !== "passthrough") unconverted.add(`${slug}/${stored}`);
      else if (report && drawn) reencoded.add(`${slug}/${published}`);
      return (drawn || isFilmOnDisk) && isAsItWas ? asStored() : out;
    };
    /** For the preview: a file is cleaned or converted when the reader asks for it, so a visit to one exhibit does not wait
     *  for all the others. Null: `read` answers now. That is for a file that is not there, for a film or a sound that stays
     *  as it is, because only a look at its start is needed, and in an exhibit that is `opened` for a file to convert:
     *  only the conversion tells the name and the size that it goes out with. */
    const fileLater = async (source: (slug: string, name: string) => Promise<Blob | null>, isThumb: boolean, slug: string, published: string): Promise<Blob | null> => {
      const stored = proj.stored.get(slug)?.get(published) ?? published, src = await source(slug, stored);
      if (!src || !onlyShown) return null;
      const converts = tierDecision(assetMime(stored, src.type || undefined), tier, caps).action !== "passthrough";
      if (!isThumb && (converts ? onlyShown.opened.has(slug) : !assetMime(stored).startsWith("image/"))) return null;
      const { readLater } = await neededPart(import("./location/without-private-data.js"));
      return readLater(published, src.size, async () => new Uint8Array(await (await (isThumb ? readThumb : readMaster)(slug, published) ?? src).arrayBuffer()));
    };
    const objectKey = (slug: string, id: string) => `${slug}/${id}`; // an object id is only unique within its exhibit
    const authored = new Map(lib.exhibits.flatMap((e) => e.objects.map((o) => [objectKey(e.slug, o.id), o] as const)));
    const readMaster = read(readAssetBlob, true), readThumb = read(readThumbBytes, false);
    // Two objects of one file get one answer. It is kept until the last of them has asked, because only a few files are
    // copied at one time. An answer that nobody else asks for is not kept: it can be a whole photo in memory.
    const reading = new Map<string, { job: Promise<Blob | null>; toAsk: number }>(), uses = new Map<string, number>();
    for (const e of proj.library.exhibits) for (const o of e.objects) {
      const file = `${e.slug}/${o.source.slice(ASSET_PREFIX.length)}`;
      if (o.source.startsWith(ASSET_PREFIX)) uses.set(file, (uses.get(file) ?? 0) + 1);
    }
    /** The file as the tier made it. One that could not be converted is given as the object the author has:
     *  stored name, type and size. So its notes stay where they were drawn. */
    const getAsset: NonNullable<PublishOptions["getAsset"]> = async (slug, published, { id }) => {
      const later = onlyShown ? await fileLater(readAssetBlob, false, slug, published) : null;
      if (later) { itemDone(); return later; }
      const file = `${slug}/${published}`;
      let answer = reading.get(file);
      if (!answer) reading.set(file, answer = { job: readMaster(slug, published), toAsk: uses.get(file) ?? 1 });
      if (--answer.toAsk <= 0) reading.delete(file);
      const bytes = await answer.job;
      itemDone();
      const stored = proj.stored.get(slug)?.get(published) ?? published;
      if (bytes && playsNowhere(unconverted.has(`${slug}/${stored}`) ? stored : published)) {
        unplayable.set(`${slug}/${stored}`, authored.get(objectKey(slug, id))!.label);
        kept.delete(`${slug}/${stored}`); // it does not "still work", and its size is the least of it
      }
      if (!bytes || !unconverted.has(`${slug}/${proj.stored.get(slug)?.get(published) ?? published}`)) return bytes;
      scales.delete(objectKey(slug, id));
      return { bytes, object: authored.get(objectKey(slug, id))! };
    };
    const thumbnailNames = async (slug: string): Promise<ReadonlySet<string>> => {
      const have = await storedThumbNames(slug), storedAs = proj.stored.get(slug);
      return storedAs ? new Set([...storedAs].flatMap(([published, stored]) => (have.has(stored) ? published : []))) : have;
    };
    const getOriginal = async (slug: string, name: string): Promise<Blob | null> => {
      const file = await readOriginalBlob(slug, name);
      return file && outgoing(file, slug, name);
    };
    const tileUnlessReencoded: NonNullable<PublishOptions["tileObject"]> = async (slug, name, bytes, o) =>
      reencoded.has(`${slug}/${name}`) ? null : tileObject(name, bytes, o, () => { failedSteps++; });
    // SELECTOR RESCALE (Archie-4b0a). The projection already knows, per object, how far the pixel
    // space moved — that report was the ticket's evidence that the web tier misplaced every note.
    // Handing it to `publishLibrary` as `scaleSelectors` is what turns the report into the fix: the
    // published heads pages and Range `start`s are projected into the SERVED image's pixel space, so
    // the manifest's canvas dimensions and the annotation coordinates agree by construction.
    //
    // `getAsset` takes out an object whose image could not be converted. `null` for
    // an object that did not move is the contract render-core expects (and is what every object
    // returns at the archival tier, where `rescaled` is empty and the callback is a constant `null` —
    // byte-identical output, pinned by site-rescale.test.ts).
    const scales = new Map<string, SelectorScale>();
    for (const r of proj.rescaled) scales.set(objectKey(r.slug, r.objectId), selectorScaleOf(r));
    const scaleSelectors = (slug: string, objectId: string): SelectorScale | null => scales.get(objectKey(slug, objectId)) ?? null;
    return { ...(history === "present" ? { presentOnly: true as const } : {}), library: proj.library, rescaled: () => proj.rescaled.filter((r) => scales.has(objectKey(r.slug, r.objectId))), scaleSelectors, getAsset, getThumbnail: onlyShown ? (slug: string, name: string) => fileLater(readThumbBytes, true, slug, name) : readThumb, thumbnailNames, getOriginal, placeDoubts: () => [...doubts.values()], tileObject: tileUnlessReencoded, tierFallbackReasons: () => tally(kept.values()), unplayable: () => [...unplayable.values()], failedSteps: () => failedSteps };
  }

  /** A publish aims at the site of the library that was open when it began. The tree can hold the one opened since. */
  function assertStillOpen(library: string | null): void {
    if (openLibraryId() !== library) throw new Error("Nothing was published, because you opened another library before this one was ready.");
  }
  // Project the Library into the static site tree (in a MemoryFilesystem). Same projection the zip
  // uses — different sink.
  const projectSite = countsAsReader(async (tier: QualityTier, baseOverride?: string, asSite = false, first: string | null = null): Promise<{ fs: Filesystem; brokenLinks: BrokenLink[]; incompleteCanvases: IncompleteCanvas[]; missingAssets: MissingAsset[]; corruptLogs: CorruptLogFinding[]; tierRescaled: TierRescale[]; unscaledSelectors: UnscaledSelector[]; tierFallbacks: number; tierFallbackReasons: TierFallbacks; placeDoubts: PlaceDoubt[]; unplayable: string[] }> => {
    // Torn-store advisory (Archie-a690): the annotation findings come back from the loadAllLogs pass
    // (which just warned on them); the structure findings are collected as publishLibrary reads each
    // exhibit's section log via this per-run `collect` sink. Combined, they feed the dialog advisory.
    const structureCorruption: CorruptLogFinding[] = [];
    const library = openLibraryId();
    const logs = await deps.loadAllLogs();
    const annotationCorruption = deps.annotationCorruption?.() ?? [];
    // What only the preview reads can stay on the disk: a film goes into memory twice otherwise, and is often larger than that.
    const memory = new MemoryFilesystem({ keepBlobs: !asSite, writeOnce: !asSite });
    const shown = forKind({ history: "present", tier, forOthers: true }, partOf(deps.buildFullLibrary(), logs));
    const { exhibits } = shown.library, opened = new Set(first !== null ? [first] : exhibits.length === 1 ? [exhibits[0]!.slug] : []); // the reader opens an only exhibit at once
    const run = await tierRun({ history: "present", tier, forOthers: true }, shown.library, asSite ? undefined : { opened });
    const opts: PublishOptions = { baseUrl: baseFor(baseOverride), getAsset: run.getAsset, getThumbnail: run.getThumbnail, thumbnailNames: run.thumbnailNames, scaleSelectors: run.scaleSelectors, ...presentOnly(run), ...(asSite ? siteTiles(run) : {}), tileRemote, getStructure: makeGetStructure((f) => structureCorruption.push(f)), ...STATIC_PAGE_OPTS, ...(asSite ? { ...siteOpts, publishedAt: new Date().toISOString() } : {}) };
    const { brokenLinks, incompleteCanvases, missingAssets, unscaledSelectors, danglingRefs } = await publishLibrary(memory, run.library, shown.getLog, opts);
    // At Web quality only a conversion tells the size of a photo, so another exhibit goes in when the reader opens it.
    const late = new Set(exhibits.map((e) => e.slug).filter((slug) => !opened.has(slug)));
    const fs = asSite || tier === "archival" ? memory : madeWhenRead(memory, late, (slug) => {
      const one = new Set([slug]);
      opened.add(slug);
      return publishLibrary(memory, run.library, shown.getLog, { ...opts, incremental: { exhibits: one, reassets: one } });
    });
    await assertLibraryStays(); // before anything is sent
    assertStillOpen(library);
    if (brokenLinks.length > 0) console.warn(`Publish: ${brokenLinks.length} broken intra-Library link(s) degraded to plain text`, brokenLinks);
    if (incompleteCanvases.length > 0) console.warn(`Publish: ${incompleteCanvases.length} image object(s) publishing with no width/height (IIIF Pres 3 §5.3)`, incompleteCanvases);
    if (missingAssets.length > 0) console.warn(`Publish: ${missingAssets.length} imported image(s) have no stored bytes — they publish as broken references`, missingAssets);
    // Archie-19d7: a manifest ref with no file behind it — the repeating-404 class. Deliberately a
    // console warning and not a Publish-panel banner: unlike missingAssets (the author can fix it by
    // re-adding the image), this one means the PUBLISHED TREE disagrees with itself, which is a bug
    // report about the publisher rather than a task for the author. The console is where the defect was
    // originally reported from, so it is where the signal belongs until someone can act on it in the UI.
    if (danglingRefs.length > 0) console.warn(`Publish: ${danglingRefs.length} manifest ref(s) point at files the published tree does not contain — this is a publisher bug, please report it (Archie-19d7)`, danglingRefs);
    warnTier(run.rescaled(), unscaledSelectors);
    return { fs, brokenLinks, incompleteCanvases, missingAssets, corruptLogs: [...annotationCorruption, ...structureCorruption], tierRescaled: run.rescaled(), unscaledSelectors, tierFallbacks: tierFallbackCount(), tierFallbackReasons: run.tierFallbackReasons(), placeDoubts: run.placeDoubts(), unplayable: run.unplayable() };
  });
  /** The web tier's console readout for every sink — the dialog only sees the two paths that go
   *  through `projectSite`, and a folder/zip publish deserves the same lines.
   *
   *  THREE LINES, THREE SEVERITIES, and the middle one changed meaning when Archie-4b0a's selector
   *  rescale landed. `rescaled` used to say "every note on these objects is now misplaced"; the same
   *  report is now the INPUT that prevents that, so it is `console.info` — a fact about the artifact,
   *  not a defect. `unscaledSelectors` is the residue that IS still a defect (a `<path>` or a
   *  transform the scaler refuses to move rather than mangle), so it keeps the warning. */
  function warnTier(rescaled: TierRescale[], unscaled: UnscaledSelector[] = []): void {
    const fell = tierFallbackCount();
    if (fell > 0) console.warn(`Publish: ${fell} asset(s) shipped their ARCHIVAL bytes inside a web-tier publish — the published site is larger than the tier promised`);
    if (rescaled.length > 0) {
      console.info(`Publish: the web tier re-encoded ${rescaled.length} object(s) at smaller pixel dimensions; their annotation selectors and narrative regions were rescaled to match (Archie-4b0a).`, rescaled);
    }
    if (unscaled.length > 0) {
      console.warn(`Publish: ${unscaled.length} selector(s) could not be rescaled exactly and ship in the AUTHORED pixel space — they will land in the wrong place on a re-encoded object (Archie-4b0a).`, unscaled);
    }
  }
  // Flatten the projected tree to the path→FileContent map the git-trees push consumes.
  //
  // The cache is keyed on the BASE it was projected at, not merely on existence (Archie-19c5). `openPublish`
  // starts a tree the moment the author enters the GitHub step, at the repo that this library was last
  // published to with a token. A first publish has none, so that tree is relative. The push knows its
  // destination (`pagesUrlFor(owner, repo)`) and passes it here; a base that disagrees with the cached one
  // re-projects rather than shipping stale ids.
  async function collectSiteFiles(baseOverride?: string) {
    const base = baseFor(baseOverride);
    const tier = chosenTier();
    const opened = openLibraryId();
    const library = libraryNow();
    reportingRuns++;
    const early = cachedSite?.base === base && cachedSite.tier === tier && cachedSite.library === library ? cachedSite.projected : null;
    let projected = await early?.catch(() => null); // logged where it began; this build then shows its own failure
    assertStillOpen(opened);
    if (!projected) {
      projected = await projectSite(tier, base, true);
      // Caching the push's own projection matters because a retry is the common case (a bad token, a
      // taken repo name) and re-projecting re-tiles every large image. Notes cannot change in between: the
      // Publish surface is a modal, scrimmed dialog.
      cachedSite = { base, tier, library, projected: Promise.resolve(projected) };
    }
    return collectFiles(await (await assertPublishable(projected)).root());
  }
  const presentOnly = (run: Awaited<ReturnType<typeof tierRun>>): Pick<PublishOptions, "presentOnly"> => (run.presentOnly ? { presentOnly: true } : {});
  /** The tiles of large photos. A reader asks for a tile by its address, so only a copy that is served at one
   *  adds these. In a preview, a zip or the single file no tile can load, and the photo would not show; without
   *  tiles the reader shows the photo's own file. The deposit bag is a copy of the site, so it has them too. */
  const siteTiles = (run: Awaited<ReturnType<typeof tierRun>>): Pick<PublishOptions, "tileObject"> => ({ tileObject: run.tileObject });
  // The publish opts shared by the folder writer, both zip paths and the deposit bag: the SAME projection
  // (baked thumbnails, structure/history sidecars, static pages) the GH sink uses, but for its tiles. The tier's
  // two byte callbacks come from the caller's `tierRun` so the opts and the library it publishes are
  // built from ONE projection — a `getAsset` from a different run would be handed published names it
  // has no map for and would read straight through, silently un-tiering the bytes.
  const publishOpts = (run: Awaited<ReturnType<typeof tierRun>>) => ({ baseUrl: baseFor(), getAsset: run.getAsset, getThumbnail: run.getThumbnail, thumbnailNames: run.thumbnailNames, scaleSelectors: run.scaleSelectors, ...presentOnly(run), tileRemote, getStructure, ...STATIC_PAGE_OPTS });
  /** Tell the author what the folder or file just written lacks. Every publish and export sink that writes
   *  one ends here, because its result screen reads these fields. A save must not: it is not a publish, and
   *  an autosave would replace what the last publish reported while its screen is still open. */
  function report(result: SinkResult): void {
    reportingRuns++;
    s.brokenLinks = result.brokenLinks;
    s.missingAssets = result.missingAssets;
    s.missingOriginals = result.missingOriginals;
    s.leftExhibits = result.leftExhibits;
    s.taken = result.taken; s.inTheWay = result.inTheWay; s.changed = result.changed;
    s.olderSite = null; s.likeSites = [];
    s.unproven = result.unproven.filter((path) => !result.inTheWay.includes(path));
    s.placeDoubts = result.placeDoubts;
    s.tierFallbackReasons = result.tierFallbackReasons;
    s.unplayable = result.unplayable;
    if (result.brokenLinks.length > 0) console.warn(`Publish: ${result.brokenLinks.length} broken intra-Library link(s) degraded to plain text`, result.brokenLinks);
    if (result.incompleteCanvases.length > 0) console.warn(`Publish: ${result.incompleteCanvases.length} image object(s) publishing with no width/height (IIIF Pres 3 §5.3)`, result.incompleteCanvases);
    if (result.missingAssets.length > 0) console.warn(`Publish: ${result.missingAssets.length} imported image(s) have no stored bytes — the copy refers to them but does not contain them`, result.missingAssets);
  }
  // The library a zip export ships: the full build, optionally narrowed to the chosen exhibits (the
  // Publish dialog's working-copy chooser), for its files and their sizes. `partOf` makes its texts.
  function libraryForZip(slugs?: string[]): Library {
    const lib = deps.buildFullLibrary();
    return slugs ? { ...lib, exhibits: lib.exhibits.filter((ex) => slugs.includes(ex.slug)) } : lib;
  }
  /** What a copy of these exhibits is called. */
  function titleFor(slugs?: string[]): string {
    const { title, exhibits } = libraryForZip(slugs);
    return (slugs && exhibits.length === 1 ? exhibits[0]!.title : title) ?? "";
  }
  /** The library and the notes of a copy of these exhibits, without a word of the others. */
  function partOf(library: Library, logs: Record<string, AnnotationLog>, slugs?: string[]): PartOfLibrary {
    return partOfLibrary(library, (id) => logs[id] ?? [], slugs ?? library.exhibits.map((e) => e.slug), [baseFor(), siteAddress(openLibrarySiteId(), "")]);
  }
  /** The history of the sections, which a copy with everything has. */
  const structureOf = ({ sectionsOf }: PartOfLibrary): Pick<PublishOptions, "getStructure"> => ({
    getStructure: async (id, slug) => { const log = await getStructure(id, slug); return log && sectionsOf(log); },
  });
  /** What goes into a copy of this kind, before a file is read or converted. A hidden item is then no work at all, and no
   *  message about a file names it. `publishLibrary` does the same once more, so that nobody can forget it. */
  function forKind({ history }: CopyKind, { library, getLog }: Pick<PartOfLibrary, "library" | "getLog">, slugs?: string[]): { library: Library; getLog: LogLookup } {
    if (history !== "present") return { library, getLog };
    // A person who sends only this exhibit wants it to be seen, so "hidden from the public gallery" does not go along.
    const seen = slugs?.length === 1 ? { ...library, exhibits: library.exhibits.map(({ unlisted: _, ...e }) => e) } : library;
    return publicLibrary(seen, getLog);
  }
  // Publish the library into ANY Filesystem sink (a folder, a streaming zip target OR an eager
  // ZipFilesystem); returns the advisories. `extra` = one sink's own options, over the shared ones, made
  // from this write's own run.
  const publishInto = countsAsReader(async (fs: Filesystem, kind: CopyKind, slugs?: string[], extra: (run: Awaited<ReturnType<typeof tierRun>>) => Partial<PublishOptions> = () => ({})): Promise<SinkResult> => {
    const logs = await deps.loadAllLogs();
    const all = deps.buildFullLibrary(), isWhole = kind.history === "all" && (!slugs || all.exhibits.every((e) => slugs.includes(e.slug)));
    const copied = isWhole ? deps.copying?.() : undefined;
    const part = partOf(all, logs, slugs), shown = forKind(kind, part, slugs);
    const run = await tierRun(kind, shown.library);
    const own: PublishOptions = { ...publishOpts(run), ...structureOf(part), ...extra(run) };
    const [library, opts] = own.presentOnly ? [run.library, own] : forDisk(run.library, own); // a public copy has other names (ADR-0034)
    const result = await publishLibrary(fs, library, shown.getLog, opts);
    await assertLibraryStays(); // or images, notes and section history may be missing from it
    warnTier(run.rescaled(), result.unscaledSelectors);
    return { ...result, ...reportOf(run), ...(copied && result.missingAssets.length === 0 ? { copied } : {}) };
  });
  const reportOf = (run: Awaited<ReturnType<typeof tierRun>>) => ({ unplayable: run.unplayable(), tierFallbackReasons: run.tierFallbackReasons(), failedSteps: run.failedSteps(), placeDoubts: run.placeDoubts() });
  /** The originals, for a sink that carries them. One that cannot be read must not stop a save of all the
   *  other work, so it reads as absent here: the writer reports it, and leaves a copy that the sink has. */
  const carryOriginals = (run: Awaited<ReturnType<typeof tierRun>>): Partial<PublishOptions> => ({
    getOriginal: (slug, name) => run.getOriginal(slug, name).catch((e: unknown) => { console.warn("[save] an original could not be read", e); return null; }),
  });
  /** A save has no result screen, so it says here what it could not carry. */
  function tellMissingOriginals({ missingOriginals }: PublishResult): void {
    if (missingOriginals.length > 0) deps.tell(`Saved, but ${missingOriginalsText(missingOriginals)}`);
  }
  // Assemble the whole site into an in-memory ZipFilesystem (the EAGER path: the single-file export,
  // and the project zip on a browser with no save picker and no OPFS `createWritable`).
  // Ceiling-guarded (EAGER_ZIP_CEILING_BYTES) so a library that balloons past what a webview can hold
  // aborts early with an actionable error instead of OOMing (SCALE #2).
  async function buildZipFs(kind: CopyKind, slugs?: string[], originals = false): Promise<{ fs: ZipFilesystem; result: SinkResult }> {
    const fs = new ZipFilesystem({ maxUncompressedBytes: EAGER_ZIP_CEILING_BYTES });
    return { fs, result: await publishInto(fs, kind, slugs, (run) => (originals ? carryOriginals(run) : {})) };
  }
  // Save the library as a .archie.zip. All first-class platforms stream the whole tree in bounded
  // memory (SCALE #1 — media never accumulates): Chromium via the save picker, Tauri via the native
  // dialog + plugin-fs, Firefox/Safari via OPFS staging + disk-backed download. Only a browser with
  // none of those falls back to the size-guarded eager build. Returns whether a save happened + the
  // publish advisories.
  // `opts` comes from the dialog's working-copy chooser: a custom file name (the OS dialog remains the
  // final arbiter) and/or a subset of exhibits; absent = the current name, the whole library.
  const saveProjectZip = countsAsReader(async (kind: CopyKind, opts: ZipExportOpts = {}): Promise<{ saved: false } | { saved: true; name: string; at?: SavedAt; result: SinkResult }> => {
    const name = opts.name?.trim() || deps.currentZipName();
    if (supportsStreamingZipSave()) {
      const target = await openStreamingZipSave(name); // picker; null = dismissed. First: it needs the click
      if (!target) return { saved: false };
      try {
        const originals = opts.originals ? await originalsFit(opts.slugs) : false;
        if (originals === null || !(await largeFileOk(opts.slugs, originals))) { await target.abort(); return { saved: false }; }
        const result = await publishInto(target.fs, kind, opts.slugs, (run) => (originals ? carryOriginals(run) : {})); // writes straight to disk, media released as it goes
        await target.finish(); // central directory + close the handle
        result.copied?.();
        return { saved: true, name: target.name, ...(target.at ? { at: target.at } : {}), result }; // target.name = what the picker actually chose
      } catch (e) {
        await target.abort(); // discard the partial file (never throws)
        if ((e as Error)?.name === "AbortError") return { saved: false }; // handle revoked mid-write
        throw e;
      }
    }
    // Eager fallback (no save picker and no OPFS `createWritable`): size-guard BEFORE assembly, then build + save.
    const originals = opts.originals ? await originalsFit(opts.slugs) : false;
    if (originals === null || !(await zipSizeOk(opts.slugs, originals))) return { saved: false };
    const { fs, result } = await buildZipFs(kind, opts.slugs, originals);
    const res = await saveZipToDisk(fs, name);
    result.copied?.();
    return { saved: true, name: res.name, result };
  });
  /** Report what the copy lacks, and say where it is. */
  function told(zip: Awaited<ReturnType<typeof saveProjectZip>>): { at?: SavedAt } | null {
    if (!zip.saved) return null;
    report(zip.result);
    return zip.at ? { at: zip.at } : {};
  }
  // The binding store's folder writer (Save + autosave), always at full quality. Takes the Filesystem
  // seam directly (FSA or Tauri), so the caller owns capability selection (folder-backend). It leaves the
  // reader out: this is the author's working copy, and 959 KB per full write buys nothing there.
  // Removals apply to full writes too (a full republish never prunes). loadAllLogs stays whole-library:
  // the intra-Library link index (publishLibrary) validates cross-exhibit archie: cites against EVERY log.
  //
  // `plan.reuse` never narrows WHICH exhibits are written, only which images. An exhibit can be stale for
  // a reason its own edits do not show: a cite into an exhibit that was deleted. All JSON and HTML is cheap
  // to make, so all of it is made again, and what the folder does not have yet is written. An address change alters the
  // images' URLs, so that write is full. See docs/spikes/spike-0002-incremental-folder-autosave.md.
  let fullWrites = 0;
  async function writeToFolder(fs: Filesystem, plan: FolderWritePlan = {}): Promise<SinkResult & { receipt: FolderReceipt | null }> {
    const { reuse, ...removals } = plan;
    const base = baseFor();
    const matches = reuse !== undefined && reuse.receipt.base === base
      && reuse.receipt.marker === await readFolderMarker(fs) && reuse.receipt.fullWrites === fullWrites;
    // Counted before the write: a full write that fails part-way has already changed the folder.
    if (!matches) fullWrites++;
    const begun = fullWrites;
    const result = await publishInto(fs, OWN_COPY, undefined, (run) => ({
      ...removals, ...carryOriginals(run), ...siteTiles(run), baseUrl: base, libraryMark: libraryMark(),
      ...(matches ? { incremental: { exhibits: new Set(run.library.exhibits.map((e) => e.slug)), reassets: new Set(reuse.reassets) } } : {}),
    }));
    tellMissingOriginals(result);
    const marker = await readFolderMarker(fs);
    // Not `missingOriginals`: the folder keeps the one it has, and the next Save tries again. A full write at
    // every autosave would not help.
    const whole = result.missingAssets.length === 0 && result.danglingRefs.length === 0 && result.failedSteps === 0;
    return { ...result, receipt: whole && marker !== null ? { base, fullWrites: begun, marker } : null };
  }
  /** Save the library as .archie.zip, at full quality. False = the user declined/cancelled. Streams to
   *  disk in bounded memory wherever `supportsStreamingZipSave()` is true; else the size-guarded eager path.
   *  `opts` = the save surfaces' custom name / exhibit subset (ZipExportFields); absent = bound name,
   *  whole library. */
  async function downloadProjectZip(opts?: ZipExportOpts): Promise<boolean> {
    const zip = await saveProjectZip(OWN_COPY, { ...opts, originals: true });
    if (zip.saved) tellMissingOriginals(zip.result);
    return zip.saved;
  }

  /** The same, for a person who goes back to it one day: nothing is linked to it. Resolves to its name, or null: they said no. */
  async function saveCopy(name: string): Promise<string | null> {
    const zip = await saveProjectZip(OWN_COPY, { name, originals: true });
    return zip.saved ? zip.name : null;
  }

  const partSlugs = (): string[] | undefined => (s.ticked !== null ? s.ticked : s.only === null ? undefined : [s.only]);
  /** The exhibit that a file is suggested for, by the id that a new address does not change. "" is the library. */
  const fileFrom = (exhibits: readonly { id: string; slug: string }[]): string => exhibits.find((e) => e.slug === s.only)?.id ?? "";
  /** The files of the whole library, from the last look at them. */
  let walked: ProbedFile[] | null = null, weighings = 0, walkAgain = false, measuring: Promise<ArchiveProbe | null> | null = null;
  /** What the chosen copy weighs, which destinations it fits, and which quality to begin with. */
  async function weigh(): Promise<ArchiveProbe | null> {
    const now = ++weighings, slugs = partSlugs(), files = walked?.filter((f) => !slugs || slugs.some((slug) => f.relativePath.startsWith(`${slug}/`)));
    if (!files) return null;
    // The video profile THIS machine resolved (Archie-7e6f): a reachable transcode lets the
    // probe's web tier quote the honest `bitrate × duration` figure instead of full size, and an
    // unreachable one is exactly when the surface must say why. Same memoised probe the publish
    // projection uses, so the estimate and the encoder can never disagree about the platform.
    const caps = await capsForVideoIn(files);
    const videoTarget = caps && pickTarget(caps);
    const probe = probeArchive(files, {
      // `folderSinkSupported()` is the ONE definition of "can this platform write a folder"
      // (`folder-backend.ts`) — read here rather than re-derived, so the greyed folder and
      // object-storage rows carry the same answer the sink itself would give. Firefox/Safari get
      // `false` and both rows come back unavailable WITH their reason (Archie-c85f / Archie-c367).
      capabilities: { folderSink: folderSinkSupported() },
      exhibitCount: Math.max(1, libraryForZip(partSlugs()).exhibits.length),
      videoTarget,
      imageType: await webImageType(),
    });
    if (now !== weighings) return s.probe; // another choice since
    s.probe = probe;
    // The honest measure-and-tell (H4), wired to its production caller: when no transcode is
    // reachable the web-tier figure the probe just quoted is the full-size over-estimate, so the
    // surface quotes what a conversion WOULD cost and both ways out, in the author's numbers.
    // `bytes` is the archival tier's video tally — the originals, whatever the web tier modelled.
    s.videoTell = !caps || videoTarget
      ? ""
      : videoTierTell(
          {
            count: probe.folder.video,
            bytes: probe.tiers.archival.bytesByMedia.video,
            durationSec: probe.sample.videoSeconds,
          },
          unavailableReason(caps),
        );
    return probe;
  }

  /** What the author has to know before any copy for visitors, whichever way it goes. The window is modal, so what is
   *  true when it opens is true when the copy is made. */
  let looks = 0;
  /** What the window was about before it was opened again. */
  let before: { only: string | null; about: string | null } = { only: null, about: null };
  async function lookAhead(): Promise<ToKnow> {
    const logs = await deps.loadAllLogs();
    const { library, getLog, sectionsOf, links } = partOf(deps.buildFullLibrary(), logs, partSlugs()), shown = publicLibrary(library, getLog), names = hiddenFileNames(library.exhibits);
    const sections = new Map<string, SectionLog>();
    for (const { id, slug } of shown.library.exhibits) sections.set(id, sectionsOf(await getStructure(id, slug) ?? []));
    return { hidden: shown.hidden, named: library.exhibits.flatMap((e) => namedAfterHidden(e, names) ?? []), same: [], twoVersions: undecidedFinding(shown.library, shown.getLog, (id) => sections.get(id) ?? []), left: links, names: [...new Set(shown.library.exhibits.flatMap(({ id }) => presentLog(shown.getLog(id), sections.get(id) ?? null, () => true).flatMap((note) => signerOf(note) ?? [])))], unseen: partSlugs()?.length !== 1 && library.exhibits.length > 0 && library.exhibits.every((e) => e.unlisted) ? library.exhibits.map(({ slug, title }) => ({ slug, title })) : [], elsewhere: elsewhereIn(shown.library.exhibits) };
  }

  function look(): void {
    const now = ++looks;
    void lookAhead().then(async (found) => {
      if (now !== looks) return;
      s.toKnow = found;
      if (found.hidden.items.length === 0) return;
      const same = await shownToo(libraryForZip(partSlugs()).exhibits); // it opens files, so the rest does not wait for it
      if (now === looks) s.toKnow = { ...found, same };
    }).catch((e: unknown) => console.error("Publish: what the author has to know before a copy could not be found", e));
  }

  return {
    // — reactive chrome state —
    /** What the author has to know before a copy is made. Null until it is known. */
    get toKnow(): ToKnow | null { return s.toKnow; },
    get open(): boolean { return s.open; },
    /** A copy, a preview or a publish that has not ended can still read any media that the library had when it began. */
    get readsMedia(): boolean { return readers > 0; },
    /** Which half the entry point asked for — the surface opens on the export menu for "export" and
     *  on the home card / setup flow for "publish". Read on OPEN only; the surface navigates freely
     *  afterwards. */
    get intent(): PublishIntent { return s.intent; },
    get brokenLinks(): BrokenLink[] { return s.brokenLinks; },
    get incompleteCanvases(): IncompleteCanvas[] { return s.incompleteCanvases; },
    get corruptLogs(): CorruptLogFinding[] { return s.corruptLogs; },
    get preflight(): PreflightFinding[] { return s.preflight; },
    /** Does the preflight refuse this publish? The dialog's gate — one call, one definition. */
    get publishBlocked(): boolean { return blocksPublish(s.preflight); },
    get missingAssets(): MissingAsset[] { return s.missingAssets; },
    /** Originals that the last shared copy was asked to carry, and could not. */
    get missingOriginals(): MissingAsset[] { return s.missingOriginals; },
    /** Exhibits that are gone from the library, and whose folders are still in the site folder just written. */
    get leftExhibits(): LeftExhibit[] { return s.leftExhibits; },
    /** Exhibits and files that the last copy does not have, because the folder has something else with that name. */
    get taken(): LeftExhibit[] { return s.taken; },
    get inTheWay(): string[] { return s.inTheWay; },
    get changed(): string[] { return s.changed; },
    get olderSite(): string | null { return s.olderSite; },
    /** The chosen folder, when it has another website with the same items. */
    get likeSites() { return s.likeSites; },
    /** Files in Archie's own directories that stay, because nothing proves that Archie made them. */
    get unproven(): string[] { return s.unproven; },
    /** Files of the last publish or export that may still say where they were taken: damaged, or of a kind
     *  that Archie cannot clean. */
    get placeDoubts(): PlaceDoubt[] { return s.placeDoubts; },
    /** Objects the LAST projection published at smaller pixel dimensions than they were authored at
     *  (web tier only). INFORMATIONAL since Archie-4b0a's selector rescale: the notes on these objects
     *  moved with the image, so this reports what the artifact IS, not what is wrong with it. The
     *  correctness residue is `unscaledSelectors`. */
    get tierRescaled(): TierRescale[] { return s.tierRescaled; },
    /** Selectors the LAST projection could NOT rescale exactly and therefore shipped in the authored
     *  pixel space — an imported `<path>`, or an SVG carrying a `transform`. Non-empty means those
     *  specific notes land in the wrong place on a re-encoded object; everything else is correct. */
    get unscaledSelectors(): UnscaledSelector[] { return s.unscaledSelectors; },
    /** Assets the LAST projection shipped at archival bytes despite a web-tier decision (no encoder,
     *  or an encode that threw). Non-zero = the tier under-delivered; the site is bigger than the
     *  estimate the probe gave. */
    get tierFallbacks(): number { return s.tierFallbacks; },
    /** Files the last publish or export shipped at full size, by cause. Set by every sink before it
     *  resolves, because the result screen reads it then. A preview or an autosave leaves it alone. */
    get tierFallbackReasons(): TierFallbacks { return s.tierFallbackReasons; },
    /** The titles of films in the last publish or export that no browser plays. */
    get unplayable(): string[] { return s.unplayable; },
    /** The tier the next projection will run at — one read for the surface, so it can never disagree
     *  with what the engine resolves. */
    get tier(): QualityTier { return chosenTier(); },
    /** The author's quality choice (Archie-c367). Every copy for the public reads it, so this one call
     *  re-tiers the folder, the single file, the preview and GitHub alike. A working copy and a deposit never do; the projection cache is keyed on
     *  the tier, so the next publish re-projects rather than shipping the old bytes. A save never reads it. */
    setTier(t: QualityTier) { s.tier = t; },
    /** The library on the screen changed: let go of the converted files that are no longer in it. */
    libraryChanged(meta: LibraryMeta): void { for (const store of [convertedVideos, convertedPhotos]) store.keepOnly(openLibraryId(), meta.exhibits); },
    /** The last archive probe, or null before one has run. */
    get probe(): ArchiveProbe | null { return s.probe; },
    /** How far the copy that is being made has come; null when none is, or when only its last files are left. */
    get building(): { done: number; total: number } | null { return s.building; },
    /** The honest measure-and-tell for THIS platform (H4): non-empty exactly when the library has
     *  video and no transcode is reachable — what a conversion would cost, and both ways out. */
    get videoTell(): string { return s.videoTell; },
    /** True while an inventory pass is walking the library's assets. */
    get probing(): boolean { return s.probing; },
    /**
     * Probe the OPEN LIBRARY: what it weighs, which destinations it fits, and which (destination, tier)
     * pair to pre-select (Archie-7280 / Archie-c367).
     *
     * The expensive half is the inventory — one OPFS stat per stored asset — so it runs chunked with a
     * yield between chunks (`archive-inventory.ts`) and reports progress. `probeArchive` itself is
     * arithmetic and runs in one go.
     *
     * A second call while one is in flight does not start a second walk beside it. It gets the answer of the one that
     * runs, which goes through the library once more first: an import can have ended meanwhile.
     */
    probeLibrary(onProgress?: (done: number, total: number) => void): Promise<ArchiveProbe | null> {
      if (measuring) { walkAgain = true; return measuring; }
      s.probing = true;
      const walk = async () => {
        let probe: ArchiveProbe | null;
        do {
          walkAgain = false;
          // For the ways out to visitors, which hold nothing of a hidden item.
          const exhibits = libraryForZip().exhibits.map((e) => ({ ...e, objects: e.objects.filter((o) => !o.hidden) }));
          walked = await libraryInventory(exhibits, onProgress);
          probe = await weigh();
        } while (walkAgain);
        return probe;
      };
      return measuring = walk().finally(() => { measuring = null; s.probing = false; });
    },
    /**
     * "Deposit a copy" (Archie-039e): the same published bytes arranged as a BagIt bag — payload under
     * `data/`, a SHA-256 for every file, and the `bag-info.txt` a repository's ingest workflow reads.
     *
     * EAGER, not streamed, and that is structural rather than lazy: `writeBag` re-reads two files it
     * just wrote (the fixity manifest and `archie.json`) in order to hash them, and a streaming zip
     * target is write-only. So it builds in memory under the same ceiling the eager zip path uses, with
     * the same size guard in front of it.
     *
     * Returns whether a save happened — a cancelled picker or a declined guard is not a deposit.
     */
    depositBag: countsAsReader(async (opts: ZipExportOpts = {}): Promise<{ saved: boolean; name?: string; oxum?: string; payloadFiles?: number }> => {
      if (!(await zipSizeOk(opts.slugs))) return { saved: false };
      await deps.flushExhibit();
      const logs = await deps.loadAllLogs();
      // `writeBag` takes hidden items out itself, with their part of the history. This spares the work on their files.
      const part = partOf(deps.buildFullLibrary(), logs, opts.slugs), { library, getLog } = part;
      const run = await tierRun(WHOLE_COPY, publicLibrary(library, getLog).library);
      const fs = new ZipFilesystem({ maxUncompressedBytes: EAGER_ZIP_CEILING_BYTES });
      const result = await writeBag(fs, library, getLog, { ...publishOpts(run), ...structureOf(part), ...siteTiles(run) }, {
        // RFC 8493 §2.2.2 wants YYYY-MM-DD. Injected here rather than defaulted inside `bag.ts` so the
        // bag's bytes stay a pure function of the library in tests; product code is the one place that
        // is allowed to read the clock.
        baggingDate: new Date().toISOString().slice(0, 10),
      });
      warnTier(run.rescaled(), result.unscaledSelectors);
      const base = (opts.name?.trim() || deps.currentZipName()).replace(/\.archie\.zip$/, "") || "library";
      const name = await saveBagZip(fs.toZip(), `${base}-bag`);
      if (name === null) return { saved: false };
      report({ ...result, ...reportOf(run) });
      return { saved: true, name, oxum: result.oxum, payloadFiles: result.payloadFiles };
    }),
    /** `slug`: the exhibit that the window was opened from. A copy to export is then of that one, until the person
     *  chooses the whole library. A website has no such choice: one exhibit would take the others off it. */
    openMenu(intent: PublishIntent = "publish", slug: string | null = null) {
      s.intent = intent;
      before = { only: s.only, about: s.about };
      const { exhibits } = deps.buildFullLibrary(); // without the examples; and the only exhibit is the library
      s.about = exhibits.length > 1 && exhibits.some((e) => e.slug === slug) ? slug : null;
      s.only = intent === "export" ? s.about : null;
      s.ticked = null;
      s.toKnow = null;
      look();
      // The library may have changed since a finding blocked a publish. Keeping it would hold the button off
      // with no way to check again; the next publish finds it again if it is still true.
      s.preflight = s.preflight.filter((f) => f.severity !== "block");
      s.open = true;
    },
    close() { s.open = false; },
    /** Back to the window as it was left. */
    reopen() { before = { only: s.only, about: s.about }; s.open = true; },
    /** The window goes on with the copy it was closed on, so that copy's exhibit counts, and not the page it was opened from. */
    resume() {
      const here = deps.buildFullLibrary().exhibits, still = (slug: string | null) => (here.some((e) => e.slug === slug) ? slug : null);
      s.only = still(before.only);
      s.about = still(before.about);
      s.ticked = null;
      look();
    },
    /** The exhibit that Export makes a copy of. Null: the whole library. */
    get only(): string | null { return s.only; },
    get about(): string | null { return s.about; },
    /** Choose it. What the author has to know and the sizes follow. */
    async choosePart(slug: string | null): Promise<ArchiveProbe | null> {
      s.only = slug;
      s.ticked = null;
      s.toKnow = null;
      look();
      return weigh();
    },
    /** The exhibits that are ticked in the window of a file (undefined: all). Null: back to the choice before it. What the
     *  author has to know stays on screen until the new answer is there. */
    async tick(slugs: string[] | undefined | null): Promise<ArchiveProbe | null> {
      s.ticked = slugs;
      look();
      return weigh();
    },
    /** What is ticked when the window of the file for visitors opens, if the last file had something else. */
    get lastForVisitors(): string[] | null {
      const { exhibits } = deps.buildFullLibrary(), ids = lastVisitorsFile(openLibrarySiteId(), fileFrom(exhibits));
      const there = exhibits.filter((e) => ids?.includes(e.id)).map((e) => e.slug);
      return there.length > 0 ? there : null;
    },
    /** Something was changed from inside the window. */
    lookAgain: look,

    /**
     * The published tree, in memory, for an in-Studio preview (archie-ux Q-6) — handed straight to
     * `<archie-viewer>`'s `openLibraryFs`, never serialized. Files that stay as they are, stay on the disk. It has no tiles: see `siteTiles`.
     *
     * Reuses `projectSite` rather than `buildZipFs` for three reasons: it is the SAME
     * projection the GH-Pages deploy pushes (so a preview is evidence about what readers actually
     * get, not a second rendering path), it skips deflate entirely, and it stays clear of the eager
     * zip path's ~2× memory peak (see the LARGE-MEDIA note at the top of this file) and its
     * EAGER_ZIP_CEILING_BYTES abort — neither of which a preview has any reason to pay.
     *
     * `first`: the exhibit that it opens with. The media of the others are made when the reader goes there.
     *
     * No web address (`""`, as for a library that was never published): an image whose bytes are gone would
     * otherwise load from the site that is online now, and the preview would hide what the next publish breaks.
     */
    previewTree: (first: string | null = null) => projectSite(chosenTier(), "", false, first),

    /**
     * The SELF-CONTAINED export (archie-linkability Q-3): one .html file holding the viewer and the
     * library, openable by double-click with no server, no hosted Archie, and no network.
     *
     * Unlike `previewTree` this deliberately DOES take the zip path — `.archie.zip` is the portable
     * format the element's `openFile` already reads, and an export is a heavyweight, explicitly-
     * requested action where the eager path's cost is the same one `download` already pays. The size
     * guard runs first for exactly that reason, and it is stricter here: base64 inflates the payload
     * by ~33%, so the same library costs more as an export than as a zip.
     *
     * The bundle is fetched with a DYNAMIC import so ~900KB of viewer source does not land in
     * Studio's startup chunk — Vite splits it into its own chunk, loaded the first time an author
     * exports. `?raw` because the text is data here, not code this app runs.
     *
     * Returns `too-large` with the size when this copy is at or over SINGLE_FILE_MAX_BYTES, or at or over
     * SINGLE_FILE_MAX_OPEN_BYTES when it is unpacked; the caller must tell the author.
     */
    exportSelfContained: countsAsReader(async (opts?: ZipExportOpts): Promise<SelfContainedResult> => {
      // HARD cap, not a confirm — see SINGLE_FILE_MAX_BYTES.
      const kind = publicCopy(), tier = chosenTier();
      const tooLarge = async (bytes: number, opened = false): Promise<SelfContainedResult> => {
        const web = tier === "archival" ? await webBytes(opts?.slugs) : null, oneFits = await qualityOfOne(tier, opts?.slugs);
        return {
          ok: false, reason: "too-large", mb: mbOver(bytes, opened ? SINGLE_FILE_MAX_OPEN_BYTES : SINGLE_FILE_MAX_BYTES), tier,
          ...(opened ? { opened: true } : {}), ...(web === null ? {} : { web: { mb: mbOver(web, SINGLE_FILE_MAX_BYTES), fits: willFit(web) } }),
          ...(oneFits ? { oneFits } : {}), ...(opts?.slugs?.length === 1 ? { ofExhibit: true } : {}),
        };
      };
      const stored = await estimateLibraryBytes(opts?.slugs, false, true);
      // Without a build when the answer is certain, because a conversion of a very large library takes minutes. Below
      // that only the copy itself tells its size: a WAV gets smaller in it, and a file can lose its private data.
      if (stored >= SINGLE_FILE_MAX_OPEN_BYTES) {
        const packs = storedOnly(opts?.slugs, true).some((ex) => ex.objects.some((o) => !isPrecompressed(o.source)));
        if (tier === "archival") return tooLarge(stored, packs);
        // This estimate can be wrong, but not by half.
        const web = await webBytes(opts?.slugs);
        if (web >= 2 * SINGLE_FILE_MAX_BYTES) return tooLarge(web, packs);
      }
      const [{ buildSingleFileHtml }, bundle, fonts, { fs, result }] = await Promise.all([
        neededPart(import("./single-file-export.js")),
        oneFileReader(),
        inlineFonts(),
        buildZipFs(kind, opts?.slugs),
      ]);
      const libraryBytes = fs.toZip();
      if (libraryBytes.byteLength >= SINGLE_FILE_MAX_BYTES) return tooLarge(libraryBytes.byteLength);
      const opened = await bytesUnder(await fs.root());
      if (opened >= SINGLE_FILE_MAX_OPEN_BYTES) return tooLarge(opened, true);
      const html = buildSingleFileHtml({
        bundle,
        fonts,
        libraryBytes,
        title: titleFor(opts?.slugs),
      });
      const saved = await downloadHtml(html, (opts?.name ?? deps.currentZipName()).replace(/\.archie\.zip$/, "") || "library");
      if (saved === null) return { ok: false, reason: "dismissed" };
      report(result);
      return { ok: true, ...saved };
    }),

    /** Save the library into the bound folder (FSA or Tauri), at full quality. The `receipt` is null when
     *  the tree has something to repair, so the next write must be full. */
    writeToFolder,
    downloadProjectZip,
    saveCopy,
    /** The Publish-dialog zip download (SCALE #1: streams in bounded memory wherever
     *  `supportsStreamingZipSave()` is true). Null: no save HAPPENED — done-download must not claim a save the user
     *  cancelled. */
    async download(opts?: ZipExportOpts): Promise<{ at?: SavedAt } | null> {
      return told(await saveProjectZip(WHOLE_COPY, opts));
    },
    /** The zip for visitors: what a website has, in one file, for the reader on a page or behind a link (recipe 02).
     *  Returns as `download` does. */
    async downloadForVisitors({ name, slugs }: Omit<ZipExportOpts, "originals"> = {}): Promise<{ at?: SavedAt } | null> {
      const { exhibits } = deps.buildFullLibrary(), from = s.only; // before the save, in which another library can be opened
      const library = openLibrarySiteId(), key = fileFrom(exhibits), sent = exhibits.filter((e) => !slugs || slugs.includes(e.slug));
      const saved = told(await saveProjectZip(publicCopy(), { ...(name ? { name } : {}), ...(slugs ? { slugs } : {}) }));
      const asItBegins = from === null ? sent.length === exhibits.length : sent.length === 1 && sent[0]!.slug === from;
      if (saved) rememberVisitorsFile(library, key, asItBegins ? null : sent.map((e) => e.id));
      return saved;
    },
    /** GH publish (onProgress reports upload/commit/Pages).
     *
     *  The destination is knowable BEFORE the tree is projected — `pagesUrlFor` is a pure function of
     *  owner+repo — so the base is derived here and handed to the projection, exactly as the desktop
     *  deploy already does (`deploy-flows.svelte.ts` computes the same URL before it stages). Without
     *  this the push shipped whatever `openPublish` had cached before the author typed a repo name.
     *  (Archie-19c5 / Archie-3504.) */
    publish: countsAsReader(async (target: GitHubTarget, onProgress?: (p: PublishProgress) => void) => {
      const library = openLibrarySiteId(); // another library can be opened before the push ends
      const result = await publishToGitHub(await collectSiteFiles(pagesUrlFor(target.owner, target.repo)), target, onProgress);
      rememberTokenRepo(library, target);
      return result;
    }),
    /** What a publish of this library takes away from a place on GitHub. It only reads. */
    async whatGoes(target: GitHubTarget): Promise<Going> {
      const { exhibits } = deps.buildFullLibrary(); // with the hidden items: an earlier version can have their originals too
      const { entries, ...found } = await whatPublishRemoves(target, exhibits.map((e) => e.slug));
      return { ...found, entries: entries.map(({ original, ...entry }) => {
        const of = original && exhibits.find((e) => entry.name.startsWith(`${e.slug}/`));
        // Without one here, the site can have the only copy: then the folder is named as it is.
        return of && of.objects.some((o) => o.originalName !== undefined) ? { ...entry, originalsOf: of.title } : entry;
      }) };
    },
    /** The projected static-site tree for the desktop one-motion deploy (Task 13). The SAME projection
     *  (media tiling / baked thumbnails) every other sink uses — deploy-flows flattens it into one git
     *  pack, so it never has to duplicate the browser-only tiling closures. Flushes the current exhibit
     *  first (parity with `localPublishFolder`) so the pushed tree is current. Rejects, before the deploy
     *  stages a file or creates a repository, when the preflight blocks. */
    async projectSiteFs(baseUrl?: string): Promise<Filesystem> {
      await deps.flushExhibit();
      // `baseUrl` is the deploy path's known destination (pagesUrlFor, before staging). Absent for
      // every other caller, which then resolves through `publishBase()`.
      reportingRuns++;
      return assertPublishable(await projectSite(chosenTier(), baseUrl, true));
    },
    /** Entering the GitHub wizard step from the destination chooser (Archie-1921 — one merged surface
     *  now, so this no longer flips its own open flag). It does not wait for the site projection: the
     *  caller shows the wizard right away, and the projection runs in the background, filling in
     *  `brokenLinks`/`incompleteCanvases` reactively once it lands. It asks nothing about the size: the
     *  screen before this one states the size and the upload time. */
    openPublish(): void {
      s.brokenLinks = [];
      s.incompleteCanvases = [];
      s.corruptLogs = [];
      s.missingAssets = [];
      s.placeDoubts = [];
      s.tierRescaled = [];
      s.unscaledSelectors = [];
      s.tierFallbacks = 0;
      s.tierFallbackReasons = {};
      s.unplayable = [];
      s.preflight = [];
      const run = ++reportingRuns;
      // The repo that the form is filled with, so that the push finds this tree ready. The author can still
      // type another one, or change the tier: see `collectSiteFiles`.
      const repo = tokenRepo(openLibrarySiteId());
      const base = repo ? pagesUrlFor(repo.owner, repo.repo) : baseFor();
      const tier = chosenTier();
      const early = projectSite(tier, base, true);
      cachedSite = { base, tier, library: libraryNow(), projected: early };
      void early.then((projected) => {
        if (run !== reportingRuns) return;
        const { fs, ...advisories } = projected;
        Object.assign(s, advisories);
        // Preflight walks the BUILT tree, so it can only run once the projection lands — same
        // reactive fill-in as the advisories above (the wizard is already on screen by then).
        void runPreflight(fs).then((p) => { if (run === reportingRuns) s.preflight = p; });
      }).catch((e) => {
        // collectSiteFiles() re-projects at actual publish time, so this is a lost early tree, not a lost
        // publish. Log rather than swallow silently (no caller waits for this promise).
        console.error("Publish: background site projection failed", e);
      });
    },
    /** Local flow: pick a folder + write the published tree; returns the folder name (null = cancelled).
     *  `onlike`: ask about a website that can be an earlier one of this library. `leavingHome`: this folder takes the place of the library's site, so its ids must not name that site. `address`: where the person will put it, or "". */
    async localPublishFolder({ leavingHome = false, onlike, slugs, address }: { address?: string; slugs?: string[] | undefined; leavingHome?: boolean; onlike?: (sites: readonly LikeSite[], chosen: string) => ReturnType<AskLike> } = {}): Promise<string | null> {
      await deps.flushExhibit(); // flush current edits so the published tree is current
      const chosen = await pickFolderBinding();
      if (!chosen) return null;
      // A linked folder gets every earlier version back with the next save, which would put them on the website.
      if (await deps.isLinkedFolder(chosen.key)) throw new Error(`Nothing was written. “${chosen.name}” is the folder where Archie saves your library. Choose another folder for the website.`);
      const fb = await placeIn(chosen, { ...libraryForZip(slugs), title: titleFor(slugs) }, slugs ? "part" : "site", onlike && ((sites) => onlike(sites, chosen.name)));
      if (!fb) return null;
      report(await publishInto(fb.fs, publicCopy(), slugs, (run) => ({ ...siteOpts, libraryMark: libraryMark(), publishedAt: new Date().toISOString(), ...siteTiles(run), ...(address !== undefined ? { baseUrl: address } : leavingHome || slugs ? { baseUrl: "" } : {}) })));
      s.olderSite = fb.older ?? null;
      s.likeSites = (fb.like ?? []).map((site) => ({ site, chosen: chosen.name }));
      return fb.inside === undefined ? fb.name : `${fb.inside}/${fb.name}`;
    },
  };
}
