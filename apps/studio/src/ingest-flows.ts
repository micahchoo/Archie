// Object / library ingest flows (the DOMINO cut out of App.svelte). The five object-add paths (file
// import, URL add, AV import, map add, folder/manifest exhibit creation) plus the bulk-note imports
// (CSV / WADM) and the destructive library-replace (open-zip / open-folder). The PURE planners already
// live in folder-import.ts / iiif-import.ts / csv-import.ts / wadm-import.ts; this is the effectful glue
// that wires a planner to the live session + OPFS store. Factored as a `create*(ctx)` factory (cf.
// publish-flows.svelte.ts / binding-store.svelte.ts): every component-scope dependency arrives through
// an explicit IngestContext — store handles, reactive getters, and state setters — so nothing closes
// over App's module scope. App constructs the context once and spreads the returned flows.
import {
  AnnotationSession, loadLibrary, openArchieLibrary, libraryToWorking, mintObjectId,
  mediaTypeFromSource, readExifOrientation, isOrientationNoop, orientationTransform, MAX_MASTER_DIM, THUMB_PREFIX,
  readExifCaptureDate, mapLimit, writeStructure,
  type Filesystem, type FsDirectory,
  type ClientId, type XyzTileSource, type W3CTextualBody,
  type WorkingObjectMeta as ObjectMeta,
  NotAnArchieLibraryError,
} from "@render/core";
// Worker-backed bakes (perf 2026-07-24): identical semantics to bake.ts, off the UI thread. In an
// environment without Worker/OffscreenCanvas (the vitest run) each one delegates straight back to
// bake.ts, so `vi.mock("./bake.js")` still intercepts the image path transitively.
import { bakeDisplayMasterAsync, downscaleIfNeededAsync, bakeThumbnailAsync } from "./bake-async.js";
import { headerEdge } from "./image-size.js";
import { isTiffMime, transcodeTiff } from "./tiff-transcode.js";
import { probeAvFile } from "./av-probe.js";
import {
  saveAssetFile, saveOriginalFile, saveThumbFile, copyMediaFrom, exhibitDir, migrateLibraryDir, readLibraryText, writeLibraryText,
  ASSET_PREFIX, type ExhibitMeta, type LibraryMeta, type ObjectProvenance,
} from "./store.js";
import { openLibraryId } from "./open-library.js";
import { removeOldLibraries, stageLibrary, type StagedLibrary } from "./library-swap.js";
import { libraryIsStored, unparkLibrary } from "./parked-library.js";
import { readIncomingStructure } from "./structure-import.js";
import { inferredMime, planFolderImportGroups } from "./folder-import.js";
import { manifestToExhibit, ManifestImportError, classifyIiifDocument, labelToString, leftOutNote, type LeftOut, type ManifestPlan } from "./iiif-import.js";
import { traverseCollection, urlSegment, type DiscoveredManifest, type TraverseResult } from "./collection-import.js";
import type { CsvColumnMapping, CsvPendingNote } from "./csv-import.js";
import { planWadmImport } from "./wadm-import.js";
import { createImportRunTracker, type ImportTone, type IngestStatus } from "./ingest-activity.js";
import { collabBreakdown, collabSummaryText } from "./collab.js";
import { recordImportFreshness } from "./import-freshness.js";
import { LOCAL_TEXT_IMPORT_MAX_BYTES } from "./import-limits.js";
import { rectSel } from "./seed-data.js";
import { assertMayPersist, enqueueSave, FOLDER_QUEUE, holdSaves } from "./save-queue.svelte.js";
import { reportStorageFailure, reportStorageOk, requestPersistence } from "./storage-quota.svelte.js";
import type { LibraryStore } from "./library-meta.svelte.js";
import type { UndoWire } from "./undo-wire.js";

type LoadedLibrary = Awaited<ReturnType<typeof loadLibrary>>;

const LARGE_MEDIA_BYTES = 100 * 1024 * 1024; // ~100 MB — above this, suggest linking by URL (never blocks)
// Image-size probes in flight at once when adding a folder's links, on the web. The links share one
// server, so this matches the manifest previews' width (HYDRATION_CONCURRENCY, create-exhibit-dialog.ts).
const LINK_PROBE_CONCURRENCY = 4;
/** Photos of one import that are read and decoded at once: the one that is stored now, and the next. Two give about
 *  three quarters of what four give, and each decoded photo takes four bytes of memory for each pixel. */
const PHOTOS_AT_ONCE = 2;
/** A photo with a longer side than this, or of unknown size, is not decoded before its turn. A 200-megapixel photo
 *  takes about 800 MB while it is decoded, and two of them at once ended a browser that had 2 GB. */
const DECODE_AHEAD_MAX_EDGE = 9000;
/** Above the usual 0.92: a publish at full quality cuts a photo over 4096 px into tiles, which encodes it once more. */
const TURNED_QUALITY = 0.95;
const THUMB_DIM = 640; // grid/overview thumbnail longest-edge px — covers retina plates, tiny vs the master

// A remote IIIF manifest is JSON, not media — even a huge institutional collection's manifest runs a
// few MB. 32 MB is generous headroom; above it something is wrong (or hostile) rather than merely big.
// Distinct from @render/core's SRC_MAX_BYTES (the untrusted-.archie.zip byte cap), which caps a DIFFERENT
// trust boundary — this one guards an arbitrary-JSON fetch that had NO cap at all (tend Issue 7,
// docs/state/NEGSPACE.md row 5). Exported so folder-listing.ts's preview fetch enforces the SAME cap —
// one definition, not a second copy that could drift.
export const IIIF_MANIFEST_MAX_BYTES = 32 * 1024 * 1024;

// The fetch + double-cap + parse CORE, shared by the single-manifest head (fetchManifestPlan), the
// collection preview (fetchCollectionPreview), create-exhibit-dialog.ts's previewManifest, and
// the traversal's per-sub-collection fetch (Archie-656a, PLAN §5). ONE definition of the
// IIIF_MANIFEST_MAX_BYTES discipline (declared content-length THEN actual byteLength,
// mirroring @render/core's fetchArchieLibraryBytes) so a manifest fetch, a collection doc, and a
// background hydration fetch can never drift on the cap — the same "one fetch head" contract the
// untrusted-archive-open seam enforces. Throws a TYPED error the caller maps to voice: fetchManifestPlan
// re-derives its exact pre-656a alert copy, and traverseCollection turns a throw into a counted
// `fetch-failed` skip carrying the message. Honors an AbortSignal so a paste-time preview is abortable.
class IiifHttpError extends Error { constructor(readonly status: number) { super(`HTTP ${status}`); } }
export class IiifTooLargeError extends Error {}
export async function fetchJsonCapped(url: string, signal?: AbortSignal): Promise<unknown> {
  const resp = await fetch(url, signal ? { signal } : {});
  if (!resp.ok) throw new IiifHttpError(resp.status);
  const declared = Number(resp.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > IIIF_MANIFEST_MAX_BYTES) throw new IiifTooLargeError("That IIIF link is too large to open here.");
  const buf = await resp.arrayBuffer();
  if (buf.byteLength > IIIF_MANIFEST_MAX_BYTES) throw new IiifTooLargeError("That IIIF link is too large to open here.");
  return JSON.parse(new TextDecoder().decode(buf));
}
// Map a fetchJsonCapped throw to fetchManifestPlan's EXACT pre-656a alert copy (byte-identical voice + the
// same console line): an HTTP status vs. an over-cap vs. a network/parse throw each keep their message.
function manifestFetchFailureMessage(e: unknown, url: string): string {
  if (e instanceof IiifHttpError) { console.error("IIIF fetch failed", e.status, url); return "Couldn't open that link. Check the address and try again."; }
  if (e instanceof IiifTooLargeError) return "That IIIF link is too large to open here.";
  return "Couldn't open that link. Check the address is correct and reachable.";
}
// Is this thrown value an abort (fetch's AbortError)? Detected by the DOM's `AbortError` name so a
// debounce-abort of the paste-time preview is handled as a silent discard, never a "couldn't open" alert.
function isAbortError(e: unknown): boolean {
  return e instanceof Error && e.name === "AbortError";
}

/** Paste-time preview head for the create dialog (Archie-656a, consumed by the dialog ticket Archie-a9e2).
 *  A discriminated result the dialog routes on:
 *   - `manifest`   → route to the existing single-manifest path (no traversal). Carries the already-parsed
 *                    `plan` (Archie-cbf6 / D2): the root doc was fetched AND classified here, so parsing it
 *                    into a plan lets the dialog show title + canvas count WITHOUT a second fetch of the same
 *                    URL (the pre-cbf6 shape carried no payload, forcing the dialog to re-fetch via
 *                    previewManifest);
 *   - `collection` → the traversal (its `status` distinguishes ok from over-manifest-cap, with every
 *                    manifest found for a refuse-with-count) plus the root title for the picker header;
 *   - `error`      → a message the dialog renders;
 *   - `aborted`    → the caller cancelled this preview (a newer keystroke superseded it). CONTRACT: the
 *                    dialog DISCARDS this outcome silently — no alert fired, and NO partial/phantom
 *                    TraverseResult is surfaced (an abort mid-traversal is never returned as `collection`
 *                    with fetch-failed skips). It exists so a debounced preview can be abandoned per
 *                    keystroke without a modal or a misleading result. */
export type CollectionPreview =
  | { kind: "manifest"; plan: ManifestPlan }
  | { kind: "collection"; rootTitle: string; result: TraverseResult }
  | { kind: "error"; message: string }
  | { kind: "aborted" };

/** The result of a collection import batch (Archie-cbf6, PLAN §6/§8) — the created slugs in commit order
 *  (the "Import batch" the dialog's summary + Undo read), the manifest-side skips, whether a user cancel
 *  stopped it early, and a fatal storage message when a commit threw. Returned by newExhibitsFromCollection
 *  (which NEVER throws) and awaited by the dialog to render its summary state. */
export type CollectionImportOutcome = {
  createdSlugs: string[];
  skipped: { id: string; label?: string; reason: string }[];
  /** Exhibits that were created without everything their manifest holds. */
  incomplete: { title: string; leftOut: LeftOut }[];
  cancelled: boolean;
  fatal: string | null;
  /** Ask it at any time: is the library that the exhibits went into still the open one? Undo removes them by
   *  address, and another library can have exhibits at the same addresses. */
  inOpenLibrary: () => boolean;
};

// Binary-asset persistence routes through the save-queue (ISSUES.md Issue 26 / docs/state/ASSETQ.md): the
// queue header promises "NO failure is silent," but the OPFS asset writers (store.ts saveAssetFile /
// saveOriginalFile / saveThumbFile) were called directly, so a failed write never reached saveStatus.
// enqueueSave NEVER throws — it returns false on failure — so the caller MUST branch on the boolean and
// refuse to append the object on false; that preserves the reference-after-bytes invariant (a
// library.json ref only lands once its bytes did) while making the failure visible in the chrome.
// (The former STORAGE_FAIL_NOTE constant became REFUSAL_COPY.storage below, so the storage failure is
// counted and phrased by the same machinery as every other per-file refusal instead of by a lone string.)

/** Why one file was refused during a batch add.
 *
 *  Classified by WHICH PHASE failed — a fact the code holds with certainty — and never by inspecting the
 *  thrown error. `createImageBitmap` rejects with a host DOMException whose `.name` differs across
 *  engines, so sniffing it would be a guess wearing the costume of a diagnosis; which `await` was running
 *  when it threw is not a guess. `storage` deliberately does NOT split quota-vs-permission: `enqueueSave`
 *  collapses the cause to a boolean and the read-only flag is library-wide rather than per-job, so that
 *  split is genuinely unknowable here — the copy stays honest about it instead of naming a cause. */
type AddFileRefusal = "unsupported" | "unreadable" | "undecodable" | "storage";
type AddFileResult = { added: boolean; note?: string; reason?: AddFileRefusal };

// What the two note imports say when nothing came of a file.
const NONE_ADDED = "No notes were added.";
const alreadyHere = (n: number) => `${n} ${n === 1 ? "is" : "are"} already here.`;

/** One clause per reason, in both numbers — so a batch that loses 200 files reads as ONE sentence naming
 *  the cause, not 200 stacked notes. Exactly one file gets NAMED (identifying, and short); two or more
 *  collapse to a count, because listing them is the wall of text the band can't show. */
const REFUSAL_COPY: Record<AddFileRefusal, { one: (name: string) => string; many: (n: number) => string }> = {
  unsupported: {
    one: (f) => `Archie can’t open “${f}” — it opens images, audio, and video.`,
    many: (n) => `${n} files weren't added — Archie opens images, audio, and video.`,
  },
  unreadable: {
    one: (f) => `Couldn't read “${f}” from this device — it may have been moved or renamed since you chose it.`,
    many: (n) => `${n} files couldn't be read from this device — they may have been moved or renamed since you chose them.`,
  },
  undecodable: {
    one: (f) => `“${f}” isn't a readable image — the file may be damaged, or in a format this browser can't open.`,
    many: (n) => `${n} images couldn't be read — the files may be damaged, or in a format this browser can't open.`,
  },
  storage: {
    one: (f) => `Couldn't store “${f}” on this device — check the save indicator, and free some space.`,
    many: (n) => `${n} files couldn't be stored on this device — check the save indicator, and free some space.`,
  },
};

/** Fold a batch's per-file refusals into at most three clauses (the file's established `; …` cap idiom).
 *  Callers pass every refusal in order; identical reasons merge. Returns [] when nothing was refused. */
function refusalSentences(refusals: ReadonlyArray<{ reason: AddFileRefusal; name: string }>): string[] {
  const byReason = new Map<AddFileRefusal, string[]>();
  for (const r of refusals) byReason.set(r.reason, [...(byReason.get(r.reason) ?? []), r.name]);
  const out = [...byReason].map(([reason, names]) =>
    names.length === 1 ? REFUSAL_COPY[reason].one(names[0]!) : REFUSAL_COPY[reason].many(names.length));
  // Past three distinct reasons the sentence stops being readable; the per-file console.warn each refusal
  // already emits is the full record, so nothing is lost — only the band's rendering is capped.
  return out.length > 3 ? [...out.slice(0, 3), "…"] : out;
}
/** Persist one exhibit's asset bytes through the queue (serialized per exhibit). False = write failed
 *  (recorded in saveStatus); the caller must NOT append the referencing object. This is also the ONE
 *  seam that tells the storage chip the truth: a failed asset write is the only observable "storage
 *  full" signal (the estimate() quota is a privacy constant — see the STOPPED_EARLY header comment),
 *  and a successful one proves recovery. */
async function persistAsset(slug: string, write: () => Promise<void>): Promise<boolean> {
  requestPersistence(); // one-shot, first asset write: ask the engine to exempt this origin from eviction
  const ok = await enqueueSave(`assets:${slug}`, "Media", write);
  if (ok) reportStorageOk(); else reportStorageFailure();
  return ok;
}
// NO quota preflight — deliberately (reverses Issue 26 Phase 3; docs/research/browser-storage-quota.md).
// Chromium's estimate() reports quota as `usage + 10 GiB` (a static anti-fingerprinting constant,
// kStaticStorageQuota, Dec 2024) — so "quota - usage" is ALWAYS ~10 GiB, and a preflight against it
// refuses any batch over ~9.5 GB regardless of real headroom (the enforced quota is ~60% of disk and
// deliberately unobservable). Measured here: a 17.8 GB import refused on a disk with ~1 TB of real
// origin headroom. The only truthful signal is the write itself failing (QuotaExceededError →
// persistAsset false → the "storage" refusal), so the import loops attempt, then STOP EARLY on the
// first storage refusal — reference-after-bytes already guarantees a failed write leaves no dangling
// library.json entry, and stopping avoids grinding through hundreds of doomed writes.
const STOPPED_EARLY = (n: number) =>
  `The remaining ${n} file${n === 1 ? " was" : "s were"} not attempted.`;

/** The library that the import wrote to is gone, so a count of files in it would mislead. */
const LIBRARY_REPLACED = "Another library was opened, so the import stopped. Your last library had only a part of the files.";

/** Everything the ingest flows touch in App.svelte's reactive scope, passed explicitly. Reactive reads
 *  are getters (so the flow sees the live value at call time); mutations are setters/store methods. */
export interface IngestContext {
  baseUrl: string;
  lib: LibraryStore;
  /** The live editor identity (reactive — read per call). */
  author: () => ClientId;
  // Live reads of the current-exhibit context.
  currentSlug: () => string;
  storeReady: () => boolean;
  objects: () => ReadonlyArray<ObjectMeta>;
  currentObjectId: () => string;
  /** The author has an item open. A new note goes on it, so an import must not put another in its place. */
  itemOpen: () => boolean;
  currentReadings: () => ReadonlyArray<{ id: string; name: string }>;
  /** The undo-aware mutation surface (Archie-9da0 wire) — bulk note imports route through it like
   *  every other note mutation, so an imported batch lands in undo history as ONE squashed block
   *  (and the manager's bypass tripwire stays quiet). App passes `() => undoWire`. */
  session: () => UndoWire;
  // State writers (the $state setters live in App).
  /** Seed a just-imported object's MASTER blob into the on-demand slot before it becomes current, so the
   *  canvas mounts against the blob (not the `/assets/` path) — closes the first-import OSD race. The
   *  slug keys the slot (object ids repeat across exhibits). */
  seedMaster: (slug: string, objId: string, url: string) => void;
  /** Register a just-imported IMAGE object's rail/overview plate (its baked thumb, or its master when no
   *  thumb baked) so the grid shows it before the next exhibit reopen re-runs the eager thumb wave. */
  setPlate: (objId: string, url: string) => void;
  setCurrentObjectId: (id: string) => void;
  /** The ONE live-progress slot App renders. Flows never call this directly — they tick a per-run
   *  handle from `importRuns` (createImportRunTracker), which arbitrates overlapping runs in front of
   *  this setter so concurrent imports can't alternate in the band or blank each other's progress. */
  setImportStatus: (s: IngestStatus | null) => void;
  /** The terminal message for an import. `tone` defaults to "ok" — pass "problem" when the message
   *  reports a REFUSAL or a failure, so the overview's ingest band can pick its glyph honestly. Proven
   *  necessary by driving the real app: a browser without OPFS refused an import, and a band deriving
   *  tone from "did the promise reject?" painted the refusal with a ✓ — these flows compose a failure
   *  note and RESOLVE, so rejection is not the signal. Only the producer knows. */
  setImportNote: (s: string, tone?: ImportTone) => void;
  /** Stage coordinate-free CSV rows for "Place on image" (Archie-79c0 sub-cycle B). Returns how many
   *  were NEWLY staged after dedup, so importNotesCsv can report all three buckets (placed/pending/skipped). */
  addPendingNotes: (notes: CsvPendingNote[]) => number;
  setCollabNote: (s: string | null) => void;
  // Navigation / lifecycle callbacks owned by App.
  canvasIdOf: (objId: string) => string;
  switchObject: (id: string) => void;
  toEditor: () => void;
  newExhibit: (title: string) => Promise<void>;
  /** Create an exhibit in the library and return its slug WITHOUT navigating into it (Archie-cbf6). The
   *  collection batch uses this instead of `newExhibit`: opening each of N imported exhibits would thrash the
   *  session/thumb machinery AND unmount the create dialog that hosts the import's progress/summary (it only
   *  renders at the Library view). `newExhibit` = this + openExhibit, so the single-manifest path is unchanged. */
  newExhibitInLibrary: (title: string) => Promise<string>;
  openExhibit: (slug: string) => Promise<void>;
  /** rev++ / dirty / scheduleSave — fired after a bulk note import. */
  bump: () => void;
  /** Another library is stored now, and `lib.meta` is that one: let go of all that belonged to the old one,
   *  and land on the first exhibit at the Library scale. Synchronous, so that nothing sees a part of each. */
  finishReplace: () => void;
  /** Ask before `incoming`, from the file `from`, takes the place of the library that is here. */
  confirmReplace: (incoming: LoadedLibrary, from: { name: string }) => Promise<boolean>;
  alert: (msg: string) => void;
  /** Desktop-only (Tauri) native image fetch (plugin-http → a same-origin blob: URL): the webview's own
   *  <img> dimension probe fails on CORS-restricted / redirecting hosts. Injected only under isTauri();
   *  absent on web → imageDims uses the plain <img> probe, byte-identical to before (Archie-fada). */
  fetchRemoteAsBlobUrl?: (url: string) => Promise<string>;
}

export function createIngestFlows(ctx: IngestContext) {
  // ALL ticking flows go through this tracker, never ctx.setImportStatus directly: every ingest call
  // site is fire-and-forget, so two runs can overlap, and with four flows writing the one unkeyed
  // slot their ticks alternated in the band and the first `finally` to fire blanked the survivor
  // mid-run. The tracker (ingest-activity.ts) keys each run and lets the oldest reported one lead.
  const importRuns = createImportRunTracker(ctx.setImportStatus);
  // Best-effort natural dimensions (IIIF wants them); resolves null if the URL can't be loaded. On desktop
  // a CORS-restricted / cross-origin-redirecting host fails the plain <img> probe (onerror → null), so when
  // a native fetcher is injected (ctx.fetchRemoteAsBlobUrl — Tauri only) pull the bytes through native http
  // to a same-origin blob: URL and probe THAT. Local / blob: / data: sources and the web build (no fetcher)
  // take the plain <img> path unchanged; a native-fetch throw also falls back to it, so it's never worse.
  // `shownNext`: the page is about to show this picture, so its download goes on, and the page joins it.
  async function imageDims(src: string, shownNext = false): Promise<{ w: number; h: number } | null> {
    let probeSrc = src;
    let blobUrl: string | null = null;
    if (ctx.fetchRemoteAsBlobUrl && /^https?:\/\//i.test(src)) {
      try {
        blobUrl = await ctx.fetchRemoteAsBlobUrl(src);
        probeSrc = blobUrl;
      } catch (e) {
        console.warn("[ingest] native image fetch failed; probing via the webview loader", e);
      }
    }
    try {
      return await new Promise<{ w: number; h: number } | null>((resolve) => {
        const img = new Image();
        const size = () => ({ w: img.naturalWidth, h: img.naturalHeight });
        const settle = (dims: { w: number; h: number } | null) => {
          clearInterval(watch);
          img.onload = img.onerror = null;
          resolve(dims);
        };
        // The browser knows the size after the first bytes, turned as EXIF says. No event tells it, so look.
        const watch = setInterval(() => {
          if (!img.naturalWidth || !img.naturalHeight) return;
          settle(size());
          if (!shownNext) img.src = ""; // stops the download
        }, 25);
        img.onload = () => settle(size());
        img.onerror = () => settle(null);
        img.src = probeSrc;
      });
    } finally {
      if (blobUrl) URL.revokeObjectURL(blobUrl); // release the native-fetched probe bytes (dims already read)
    }
  }
  /** Ask it later: is the library still the one that is open now? An import belongs to the library in which it
   *  began, and the next library can have an exhibit at the same address. */
  const pinLibrary = (): (() => boolean) => { const at = openLibraryId(); return () => at === openLibraryId(); };
  /** The same for one exhibit, which can also be deleted. */
  const pinExhibit = (slug: string): (() => boolean) => {
    const sameLibrary = pinLibrary();
    return () => sameLibrary() && exhibitBySlug(slug) !== undefined;
  };
  const exhibitBySlug = (slug: string): ExhibitMeta | undefined => ctx.lib.meta.exhibits.find((e) => e.slug === slug);

  // Objects committed to library.json per durable persist during a multi-object import. THE scale fix: the
  // old loops did one lib.appendObject → one whole-library.json rewrite PER object (O(N²) cumulative bytes;
  // 100 exhibits × 100 objects = ~10,000 rewrites). A batch folds a run into ONE rewrite. Chunked (not a
  // single end-of-import persist) DELIBERATELY: a single flush is O(N) bytes but a crash mid-import loses the
  // WHOLE import; chunking bounds crash-loss to <25 objects (roughly the per-object durability granularity
  // the old code paid O(N²) for) while cutting rewrites 25×. A typical IIIF manifest (≤25 canvases) is thus
  // exactly ONE persist — the collection path's "1 per manifest" target — and only a pathologically large
  // single manifest takes several.
  const IMPORT_PERSIST_CHUNK = 25;

  // Object ids are library-global ULIDs (mintObjectId, object-id.ts / Archie-9ea8). A ULID is unique the
  // instant it's minted — it never reads live meta — so the old cross-flow collision risk is gone at the
  // root: a manual add (addObject / addMapObject / paste-a-file) firing mid-batch can't mint an id a batch
  // has queued-but-not-yet-flushed, because no mint site derives an id from the (batch-delayed) object set.
  // That's why there's no reservation registry here anymore: the ordinal `o${n}` mint it guarded against
  // (defect 2, superseded by Archie-9ea8) no longer exists. appendObjectIn's bare push is safe — every id
  // it's ever handed is distinct.

  /** Whether an import may make its newest object the current one: not in another exhibit, and not over an item
   *  that the author has open. Ask when it is about to happen, because an author acts while an import runs. */
  const maySteer = (slug: string): boolean => slug === ctx.currentSlug() && !ctx.itemOpen();

  /** A durable-append batch for ONE pinned exhibit: collect built objects and commit them to library.json in
   *  ONE persist per chunk instead of one-per-object. Media byte-writes (per file, separate save-queue keys)
   *  and view seeding (seedMaster) still happen per object — only the library.json append coalesces.
   *
   *  THE VIEW IS STEERED ONCE, ON THE FINAL FLUSH — NOT PER CHUNK (Archie-4855). It used to steer on every
   *  chunk, which made a large import actively unusable: at IMPORT_PERSIST_CHUNK = 25, a 1,000-file folder
   *  moved `current` 40 times, and each move fires App.svelte's rail `$effect` →
   *  `scrollIntoView({ behavior: "smooth" })` plus a roving-tabindex jump plus a master re-mint. The rail
   *  scrolled out from under the pointer every 25 files, so clicking an object mid-import missed.
   *  Steering still happens AFTER the chunk is durable (mirrors the per-object appendObject's
   *  "persist THEN setCurrentObjectId" ordering), so `current` never points at an object not yet in the
   *  reactive meta — that invariant is unchanged, only its frequency is.
   *
   *  Ids come from mintObjectId (ULIDs), so the batch needs no id reservation — a queued-but-not-flushed
   *  object can't collide with any concurrent add. */
  function beginBatch(slug: string) {
    const stays = pinExhibit(slug);
    let pending: ObjectMeta[] = [];
    let lastId: string | null = null;
    // The one blob this batch may seed — the LAST added object's, held until flush. Seeding per add was
    // the ingest-reload defect (channel 212399b4): the master slot is SINGULAR, so every per-file
    // seedMaster evicted the object on SCREEN (revoking its blob under live OSD), sourceReadyFor(current)
    // went false, and the canvas tore down + re-minted per ingested file. Since Archie-4855 steers once
    // at flush, only the steered-to object's seed is ever consumed — so the seed moves to the steer.
    let lastSeed: { id: string; url: string } | null = null;
    const dropSeed = () => { if (lastSeed) { URL.revokeObjectURL(lastSeed.url); lastSeed = null; } };
    const persistChunk = async (): Promise<void> => {
      if (pending.length === 0) return;
      const chunk = pending;
      pending = [];
      if (stays()) await ctx.lib.appendObjects(slug, chunk);
    };
    return {
      /** False when the exhibit was deleted, or another library was opened: nothing more may be written for it. */
      stays,
      add(obj: ObjectMeta, blobUrl?: string): void {
        // Keep at most ONE pending seed, and only if it belongs to the LAST object: seeding an older
        // object's blob at flush would put a never-current object in the slot — the defect again.
        dropSeed();
        if (blobUrl) lastSeed = { id: obj.id, url: blobUrl };
        pending.push(obj);
        lastId = obj.id;
      },
      flushIfFull(): Promise<void> { return pending.length >= IMPORT_PERSIST_CHUNK ? persistChunk() : Promise.resolve(); },
      /** Persist the tail, THEN steer — once. The steer is deliberately NOT inside persistChunk: at a
       *  file count that is an exact multiple of IMPORT_PERSIST_CHUNK the tail was already drained by
       *  flushIfFull, so a steer guarded by `pending.length` would never fire at all (measured while
       *  building this: a 100-file drop steered 0 times, not 1). Awaiting persistChunk first keeps the
       *  "persist THEN setCurrentObjectId" ordering, so `current` is never ahead of the reactive meta. */
      async flush(): Promise<void> {
        await persistChunk();
        if (lastId && stays() && maySteer(slug)) {
          // Seed THEN steer (Archie-9db6's ordering, now at steer-time): the blob is in the slot before
          // `current` flips to it, so the canvas mounts against the blob, not the raw /assets/ path.
          if (lastSeed && lastSeed.id === lastId) { ctx.seedMaster(slug, lastSeed.id, lastSeed.url); lastSeed = null; }
          ctx.setCurrentObjectId(lastId);
        }
        // Steering skipped (the author is in another exhibit, or has an item open) — the seed must neither
        // leak nor clobber whatever they are viewing now.
        dropSeed();
      },
    };
  }
  type AppendBatch = ReturnType<typeof beginBatch>;
  const exhibit = (): ExhibitMeta | undefined => exhibitBySlug(ctx.currentSlug());

  // Append an object to `targetSlug` (defaults to whatever's current) + persist; for imported files,
  // keep its blob: URL. `targetSlug` matters for multi-item loops (newExhibitFromFolder,
  // newExhibitFromManifest, addFiles): each PINS the exhibit it's importing into at the start, so a
  // user switching exhibits mid-import can't silently misdirect later items onto the wrong one (tend
  // Issue 7, docs/state/NEGSPACE.md — mid-flow-interruption rows). Only steer the view to this object
  // when the target is still the one open; a background loop must not yank the user back (maySteer).
  async function appendObject(obj: ObjectMeta, blobUrl?: string, targetSlug: string = ctx.currentSlug()) {
    // Seed the master blob BEFORE the awaited persist (Archie-9db6): lib.appendObject sync-mutates the
    // store then awaits the OPFS write, and Svelte flushes the reactive graph during that await — so
    // `current` flips to this object before the await resolves. Seeding the master slot first means
    // `currentSource` resolves to the blob (not the raw /assets/ path) the instant Canvas mounts,
    // closing the first-import OSD open-failed race.
    if (blobUrl && maySteer(targetSlug)) ctx.seedMaster(targetSlug, obj.id, blobUrl);
    else if (blobUrl) URL.revokeObjectURL(blobUrl); // the slot holds the picture that the author has open
    await ctx.lib.appendObject(targetSlug, obj);
    if (maySteer(targetSlug)) ctx.setCurrentObjectId(obj.id);
  }
  // Add by URL / public path (e.g. /voynich/herbal.jpg, or an audio/video URL → the AV editor).
  // AV INGEST (uploading a media file) stays gated (§152); referencing an existing AV URL does not.
  async function addObject(source: string, label: string) {
    const src = source.trim();
    if (!src) return;
    const ex = exhibit();
    if (!ex) return;
    const id = mintObjectId(); // library-global ULID — unique regardless of live meta, so no cross-flow collision (Archie-9ea8)
    const mt = mediaTypeFromSource(src); // .mp3/.mp4/… → sound/video; else image (OSD)
    const dims = mt === "image" ? await imageDims(src, true) : null; // dimension-probe only makes sense for images
    const name = label.trim() || "Untitled object";
    await appendObject({ id, source: src, label: name, ...(dims ? { width: dims.w, height: dims.h } : {}), ...(mt !== "image" ? { mediaType: mt } : {}) }, undefined, ex.slug);
    if (ctx.itemOpen()) ctx.setImportNote(`Added “${name}” to “${ex.title}”.`); // it is not on screen, so say so
  }
  // Add MANY remote-URL objects in one run — the folder-by-URL confirm (CreateExhibitDialog's folder
  // picker → selectedLinks). Each entry lands exactly as addObject would store it (a zero-copy remote
  // reference; nothing is kept beyond the same best-effort dimension probe). This exists apart
  // from a per-entry addObject loop for the two reasons addFiles does: the target exhibit is PINNED
  // up front (mid-flow exhibit-switch protection, tend Issue 7 / docs/state/NEGSPACE.md) and the
  // library.json appends are batched (one persist per IMPORT_PERSIST_CHUNK, not per object). No quota
  // preflight and no storeReady gate, deliberately: no OPFS bytes are written — the references live in
  // library.json alone, same as a single hand-pasted link.
  async function addUrlObjects(links: { source: string; label: string }[]) {
    const opened = exhibit();
    if (!opened) {
      ctx.setImportNote("Open an exhibit first.", "problem");
      return;
    }
    if (links.length === 0) return;
    ctx.setImportNote("");
    const targetSlug = opened.slug;
    const batch = beginBatch(targetSlug);
    let added = 0;
    const sameLibrary = pinLibrary();
    const run = importRuns.begin();
    try {
      const wanted = links.filter((l) => l.source.trim());
      // Desktop's native fetch holds each whole image in memory, with no size cap, so it stays one at a time.
      const limit = ctx.fetchRemoteAsBlobUrl ? 1 : LINK_PROBE_CONCURRENCY;
      // One window per persist chunk: probing the whole list first would leave nothing saved until the end.
      for (let at = 0; at < wanted.length; at += IMPORT_PERSIST_CHUNK) {
        // The first window is what the overview shows first: stopping those downloads would only repeat them.
        // Every step that must follow list order (mint, add, persist) waits for the window to finish.
        const probed = await mapLimit(wanted.slice(at, at + IMPORT_PERSIST_CHUNK), limit, async ({ source, label }, k) => {
          run.tick({ name: label, index: at + k + 1, total: wanted.length });
          const src = source.trim();
          const mt = mediaTypeFromSource(src);
          return { src, label, mt, dims: mt === "image" ? await imageDims(src, at === 0) : null }; // best-effort, same as addObject
        });
        for (const { src, label, mt, dims } of probed) {
          batch.add({
            id: mintObjectId(),
            source: src,
            label: label.trim() || "Untitled object",
            ...(dims ? { width: dims.w, height: dims.h } : {}),
            ...(mt !== "image" ? { mediaType: mt } : {}),
          });
          added++;
        }
        await batch.flushIfFull();
      }
      await batch.flush(); // durable-before-return, same tail contract as addFiles
    } finally {
      run.end();
    }
    if (!sameLibrary()) { ctx.setImportNote(LIBRARY_REPLACED, "problem"); return; }
    const where = exhibitBySlug(targetSlug)?.title ?? "this exhibit";
    if (added > 0) ctx.setImportNote(`Added ${added} linked image${added === 1 ? "" : "s"} to “${where}” — they stay on their server; Archie keeps the links.`);
  }
  // Add-map modal (Phase 3 / Q3 — invented UX, human-gated): a Map is an Object whose source is its tile
  // template and which carries the tileSource descriptor (medium = Map). The modal supplies template + bounds.
  async function addMapObject(m: { label: string; tileSource: XyzTileSource }) {
    const ex = exhibit();
    if (!ex) return;
    const id = mintObjectId();
    await appendObject({ id, source: m.tileSource.template, label: m.label, tileSource: m.tileSource });
    ctx.switchObject(id);
    ctx.toEditor();
  }
  // Add a LOCAL image file: store bytes in OPFS (persists), source "/assets/{name}". For phone photos
  // with EXIF orientation (≠1), BAKE an upright display master — the original is
  // preserved beside it (assets-original/), provenance records the transform, and the object targets
  // the upright master so the coord layer stays orientation-blind.
  // Returns whether an object was created + any per-file advisory (large-AV nudge / unsupported), so the
  // caller (addFiles / folder import) composes ONE message instead of each file clobbering the surface.
  // `targetSlug` (defaults to current) is the pinned exhibit a multi-file loop is importing into — see
  // appendObject's comment; every OPFS path below must use it too, or bytes would save under the right
  // slug while metadata drifted (or vice versa) once the user switches exhibits mid-import.
  // `batch` (ingest-batch scale-fix): when a multi-file caller passes one, the built object is QUEUED onto it
  // (committed to library.json in ONE persist per chunk) instead of appended-and-persisted per file. Ids are
  // ULIDs (mintObjectId) either way, so the batch delay never affects id uniqueness. Absent (single-file
  // callers) → the pre-batch immediate appendObject per file. Media byte-writes are per file either way.
  // `turn` (a multi-file caller, see addInTurn): until it resolves, the file may be read and decoded, but nothing
  // of it may be written.
  async function addObjectFromFile(file: File, targetSlug: string = ctx.currentSlug(), batch?: AppendBatch, turn?: Promise<void>): Promise<AddFileResult> {
    if (!ctx.storeReady()) return { added: false }; // OPFS unavailable — caller surfaces this once
    const slug = targetSlug;
    const stays = batch?.stays ?? pinExhibit(slug);
    if (!stays()) return { added: false };
    /** Wait for the turn. False when the exhibit is gone by then. */
    const myTurn = async (): Promise<boolean> => { await turn; return stays(); };
    /** Store bytes for the exhibit; the answer is null, or how this file ends. A write can have
     *  to wait while another library is opened, so the last look comes after the wait. The change-over to another
     *  library holds the queue of the pending notes (replaceProjectFrom), so no write runs in the middle of it. */
    const store = async (write: () => Promise<void>): Promise<AddFileResult | null> => {
      let gone = false;
      const ok = await persistAsset(slug, () => holdSaves(["pending-notes"], async () => { gone = !stays(); if (!gone) await write(); }));
      return gone ? { added: false } : ok ? null : { added: false, reason: "storage" };
    };
    // Both the batch and single-file paths mint the same way: a library-global ULID (mintObjectId,
    // Archie-9ea8). A ULID is unique the instant it's minted — it never reads live meta — so a manual add
    // concurrent with a batch import can't collide with a queued-but-not-yet-flushed id. Nothing to reserve
    // or release; the id is settled the moment it's minted.
    const id = mintObjectId();
    // Queue onto the batch (durable at the next chunk flush) or append-and-persist now — same object either way.
    const place = (obj: ObjectMeta, blobUrl?: string): Promise<void> =>
      batch ? (batch.add(obj, blobUrl), Promise.resolve()) : appendObject(obj, blobUrl, slug);
    const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");

    // AV INGEST (§152 gate lifted 2026-05-26, user): store an audio/video file as an OPFS asset.
    // It renders in AvEditor (WaveSurfer waveform for audio · <video> for video). Local blob → no CORS on decode.
    if (file.type.startsWith("audio/") || file.type.startsWith("video/")) {
      if (!(await myTurn())) return { added: false }; // one recording at a time
      const mediaType: "sound" | "video" = file.type.startsWith("video/") ? "video" : "sound";
      const avName = `${id}-${safe}`;
      // Bytes THROUGH the queue, then the object (reference-after-bytes): a failed write is now visible
      // in saveStatus AND aborts the add, so library.json never references bytes that didn't land.
      const refused = await store(() => saveAssetFile(slug, avName, file));
      if (refused) return refused;
      // Archie-0c7f: pull a poster frame + duration/dimensions (docs/thumbnail-mitigations.md gap 1 —
      // video plates rendered BLACK because nothing was ever extracted here). Same posture as the image
      // thumbnail below: through persistAsset for VISIBILITY in saveStatus, but never blocking — an AV
      // file whose codec this engine lacks still imports, just without a plate. probeAvFile resolves
      // rather than throwing and bounds its own waits, so a bad file cannot wedge the import queue.
      let avThumb: string | undefined;
      const probe = await probeAvFile(file, mediaType === "video" ? "video" : "audio");
      if (probe.poster && !(await store(() => saveThumbFile(slug, avName, probe.poster!)))) {
        avThumb = `${THUMB_PREFIX}${avName}`;
        ctx.setPlate(id, URL.createObjectURL(probe.poster));
      }
      if (!stays()) return { added: false };
      await place({
        id,
        source: `${ASSET_PREFIX}${avName}`,
        label: file.name.replace(/\.[^.]+$/, "") || "Untitled object",
        mediaType,
        ...(probe.duration !== undefined ? { duration: probe.duration } : {}),
        ...(probe.width !== undefined && probe.height !== undefined ? { width: probe.width, height: probe.height } : {}),
        ...(avThumb ? { thumbnail: avThumb } : {}),
      }, URL.createObjectURL(file));
      return file.size > LARGE_MEDIA_BYTES
        ? { added: true, note: `“${file.name}” is large (${Math.round(file.size / (1024 * 1024))} MB). For very large recordings, paste a link instead — it keeps your library small.` }
        : { added: true };
    }
    if (!file.type.startsWith("image/")) {
      return { added: false, reason: "unsupported" };
    }

    // Reading the bytes off the device is its own phase, and its own reason: a file chosen minutes ago can
    // be gone, renamed, or on a disconnected volume by the time the batch reaches it. Isolated in its own
    // try so nothing else can be mistaken for it.
    if (isTiffMime(file.type) && !(await myTurn())) return { added: false }; // about 100 MB each, and decoded on the page
    let bytes: ArrayBuffer;
    try {
      bytes = await file.arrayBuffer();
    } catch (e) {
      console.warn(`[ingest] could not read ${file.name} from disk`, e);
      return { added: false, reason: "unreadable" };
    }
    const edge = headerEdge(bytes);
    if ((edge === null || edge > DECODE_AHEAD_MAX_EDGE) && !(await myTurn())) return { added: false };
    const orientation = readExifOrientation(bytes);
    let master: Blob = file;
    let masterMime = file.type; // the stored master's encoding (drives the thumbnail's)
    let thumbWithMaster: Blob | null | undefined; // from the master's own decode; undefined = still to bake
    let name = `${id}-${safe}`;
    let dims: { w: number; h: number };
    let provenance: ObjectProvenance | undefined;

    // DECODE PHASE. bakeDisplayMaster / downscaleIfNeeded both route through createImageBitmap, which
    // rejects on bytes it can't decode — a damaged file, or a format this engine lacks. That throw used to
    // escape to the callers' bare `catch { failed++ }`, which is why a corrupt file could only ever be
    // counted, never explained. Catching it HERE (where the phase is known) turns it into a reason.
    try {
    if (isTiffMime(file.type)) {
      // TIFF PATH (docs/research/browser-storage-quota.md follow-up 3): browsers have no TIFF decoder,
      // so this format used to pass the image/* gate and then die in createImageBitmap — counted, never
      // explained, 375 files at once in the Gawan import. Decode via UTIF, store as a WebP display
      // master (measured 8–15× smaller than the LZW source at equivalent quality). The TIFF original is
      // deliberately NOT kept in OPFS — retaining it would cancel the storage win; archival masters
      // belong outside the working store (the research doc's Figma lesson). A throw here (damaged file,
      // exotic layout UTIF can't parse) falls to the decode-phase catch → the "undecodable" refusal.
      const t = await transcodeTiff(bytes, MAX_MASTER_DIM);
      master = t.blob;
      masterMime = "image/webp";
      dims = { w: t.width, h: t.height };
      name = `${id}-${safe.replace(/\.[^.]+$/, "")}.webp`;
    } else if (!isOrientationNoop(orientation)) {
      // EXIF path: upright master, capped to the display-master size; the untouched original is
      // preserved for citation (the master differs by rotation — provenance records the transform).
      // A JPEG, because only a JPEG has this tag, whatever its name says. A PNG of a photo is five to nine times as large.
      masterMime = "image/jpeg";
      const baked = await bakeDisplayMasterAsync(file, { maxDim: MAX_MASTER_DIM, thumbDim: THUMB_DIM, mime: masterMime, quality: TURNED_QUALITY });
      master = baked.blob;
      thumbWithMaster = baked.thumb;
      dims = { w: baked.width, h: baked.height };
      name = `${id}-${safe.replace(/\.[^.]+$/, "")}.jpg`;
      provenance = { exifOrientation: orientation, transform: orientationTransform(orientation), originalName: `${id}-${safe}` };
    } else {
      // No rotation needed. If the image exceeds the display-master cap, downscale to a display master PRESERVING
      // the source format (LARGE-MEDIA-MEMORY-CEILING #4) — a big JPEG stays JPEG. Under the cap → keep
      // the raw file untouched. Decode ONCE to read dims; downscale only if over the cap (POLISH P6).
      const prepared = await downscaleIfNeededAsync(file, MAX_MASTER_DIM, file.type, THUMB_DIM);
      master = prepared.blob;
      thumbWithMaster = prepared.thumb;
      dims = { w: prepared.width, h: prepared.height };
    }
    } catch (e) {
      console.warn(`[ingest] could not decode ${file.name}`, e);
      return { added: false, reason: "undecodable" };
    }

    // WRITE PHASE, from here on in the order of the files.
    if (!(await myTurn())) return { added: false };
    // Through the queue: a failed original write aborts the add (no provenance ref to absent bytes).
    const originalName = provenance?.originalName;
    const refused = (originalName !== undefined ? await store(() => saveOriginalFile(slug, originalName, file)) : null)
    // Master bytes THROUGH the queue, before appendObject (reference-after-bytes): a failed write is
    // visible in saveStatus AND aborts the add — library.json never references an asset that didn't land.
      ?? await store(() => saveAssetFile(slug, name, master));
    if (refused) return refused;
    // A small grid/overview thumbnail (null when the master is already within THUMB_DIM). It came with
    // the master, except for a TIFF or a thumbnail that failed there: bake those from the master.
    // A thumbnail is a PURE optimization — its failure must NEVER block an import (the grid
    // falls back to the master via thumbnailUrl). Same name, sibling assets-thumb/ dir.
    let thumbnail: string | undefined;
    let plateBlob: Blob = master; // the rail/overview plate: the baked thumb when we get one, else the master
    try {
      const thumb = thumbWithMaster === undefined ? await bakeThumbnailAsync(master, THUMB_DIM, masterMime) : thumbWithMaster;
      // Through the queue for VISIBILITY, but NON-blocking: a thumbnail is a pure optimization, so a
      // failed thumb write is recorded in saveStatus yet never aborts the import — the object is added
      // without a `thumbnail` ref (the grid falls back to the master), so there is no dangling reference.
      if (thumb && !(await store(() => saveThumbFile(slug, name, thumb)))) {
        thumbnail = `${THUMB_PREFIX}${name}`;
        plateBlob = thumb;
      }
    } catch (e) {
      console.warn(`[ingest] thumbnail bake skipped for ${name}`, e);
    }
    if (!stays()) return { added: false };
    // Register the plate under a SEPARATE blob URL from the master slot: the slot is revoked on the next
    // object switch, but the grid plate must survive until the exhibit is left (masters-on-demand, 1.2).
    ctx.setPlate(id, URL.createObjectURL(plateBlob));
    await place(
      { id, source: `${ASSET_PREFIX}${name}`, label: file.name.replace(/\.[^.]+$/, "") || "Untitled object", width: dims.w, height: dims.h, ...(thumbnail ? { thumbnail } : {}), ...(provenance ? { provenance } : {}) },
      URL.createObjectURL(master),
    );
    return { added: true };
  }
  /** Add `files` one after the other, each when the caller asks for it by its number, and meanwhile read and decode
   *  the next. Only that overlaps: a file waits for its turn before it writes. So the exhibit keeps the order of the
   *  files, and nothing is written after a file that did not fit. A caller that stops early just asks no more. */
  function addInTurn(files: readonly File[], slug: string, batch: AppendBatch): (i: number) => Promise<AddFileResult> {
    const begun: { go: () => void; result: Promise<AddFileResult> }[] = [];
    return (i) => {
      while (begun.length < Math.min(files.length, i + PHOTOS_AT_ONCE)) {
        let go!: () => void;
        const turn = new Promise<void>((resolve) => { go = resolve; });
        const result = addObjectFromFile(files[begun.length]!, slug, batch, turn);
        result.catch(() => {}); // the caller sees it when it asks for this file
        begun.push({ go, result });
      }
      begun[i]!.go();
      return begun[i]!.result;
    };
  }
  // Accepts a FileList (drag-drop / file-input) OR a File[] (the create dialog's folder path in
  // add-to-exhibit scope, Archie-56cf — folder files add straight INTO the current exhibit, no
  // per-subfolder split, which is a new-exhibit concept). Array.from normalizes both.
  async function addFiles(files: FileList | File[] | null) {
    if (!files) return;
    const list = Array.from(files);
    if (list.length === 0) return;
    ctx.setImportNote("");
    // OPFS unavailable (e.g. a private window): warn ONCE up front. Without this the per-file no-op
    // (addObjectFromFile → storeReady false) left the user with a spinner flash and no explanation —
    // the inverse of the folder-import path, which already warns. (Archie image-upload UX fix.)
    if (!ctx.storeReady()) {
      ctx.setImportNote("This browser can’t store files here — you may be in a private window. Use a normal window to add media.", "problem");
      return;
    }
    const opened = exhibit();
    if (!opened) {
      ctx.setImportNote("Open an exhibit first.", "problem");
      return;
    }
    // Pin the exhibit this drop targets (tend Issue 7, docs/state/NEGSPACE.md): a multi-file drop has the
    // same mid-flow-interruption exposure as the folder/manifest loops below — without this, switching
    // exhibits partway through a drop would silently redirect the remaining files.
    const targetSlug = opened.slug;
    // Batch the library.json appends (scale-fix): one persist per IMPORT_PERSIST_CHUNK files, not per file.
    // Per-file asset byte-writes (inside addObjectFromFile) and the per-file progress status are unchanged.
    const batch = beginBatch(targetSlug);
    let added = 0, unexplained = 0, notAttempted = 0;
    const notes: string[] = [];
    const refusals: { reason: AddFileRefusal; name: string }[] = [];
    const run = importRuns.begin();
    const sameLibrary = pinLibrary(), addFile = addInTurn(list, targetSlug, batch);
    try {
      for (let i = 0; i < list.length && sameLibrary(); i++) {
        run.tick({ name: list[i]!.name, index: i + 1, total: list.length });
        // Skip-and-tally (code-review defect 1): addObjectFromFile can THROW — bakeDisplayMaster /
        // downscaleIfNeeded reject on a corrupt/undecodable image (createImageBitmap), realistic in a big
        // drop. An escaping throw would skip the trailing flush and LOSE the successfully-processed files
        // still in batch.pending (their asset bytes already written → orphaned). Swallow, tally, keep going —
        // exactly what the sibling newExhibitFromFolder loop does; the flush below still commits the survivors.
        try {
          const r = await addFile(i);
          if (r.added) added++;
          // A refusal now carries WHY. Note the old shape double-counted: a file refused WITH a note both
          // incremented `failed` AND pushed the note, so one storage failure read "Couldn't store that on
          // this device… 1 couldn't be added." — the same event reported twice, the second time blankly.
          else if (r.reason) refusals.push({ reason: r.reason, name: list[i]!.name });
          else unexplained++; // storeReady/exhibit-gone: the caller already surfaced those up front
          if (r.note) notes.push(r.note); // advisories on a SUCCESSFUL add (the large-AV nudge)
          // A storage refusal is TERMINAL for the batch (no-preflight contract, header comment at
          // STOPPED_EARLY): the device is actually full, so every remaining write is doomed — stop,
          // count what wasn't attempted, and let the flush commit the survivors.
          if (r.reason === "storage") { notAttempted = list.length - (i + 1); break; }
        } catch (e) {
          // addObjectFromFile classifies its own throws now, so reaching here means something outside the
          // read/decode phases failed. Log it — an unexplained tally the console can't explain either is
          // the hole this whole change exists to close.
          console.error(`[ingest] unclassified failure adding ${list[i]!.name}`, e);
          unexplained++;
        }
        await batch.flushIfFull();
      }
      await batch.flush(); // durable-before-return: the batch's tail is committed before we compose the summary
    } finally {
      run.end();
    }
    if (!sameLibrary()) { ctx.setImportNote(LIBRARY_REPLACED, "problem"); return; }
    // Confirm the add AND name where it landed (reuses the importNote idiom that already confirms cites).
    // Compose one message so a mixed batch (some added, some unreadable) reads cleanly.
    const where = exhibitBySlug(targetSlug)?.title ?? "this exhibit";
    const parts: string[] = [];
    if (added > 0) parts.push(`Added ${added} file${added === 1 ? "" : "s"} to “${where}”.`);
    parts.push(...notes);
    // Successes first, then the caveats — the house order (mirrors the CSV/WADM summaries). Each refusal
    // clause names its CAUSE, so "1 couldn't be added." is gone in favour of what actually went wrong.
    parts.push(...refusalSentences(refusals));
    if (notAttempted > 0) parts.push(STOPPED_EARLY(notAttempted));
    // Only a failure nothing could classify falls back to a bare count — and it says so, rather than
    // implying a reason exists that we simply declined to give.
    if (unexplained > 0) parts.push(`${unexplained} file${unexplained === 1 ? "" : "s"} couldn't be added, for no reason Archie could identify.`);
    // A batch that lost files is NOT a clean success, even when most of them landed: the overview band's
    // glyph is the loudest thing in it and the first thing scanned, so a partial loss must not wear a ✓.
    const lost = refusals.length + unexplained + notAttempted;
    if (parts.length > 0) ctx.setImportNote(parts.join(" "), lost > 0 ? "problem" : "ok");
  }

  // Folder → exhibit in one gesture (contributor-broadening ① sub-cycle A, Archie-e1d6): the folder
  // names the exhibit; its media files become objects in reading order. Each file goes through the
  // SAME ingest as a hand-picked one (addObjectFromFile: EXIF bake, OPFS, AV branch) — no second path.
  // `title` (Archie-46bf, restoring the create dialog's editable-title path) is the dialog's optional
  // override — it only ever arrives non-blank when the folder produced exactly ONE group (the dialog's
  // title field is hidden in the "per-subfolder" multi-group branch), so it's applied only then; a
  // multi-group import always names each exhibit from its own subfolder, override or not.
  async function newExhibitFromFolder(files: File[], title?: string) {
    // EXIF pre-pass (⑫): capture date per image so photo folders sort by SHOT time; only the
    // first 128 KB is read (APP1 sits at the front), only for image-MIME files. Chunked at 8 (review r9).
    const picked: { name: string; relativePath: string; type: string; capturedAt: number | null; file: File }[] = [];
    for (let i = 0; i < files.length; i += 8) {
      picked.push(...(await Promise.all(files.slice(i, i + 8).map(async (file) => {
        let capturedAt: number | null = null;
        if (file.type.startsWith("image/")) {
          try { capturedAt = readExifCaptureDate(await file.slice(0, 131072).arrayBuffer()); } catch { capturedAt = null; }
        }
        return { name: file.name, relativePath: file.webkitRelativePath || file.name, type: file.type, capturedAt, file };
      }))));
    }
    // One exhibit per first-level subfolder (slice B, user-decided); loose files = a root exhibit.
    const groups = planFolderImportGroups(picked);
    if (groups.length === 0) {
      ctx.alert("No images, audio, or video found in that folder.");
      return;
    }
    const titleOverride = groups.length === 1 && title && title.trim() !== "" ? title.trim() : undefined;
    let failed = 0, imported = 0, notAttempted = 0, exhibitsMade = 0;
    const refusals: { reason: AddFileRefusal; name: string }[] = [];
    const run = importRuns.begin();
    const sameLibrary = pinLibrary();
    try {
      // No whole-folder quota preflight (no-preflight contract, header comment at STOPPED_EARLY): the
      // estimate() headroom is a ~10 GiB privacy constant, so gating on it refused folders the device
      // could hold. The storage-refusal break below is the honest replacement — it stops before minting
      // further titled-but-empty exhibits, which is the trail the old preflight existed to prevent.
      groupLoop: for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi]!;
        await ctx.newExhibit(titleOverride ?? g.name);
        if (!sameLibrary()) break; // the current exhibit is one of the new library
        exhibitsMade++;
        // Pin THIS group's exhibit slug right after creating it (tend Issue 7, docs/state/NEGSPACE.md):
        // the per-file loop below has awaits the user can act during, and a multi-folder import
        // navigates through several exhibits in turn — without pinning, switching exhibits mid-group
        // would silently redirect that group's remaining files onto whatever's now current.
        const targetSlug = ctx.currentSlug();
        // storeReady is PER-EXHIBIT state — openExhibit (inside newExhibit) just set it. Without
        // it, addObjectFromFile would no-op per file = titled, silently-empty exhibits; stop loudly.
        if (!ctx.storeReady()) {
          ctx.alert("Made the exhibit, but this browser can't store files — open a normal window to add them.");
          return;
        }
        // One batch per group (scale-fix): this group's files commit to library.json in ONE persist per
        // chunk, not per file. Per-file asset writes + per-file progress are unchanged.
        const batch = beginBatch(targetSlug);
        // Re-wrap typeless files (.tiff, .avif on some platforms) with the inferred MIME the
        // plan admitted them under — addObjectFromFile branches on File.type.
        const typed = g.files.map((p) => p.file.type ? p.file : new File([p.file], p.file.name, { type: inferredMime(p) }));
        const addFile = addInTurn(typed, targetSlug, batch);
        for (let i = 0; i < typed.length; i++) {
          const file = typed[i]!;
          run.tick({ name: g.files[i]!.name, index: i + 1, total: typed.length });
          try {
            const r = await addFile(i);
            if (!sameLibrary()) break groupLoop;
            if (r.added) imported++;
            else if (r.reason) refusals.push({ reason: r.reason, name: file.name });
            else failed++;
            if (r.note) ctx.setImportNote(r.note); // large-AV nudge; the end-of-import summary overrides it if any
            // Terminal storage refusal — same contract as addFiles: the device is full, every later
            // write is doomed. Count the rest of THIS group plus every whole later group, flush this
            // group's survivors, and stop before minting the next (empty) exhibit.
            if (r.reason === "storage") {
              notAttempted = g.files.length - (i + 1)
                + groups.slice(gi + 1).reduce((n, later) => n + later.files.length, 0);
              await batch.flush();
              break groupLoop;
            }
          } catch (e) {
            console.error(`[ingest] unclassified failure adding ${file.name}`, e);
            failed++; // skip-and-tally: one corrupt scan must not abort the rest of the folder
          }
          await batch.flushIfFull();
        }
        await batch.flush(); // commit this group's tail before minting the next group's exhibit
      }
    } finally {
      run.end();
    }
    if (!sameLibrary()) { ctx.setImportNote(LIBRARY_REPLACED, "problem"); return; }
    // Same shape as addFiles': the head, then a clause per refusal REASON, then the unclassifiable
    // remainder as a bare count that admits it is one.
    const tail = [
      ...refusalSentences(refusals),
      ...(notAttempted > 0 ? [STOPPED_EARLY(notAttempted)] : []),
      ...(failed > 0 ? [`${failed} file${failed === 1 ? "" : "s"} couldn't be added, for no reason Archie could identify.`] : []),
    ];
    // `exhibitsMade`, not `groups.length` — a storage stop mid-folder means later groups never got
    // their exhibits, and the summary must not claim they did.
    const summary = [`Added ${imported} file${imported === 1 ? "" : "s"} to ${exhibitsMade} exhibit${exhibitsMade === 1 ? "" : "s"}.`, ...tail].join(" ");
    const lost = refusals.length + failed + notAttempted;
    if (groups.length > 1) {
      // Several new exhibits — surface the summary via the app's dialog chrome (the rail's importNote
      // isn't rendered at the Library scale). NB: the caller navigates back to the Library separately.
      ctx.alert(summary);
    } else if (lost > 0) {
      ctx.setImportNote(summary, "problem"); // this branch fires ONLY on a partial loss — never a clean ✓
    }
    return { groups: groups.length };
  }
  // Fetch + cap + parse a IIIF manifest into a plan — the SHARED head of both manifest flows (new
  // exhibit vs. add into the current one, Archie-56cf). ONE definition of the fetch/cap/parse so the
  // into-exhibit path can't drift from the new-exhibit path (same drift the untrusted-archive seam
  // guards against). Returns null AFTER surfacing the failure via ctx.alert — the callers just bail.
  // Cap enforced twice (mirrors @render/core's fetchArchieLibraryBytes, a DIFFERENT trust boundary —
  // see IIIF_MANIFEST_MAX_BYTES): first cheaply against a declared content-length before reading the
  // body, then against the actual received size — a missing/lying header can't bypass it.
  // `opts.signal` (Archie-656a) makes the fetch abortable for the collection preview/import; absent = the
  // pre-656a always-on behavior. `opts.onError` redirects the failure message away from ctx.alert for the
  // BATCH caller (newExhibitsFromCollection), which composes ONE summary from N skip reasons per PLAN §6
  // instead of firing N modal alerts — it defaults to ctx.alert, so the single-manifest callers are
  // byte-identical (same messages, same console line, same null returns) to before.
  async function fetchManifestPlan(url: string, opts: { signal?: AbortSignal; onError?: (msg: string) => void } = {}): Promise<ManifestPlan | null> {
    const trimmed = url.trim();
    if (!trimmed) return null;
    const onError = opts.onError ?? ctx.alert;
    let json: unknown;
    try {
      json = await fetchJsonCapped(trimmed, opts.signal);
    } catch (e) {
      onError(manifestFetchFailureMessage(e, trimmed));
      return null;
    }
    try {
      return manifestToExhibit(json, trimmed);
    } catch (e) {
      console.error("IIIF manifest parse failed", e);
      onError(e instanceof ManifestImportError ? e.message : "Couldn't read that IIIF link — it doesn't look like a valid manifest.");
      return null;
    }
  }
  // Append a plan's objects onto `targetSlug`. Pinned slug (tend Issue 7, docs/state/NEGSPACE.md): the
  // per-object loop awaits per object, and nothing blocks the user from navigating elsewhere mid-import —
  // without pinning, a later object would silently land on whatever exhibit is now current.
  async function importManifestObjects(plan: ManifestPlan, targetSlug: string) {
    // Batch the appends (scale-fix): the manifest's canvases commit to library.json in ONE persist per chunk
    // (a typical manifest = one persist), not one full-library.json rewrite per canvas. Progress still ticks
    // per object. A flush throwing (storage broken) PROPAGATES — the collection drain catches it as fatal.
    const batch = beginBatch(targetSlug);
    const run = importRuns.begin();
    try {
      for (let i = 0; i < plan.objects.length; i++) {
        const o = plan.objects[i]!;
        run.tick({ name: o.label, index: i + 1, total: plan.objects.length });
        if (!batch.stays()) break; // exhibit vanished (deleted mid-import, or another library was opened) — stop; a flush is a no-op on it
        batch.add({ id: mintObjectId(), ...o });
        await batch.flushIfFull();
      }
      await batch.flush();
    } finally {
      run.end();
    }
  }
  // IIIF manifest URL → NEW exhibit (contributor-broadening ②, Archie-bc01): one paste bootstraps from any
  // institutional IIIF collection. Objects reference the REMOTE images (service base preferred), so
  // nothing is downloaded: the manifest's dims ride along and no OPFS bytes are written.
  // `title` (Archie-46bf) is the dialog's optional override of the manifest's own label — used only
  // when non-blank, so a caller that never offers the title field (or leaves it untouched) sees the
  // exact same derived-name behavior as before.
  // The plan→exhibit TAIL shared by the single-manifest flow and the collection batch (Archie-656a): mint
  // the exhibit, optionally stamp a provenance description onto its `summary`, then append the plan's
  // objects. Returns the created slug (the collection batch records it for undo). Both opts are passed only
  // by the collection path — newExhibitFromManifest omits them, so its behavior is byte-identical to the
  // old inline `newExhibit + importManifestObjects` pair. patchExhibit's write coalesces into the append's
  // persist below (a valid plan always has ≥1 object, so the summary is always flushed durably).
  // `onCreated` fires the INSTANT the exhibit is minted (before the append that can throw), so the batch
  // can sweep a half-minted exhibit for undo even when a later storage write rejects — see the drain catch.
  // `navigate` (Archie-cbf6): the single-manifest flow lands the user IN the new exhibit (newExhibit →
  // openExhibit); the collection batch passes `false` so it does NOT open each of N exhibits (opening 520
  // editors would thrash session/thumb loading AND unmount the dialog hosting the import's progress/summary,
  // which only renders at the Library view). newExhibitInLibrary creates + returns the slug without nav.
  async function createExhibitFromPlan(plan: ManifestPlan, title: string, opts: { summary?: string; onCreated?: (slug: string) => void; navigate?: boolean } = {}): Promise<string> {
    const sameLibrary = pinLibrary();
    let slug: string;
    if (opts.navigate ?? true) {
      await ctx.newExhibit(title);
      slug = ctx.currentSlug();
    } else {
      slug = await ctx.newExhibitInLibrary(title);
    }
    opts.onCreated?.(slug);
    if (!sameLibrary()) return slug; // what the open library has at this address is not this exhibit
    // Stamp the manifest's own descriptive data onto the minted exhibit (Archie-c6bf): summary /
    // rights / credit land on the NATIVE fields, the mapped `metadata` pairs on the entries. The
    // collection batch's provenance description (opts.summary) WINS over the manifest's own summary —
    // it's the caller's deliberate stamp (PLAN §6). Per-object entries ride importManifestObjects's
    // `{ ...o }` spread. Safe on a FRESH exhibit only — addManifestToExhibit deliberately does NOT
    // stamp these (importing into an existing exhibit must not overwrite its authored fields).
    const summary = opts.summary ?? plan.summary;
    const stamp = {
      ...(summary !== undefined ? { summary } : {}),
      ...(plan.rights !== undefined ? { rights: plan.rights } : {}),
      ...(plan.requiredStatement !== undefined ? { requiredStatement: plan.requiredStatement } : {}),
      ...(plan.metadata && plan.metadata.length ? { metadata: plan.metadata } : {}),
    };
    if (Object.keys(stamp).length > 0) ctx.lib.patchExhibit(slug, stamp);
    await importManifestObjects(plan, slug);
    return slug;
  }
  // Say what the finished single-manifest import did not bring, in the note the CSV and file imports use.
  function reportLeftOut({ objects, leftOut }: ManifestPlan) {
    if (leftOut) ctx.setImportNote(`Added ${objects.length} media item${objects.length === 1 ? "" : "s"}. ${leftOutNote(leftOut)}`, "problem");
  }
  // `previewed`: the plan the dialog already fetched for this URL. The import takes it over (its `metadata`
  // arrays land on the created objects), so a caller must not pass the same plan twice.
  async function newExhibitFromManifest(url: string, title?: string, previewed?: ManifestPlan) {
    const plan = previewed ?? await fetchManifestPlan(url);
    if (!plan) return;
    // Failure containment (scale-fix): createExhibitFromPlan mints the exhibit (ctx.newExhibit) then appends
    // its objects. A save failure is already non-throwing (it surfaces in saveStatus via the save queue), but
    // exhibit creation can reject — catch it so the single-manifest path never leaks an unhandled rejection,
    // and surface it through the same ctx.alert channel the fetch/parse failures use. The exhibit may be
    // left partially populated (its committed prefix persisted durably); the alert tells the user to check.
    try {
      await createExhibitFromPlan(plan, title && title.trim() !== "" ? title.trim() : plan.title);
      reportLeftOut(plan);
    } catch (e) {
      console.error("IIIF manifest import failed", e);
      ctx.alert("Couldn't finish importing that manifest to this device — some of it may not have been added. Check the save indicator.");
    }
  }
  // IIIF manifest URL → append into the CURRENT exhibit (Archie-56cf — the create dialog's IIIF path in
  // add-to-exhibit scope). Same fetch/cap/parse + append as newExhibitFromManifest; the ONLY difference is
  // it lands the manifest's pages on the open exhibit instead of minting a fresh one.
  async function addManifestToExhibit(url: string, previewed?: ManifestPlan) {
    const targetSlug = ctx.currentSlug();
    if (!exhibitBySlug(targetSlug)) return;
    const plan = previewed ?? await fetchManifestPlan(url);
    if (!plan) return;
    await importManifestObjects(plan, targetSlug);
    reportLeftOut(plan);
  }
  // Paste-time collection preview (PLAN §5, Archie-656a). Fetch + double-cap + parse the ROOT document
  // under the SAME IIIF_MANIFEST_MAX_BYTES discipline as a manifest, classify it, then:
  //  • manifest   → signal the dialog to route to the existing single-manifest path (no traversal);
  //  • collection → traverse it (each sub-collection doc fetched under the same cap, honoring `signal`),
  //                 returning the TraverseResult (its `status` carries over-manifest-cap, and its
  //                 `manifests` the total for the dialog's refuse-with-count) and the root title for the picker;
  //  • neither    → an error the dialog renders.
  // A network failure alerts in fetchManifestPlan's voice — the ONE place this preview drives chrome; per
  // the design note it otherwise returns DATA and lets the dialog own the UI.
  async function fetchCollectionPreview(url: string, signal?: AbortSignal): Promise<CollectionPreview> {
    const trimmed = url.trim();
    if (!trimmed) return { kind: "error", message: "Paste a IIIF manifest or collection URL." };
    let rootJson: unknown;
    try {
      rootJson = await fetchJsonCapped(trimmed, signal);
    } catch (e) {
      // A debounce-abort must be SILENT and discardable — never a modal (the dialog fires one preview per
      // keystroke). Check the signal too, in case the environment's abort surfaces as a non-AbortError.
      if (signal?.aborted || isAbortError(e)) return { kind: "aborted" };
      const message = manifestFetchFailureMessage(e, trimmed);
      ctx.alert(message); // network-failure voice — matches fetchManifestPlan's single-manifest path
      return { kind: "error", message };
    }
    const kind = classifyIiifDocument(rootJson);
    if (kind === "manifest") {
      // D2 (Archie-cbf6): the root doc is already fetched AND classified here, so parse it into a plan and
      // carry it — the dialog's single-manifest fall-through then renders title + canvas count WITHOUT a
      // second fetch of the same URL (the pre-cbf6 payload-less `manifest` result forced a re-fetch via
      // previewManifest). manifestToExhibit can still reject a manifest-shaped doc it can't plan (no
      // canvases, unreadable bodies) — map that to the same plain-language error voice as a bad paste.
      try {
        return { kind: "manifest", plan: manifestToExhibit(rootJson, trimmed) };
      } catch (e) {
        console.error("IIIF manifest parse failed", e);
        return { kind: "error", message: e instanceof ManifestImportError ? e.message : "Couldn't read that IIIF link — it doesn't look like a valid manifest." };
      }
    }
    if (kind !== "collection") return { kind: "error", message: "That URL didn't return a IIIF manifest." };
    const rootTitle = labelToString((rootJson as Record<string, unknown>)["label"], urlSegment(trimmed));
    // Traverse with an abort-aware fetcher: once the signal fires, throw an AbortError instead of feeding
    // fetches, so traverseCollection stops charging its budget on doomed sub-collection loads. traverse
    // still folds that throw into a fetch-failed skip (its contract), so we DISCARD the whole result on
    // abort below — a cancelled traversal must NEVER surface as a `collection` full of phantom skips.
    const result = await traverseCollection(rootJson, trimmed, (u) => {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      return fetchJsonCapped(u, signal);
    });
    if (signal?.aborted) return { kind: "aborted" };
    return { kind: "collection", rootTitle, result };
  }
  // IIIF Collection URL → N new exhibits (PLAN §5–6, Archie-656a). Imports the CHECKED subset the dialog
  // collected. A worker pool of 4 fetches manifests concurrently; a REORDER BUFFER commits exhibits in
  // `selected` order however out-of-order the fetches land, so the same collection always yields the same
  // library order. Skip-and-continue per manifest (render-core "corrupt ≠ empty" per-item tolerance): a
  // failed/null plan skips its slot with a reason and the batch proceeds — no retry (PLAN §6). `planCache`
  // is the dialog's hydration cache keyed by manifest URL, so a plan already fetched at preview time is NOT
  // refetched. Provenance (§8): each exhibit's `summary` is stamped "From: {trail}" (the plan carries no
  // description of its own). Returns the created slugs IN COMMIT ORDER (the Import batch the next ticket
  // wires to Undo), the manifest-side skips, `cancelled` (true when a user abort stopped it early), and
  // `fatal` (a storage-error message when a commit threw). Three distinct stop conditions the dialog reads:
  // a user abort (`cancelled`) and a storage failure (`fatal`) both stop launching and commit nothing
  // further while KEEPING the committed prefix; per-manifest failures go in `skipped` and the batch
  // continues. When another library is opened meanwhile, it adds nothing to that one, and `createdSlugs` is
  // empty: Undo would remove what that library has at those addresses. The function NEVER throws — even a mid-commit storage rejection returns the summary.
  async function newExhibitsFromCollection(
    selected: DiscoveredManifest[],
    opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void; planCache?: Map<string, ManifestPlan> } = {},
  ): Promise<CollectionImportOutcome> {
    const { signal, onProgress, planCache } = opts;
    const sameLibrary = pinLibrary(); // once, for the whole import
    const total = selected.length;
    const createdSlugs: string[] = [];
    const skipped: { id: string; label?: string; reason: string }[] = [];
    const incomplete: CollectionImportOutcome["incomplete"] = [];
    // One slot per selected manifest: its resolved plan (null = skip, with the reason) once `settled`.
    const slots: { plan: ManifestPlan | null; reason: string; settled: boolean }[] =
      selected.map(() => ({ plan: null, reason: "", settled: false }));
    let nextCommit = 0; // lowest slot not yet committed/skipped — the reorder buffer's read cursor
    let cancelled = false;
    // A commit (storage-side) failure message, once one occurs. FATAL by design: a commit throw means the
    // OPFS write path is broken (appendObject/persist rejected), which won't heal within this batch — so we
    // stop launching and stop committing rather than grind through hundreds more doomed writes. Distinct
    // from `cancelled` (user abort) and from per-manifest `skipped` (manifest-side): the dialog shows a
    // storage-problem message, but STILL gets `createdSlugs` (the undo record for what did commit).
    let fatal: string | null = null;
    let committing = false; // serializes the async commit drain (commits are awaited and must land in order)

    // Commit every in-order settled slot we can, in `selected` order. Reentrancy-guarded: a fetch settling
    // during an in-flight commit re-enters here, finds the guard up, and returns — the running drain picks
    // its slot up on the next loop turn (settled flags are monotonic and re-read every iteration, and the
    // guard can only be up while some worker awaits this drain, so no settled slot is ever left undrained).
    const drainCommits = async (): Promise<void> => {
      if (committing) return;
      committing = true;
      try {
        while (nextCommit < total && slots[nextCommit]!.settled) {
          if (!sameLibrary()) break;
          if (signal?.aborted) { cancelled = true; break; } // check BEFORE each commit (PLAN §6 cancel)
          if (fatal) break; // a prior commit hit a storage failure — stop the batch (see `fatal` above)
          const i = nextCommit;
          const ref = selected[i]!;
          const { plan, reason } = slots[i]!;
          if (plan) {
            let mintedSlug: string | null = null; // set by onCreated the instant newExhibit succeeds
            try {
              const slug = await createExhibitFromPlan(plan, plan.title, { summary: "From: " + ref.trail.join(" › "), onCreated: (s) => { mintedSlug = s; }, navigate: false });
              createdSlugs.push(slug);
              if (plan.leftOut) incomplete.push({ title: plan.title, leftOut: plan.leftOut });
            } catch (e) {
              // The commit threw — a STORAGE-side failure, not a manifest-side one. ctx.newExhibit may have
              // ALREADY minted the exhibit before the append rejected, so this slot must NEVER be retried:
              // advance past it and mark the batch fatal so no further slot commits. The function still
              // RETURNS its summary — a poisoned store never makes this reject.
              // ORPHAN SWEEP: if the exhibit WAS minted (mintedSlug set), record its slug in createdSlugs so
              // the undo batch removes the half-imported exhibit; if newExhibit itself threw, mintedSlug is
              // null → nothing to sweep. createdSlugs and skipped OVERLAP by design for a fatal slot —
              // createdSlugs = "slugs undo should remove", skipped = "manifests that didn't fully import";
              // a slot that minted an exhibit then failed its append is BOTH.
              if (mintedSlug) createdSlugs.push(mintedSlug);
              fatal = e instanceof Error ? e.message : String(e);
              skipped.push({ id: ref.id, ...(ref.label !== undefined ? { label: ref.label } : {}), reason: "Couldn't save this exhibit to this device — import stopped." });
              nextCommit++; // step past the poisoned slot BEFORE bailing so no re-entrant drain retries it
              onProgress?.(nextCommit, total);
              break;
            }
          } else {
            skipped.push({ id: ref.id, ...(ref.label !== undefined ? { label: ref.label } : {}), reason });
          }
          nextCommit++;
          onProgress?.(nextCommit, total);
        }
      } finally {
        committing = false;
      }
    };

    let cursor = 0; // shared next-to-fetch index across the pool
    const worker = async (): Promise<void> => {
      while (true) {
        if (!sameLibrary()) return;
        if (signal?.aborted) { cancelled = true; return; } // check BETWEEN jobs (PLAN §6 cancel)
        if (fatal) return; // a commit hit a fatal storage failure — stop launching new fetches
        const i = cursor++;
        if (i >= total) return;
        const ref = selected[i]!;
        const cached = planCache?.get(ref.id);
        if (cached) {
          slots[i] = { plan: cached, reason: "", settled: true };
        } else {
          let reason = "";
          // Conditional-spread `signal` (not `{ signal }`) to satisfy exactOptionalPropertyTypes — an
          // explicitly-undefined optional property is a type error under the .ts gate (tsc --noEmit).
          const plan = await fetchManifestPlan(ref.id, { onError: (m) => { reason = m; }, ...(signal ? { signal } : {}) });
          slots[i] = { plan, reason: plan ? "" : (reason || "Couldn't import this manifest."), settled: true };
        }
        await drainCommits();
      }
    };

    await Promise.all(Array.from({ length: Math.min(4, total) }, () => worker()));
    await drainCommits(); // flush any tail the reentrancy guard deferred (a no-op if the pool already drained)
    // Asked again here: a save that waited for the change-over stored the other library, and reports success.
    return { createdSlugs: sameLibrary() ? createdSlugs : [], skipped, incomplete, cancelled, fatal, inOpenLibrary: sameLibrary };
  }
  // CSV → notes bulk import (contributor-broadening ⑥ sub-cycle A, Archie-79c0): authors who live in
  // Excel/Sheets annotate THERE (object,x,y,w,h,comment[,tags][,reading]) and bulk-load through the
  // SAME createNote path the seeds use. Skip-and-tally per row; fix-and-retry deduped on target+comment.
  // `mapping` (optional, Archie-96e6): the shared ColumnMapper's role→column map for a NONconforming
  // header — App.svelte only passes it when csvHeaderConforms said no, so the zero-config path is
  // untouched. A role the mapping names is read by index; every other role still resolves by name.
  async function importNotesCsv(file: File, mapping?: CsvColumnMapping) {
    if (file.size > LOCAL_TEXT_IMPORT_MAX_BYTES) {
      ctx.setImportNote(`“${file.name}” is too large (${Math.round(file.size / (1024 * 1024))} MB) to import as notes — check it's really a CSV of your annotations.`, "problem");
      return;
    }
    const session = ctx.session();
    const { planCsvImport } = await import("./csv-import.js");
    const plan = planCsvImport(
      await file.text(),
      {
        objects: ctx.objects().map((o) => ({ id: o.id, label: o.label, ...(o.mediaType ? { mediaType: o.mediaType } : {}) })),
        readings: ctx.currentReadings().map((r) => ({ id: r.id, name: r.name })),
        currentObjectId: ctx.currentObjectId(),
      },
      mapping,
    );
    const keyFor = (target: unknown, comment: string) => `${JSON.stringify(target)}|${comment}`;
    // The note's COMMENT body: the first TextualBody that isn't a tag (purpose !== "tagging"). The typed
    // predicate narrows W3CBody → W3CTextualBody so `.value` is in scope (App's inline version relied on
    // the .svelte file not being typechecked; the extracted .ts module is).
    const commentValue = (body: typeof session.entries[number]["body"]): string => {
      const arr = Array.isArray(body) ? body : body ? [body] : [];
      const b = arr.find((x): x is W3CTextualBody => x.type === "TextualBody" && x.purpose !== "tagging");
      return b?.value ?? "";
    };
    const existing = new Set(session.entries.map((e) => keyFor(e.target, commentValue(e.body))));
    let imported = 0, dup = 0;
    session.batch(() => {
    for (const n of plan.notes) {
      const [x, y, w, h] = n.region;
      // ADR-0026 note (review of f344114): a user-supplied `objectId` here is target-AUTHORING, not a
      // migration input — the note is being attached to whatever object the id names. A pasted LEGACY
      // `o<n>` in a migrated library therefore DANGLES (points at nothing), it does not resurrect an
      // object — the same read-time tolerance every `archie:` ref has. This is a pre-existing contract;
      // flagged for a future id-validation/normalization pass, no behavior change here.
      const target = rectSel(ctx.canvasIdOf(n.objectId), x, y, w, h);
      const k = keyFor(target, n.comment);
      if (existing.has(k)) { dup++; continue; }
      existing.add(k);
      session.createNote({
        target,
        body: [
          { type: "TextualBody", value: n.comment, purpose: "commenting" },
          ...n.tags.map((t) => ({ type: "TextualBody" as const, value: t, purpose: "tagging" as const })),
        ],
        ...(n.reading ? { reading: n.reading } : {}),
      });
      imported++;
    }
    });
    if (imported > 0) ctx.bump(); // rev + dirty + scheduleSave (a template stays playground-only per save()'s gate)
    // Coordinate-free rows (no x,y,w,h) stage for "Place on image" instead of importing — they can't enter the
    // log without geometry (session.ts). addPendingNotes dedups + persists, returning the NEW count.
    const staged = ctx.addPendingNotes(plan.pending);
    dup += plan.pending.length - staged;
    // Compose ONE message across the three buckets (mirrors addFiles' parts idiom) so a mixed CSV reads cleanly.
    const parts: string[] = [];
    if (imported > 0) parts.push(`Added ${imported} note${imported === 1 ? "" : "s"} from your CSV.`);
    else if (staged === 0 && dup + plan.skipped.length > 0) parts.push(NONE_ADDED);
    if (dup > 0) parts.push(alreadyHere(dup));
    if (staged > 0) parts.push(`${staged} note${staged === 1 ? " waits" : "s wait"} under “To place” until you draw ${staged === 1 ? "its region" : "their regions"}.`);
    if (plan.skipped.length > 0) parts.push(`Skipped ${plan.skipped.length}: ${plan.skipped.slice(0, 3).map((s) => `line ${s.row}: ${s.reason}`).join("; ")}${plan.skipped.length > 3 ? "; …" : ""}`);
    // Skipped rows, or a CSV that yielded nothing at all, are outcomes the user needs to act on — not ✓.
    ctx.setImportNote(parts.length > 0 ? parts.join(" ") : "That CSV had no notes to add.",
      plan.skipped.length > 0 || parts.length === 0 ? "problem" : "ok");
  }
  // W3C/WADM annotation import (contributor-broadening ⑦ slice A): an AnnotationPage from Archie's own
  // publish, Recogito, or any standard WADM producer lands on this exhibit — re-anchored by the
  // /canvas/<id> tail, selector + bodies verbatim, deduped like the CSV path.
  async function importNotesWadm(file: File) {
    if (file.size > LOCAL_TEXT_IMPORT_MAX_BYTES) {
      ctx.setImportNote(`“${file.name}” is too large (${Math.round(file.size / (1024 * 1024))} MB) to import as notes — check it's really a notes file.`, "problem");
      return;
    }
    const session = ctx.session();
    let json: unknown;
    try { json = JSON.parse(await file.text()); }
    catch { ctx.setImportNote(`Couldn't read “${file.name}” — it isn't a valid notes file.`, "problem"); return; }
    const plan = planWadmImport(json, { objectIds: new Set(ctx.objects().map((o) => o.id)) });
    const keyFor = (target: unknown, body: unknown) => `${JSON.stringify(target)}|${JSON.stringify(body)}`;
    const existing = new Set(session.entries.map((e) => keyFor(e.target, e.body ?? [])));
    let imported = 0, dup = 0;
    session.batch(() => {
    for (const n of plan.notes) {
      // ADR-0026 note (review of f344114): as in importNotesCsv, `n.objectId` is target-AUTHORING —
      // planWadmImport already gates it against the exhibit's live object ids, and a pasted legacy id
      // that no longer matches simply dangles (no resurrection). Pre-existing contract; a future
      // id-validation pass may normalize/reject, but this migration wiring changes nothing here.
      const target = { type: "SpecificResource" as const, source: ctx.canvasIdOf(n.objectId), selector: n.selector };
      const k = keyFor(target, n.body);
      if (existing.has(k)) { dup++; continue; }
      existing.add(k);
      session.createNote({ target, body: n.body }); // typed by the planner's rebuild — no casts
      imported++;
    }
    });
    if (imported > 0) ctx.bump();
    const head = imported === 0 ? NONE_ADDED : `Added ${imported} note${imported === 1 ? "" : "s"}.`;
    const dupNote = dup > 0 ? ` ${alreadyHere(dup)}` : "";
    ctx.setImportNote(plan.skipped.length > 0
      ? `${head}${dupNote} Skipped ${plan.skipped.length}: ${plan.skipped.slice(0, 3).map((s) => `#${s.index}: ${s.reason}`).join("; ")}${plan.skipped.length > 3 ? "; …" : ""}`
      : head + dupNote,
      plan.skipped.length > 0 ? "problem" : "ok"); // same rule as the CSV path: a skip is not a clean ✓
  }
  // Replace the stored library with a loaded one (the shared body of "Open zip" + "Open folder"). The incoming
  // library is written whole beside the old one, and one write then makes it the stored library (ADR-0027). So
  // a failure anywhere, or a page that dies, leaves the old library as it was, on screen too; this then throws.
  // `srcFs` is the tree the library was loaded from. Its media and section history are not in `loaded`.
  // Resolves to the media files that the source could not give. They are absent in the new library, so its
  // copy there must not be saved over.
  async function replaceProjectFrom(loaded: LoadedLibrary, srcFs?: Filesystem): Promise<{ missing: string[] }> {
    // Studio always has a current exhibit.
    if (loaded.library.exhibits.length === 0) throw new NotAnArchieLibraryError("That library has no exhibits, so there is nothing to open. Your library was not changed.");
    assertMayPersist();
    let staged: StagedLibrary | null = null;
    let missing: string[] = [];
    try {
      staged = await stageLibrary();
      // libraryToWorking is the inverse of workingToLibrary. Provenance does not round-trip: a Library object
      // has no EXIF transform.
      let meta = libraryToWorking(loaded.library), text: string | null = null;
      if (staged) {
        missing = await writeLibrary(staged.dir, loaded, meta, srcFs);
        // ADR-0026 trigger 2 (adoption): the incoming object ids may be of the legacy scheme. They are
        // migrated before the change-over, so no page ever starts on a library that is half-way.
        await migrateLibraryDir(staged.dir);
        text = await readLibraryText(staged.dir);
        meta = JSON.parse(text!) as LibraryMeta;
      }
      const old = ctx.lib.meta.exhibits.flatMap((e) => [`ann:${e.slug}`, `structure:${e.slug}`]);
      await holdSaves([FOLDER_QUEUE, "library-meta", "pending-notes", ...old], async () => {
        await staged?.commit();
        // At once after it: a save that ran in between would put the old library's text into the new one.
        libraryIsStored(text);
        unparkLibrary(); // an edit of the old library
        ctx.lib.setMeta(meta);
        ctx.finishReplace();
      });
    } catch (e) {
      await staged?.discard();
      throw (e as Error | null)?.name === "QuotaExceededError"
        ? new Error("there is not enough space to store it beside your present library, which stays until the new one is complete", { cause: e })
        : e;
    }
    void removeOldLibraries().catch((e: unknown) => console.warn("[store] the replaced library could not all be removed; the next start tries again", e));
    return { missing };
  }
  /** Write all of a loaded library into the empty directory `dir`, in the layout of the store. */
  async function writeLibrary(dir: FsDirectory, loaded: LoadedLibrary, meta: LibraryMeta, srcFs?: Filesystem): Promise<string[]> {
    const author = ctx.author();
    const source = await srcFs?.root();
    const missing: string[] = [];
    for (const { slug, id } of loaded.library.exhibits) {
      const home = await exhibitDir(dir, slug, true);
      await new AnnotationSession(author, loaded.logs[slug] ?? []).save(await home.getDirectory("annotations", { create: true }), { baseUrl: ctx.baseUrl });
      if (!source) continue;
      // Written whenever the source has it, and not only with archie.structureRevlog on: a published library
      // must keep its section history through a default reopen.
      const { log, corrupt } = await readIncomingStructure(source, slug, id);
      if (corrupt.length > 0) console.warn(`[structure] ${slug}: ${corrupt.length} incoming structure page(s) couldn't be read and were skipped`, corrupt);
      if (log.length > 0) await writeStructure(await home.getDirectory("structure", { create: true }), "working", log);
      missing.push(...await copyMediaFrom(source, dir, slug));
    }
    if (missing.length > 0) console.warn("[open] the source could not give these media files", missing);
    await writeLibraryText(dir, JSON.stringify(meta, null, 2));
    return missing;
  }
  // Open a published .archie.zip as the project — the symmetric inverse of Download: read it via
  // loadLibrary, then REPLACE the current OPFS project with its structure + per-exhibit logs.
  // Destructive ⇒ confirm-gated. Returns the loaded library on success (App finishes binding + nav), null when
  // the person kept their own. Throws when it could not be opened.
  async function openZip(file: File): Promise<{ loaded: LoadedLibrary; missing: string[] } | null> {
    // openArchieLibrary (@render/core) is the canonical untrusted-zip open seam (ISSUES.md Issue 5):
    // ZipFilesystem.fromZip's zip-bomb caps (ZIP_LIMITS) AND validateArchieMarker's ADR-0020 reject
    // both throw a specific, user-facing message, which App shows (SILENCE row, tend Issue 4).
    const srcFs = await openArchieLibrary(file);
    const loaded = await loadLibrary(srcFs);
    if (!(await ctx.confirmReplace(loaded, file))) return null;
    const { missing } = await replaceProjectFrom(loaded, srcFs);
    // ⑧ (Archie-59a8): the summary panel — who wrote what in the copy you just opened.
    ctx.setCollabNote(collabSummaryText(file.name, collabBreakdown(loaded.logs, ctx.author())));
    // Freshness watermark (Archie-abf9, decision Archie-d71c part 3c): a merge/import from a colleague
    // just landed — snapshot each imported exhibit's others'-note count so the library card can show
    // "N new notes" next time. App-local localStorage only (import-freshness.ts); never
    // touches the model.
    for (const [slug, log] of Object.entries(loaded.logs)) recordImportFreshness(slug, log, ctx.author());
    return { loaded, missing };
  }

  return {
    imageDims, appendObject, addObject, addUrlObjects, addMapObject, addObjectFromFile, addFiles,
    newExhibitFromFolder, newExhibitFromManifest, addManifestToExhibit, fetchManifestPlan, fetchCollectionPreview, newExhibitsFromCollection,
    importNotesCsv, importNotesWadm, replaceProjectFrom, openZip,
  };
}
