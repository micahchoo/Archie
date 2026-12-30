// Object / library ingest flows (the DOMINO cut out of App.svelte). The five object-add paths (file
// import, URL add, AV import, map add, folder/manifest exhibit creation) plus the bulk-note imports
// (CSV / WADM) and the destructive library-replace (open-zip / open-folder). The PURE planners already
// live in folder-import.ts / iiif-import.ts / csv-import.ts / wadm-import.ts; this is the effectful glue
// that wires a planner to the live session + OPFS store. Factored as a `create*(ctx)` factory (cf.
// publish-flows.svelte.ts / binding-store.svelte.ts): every component-scope dependency arrives through
// an explicit IngestContext — store handles, reactive getters, and state setters — so nothing closes
// over App's module scope. App constructs the context once and spreads the returned flows.
import { isTauri } from "@render/core/is-tauri";
import {
  AnnotationSession, toWorkingAddresses, loadLibrary, openArchieLibrary, libraryToWorking, libraryForDisk, nameForDisk, mintObjectId,
  mediaTypeFromSource, readExifOrientation, isOrientationNoop, orientationTransform, MAX_MASTER_DIM, THUMB_PREFIX,
  readExifCaptureDate, mapLimit, writeStructure, withoutPixelUnit,
  type Filesystem, type FsDirectory,
  type ClientId, type XyzTileSource, type W3CTarget, type W3CTextualBody,
  type WorkingObjectMeta as ObjectMeta,
  NotAnArchieLibraryError,
} from "@render/core";
// Worker-backed bakes (perf 2026-07-24): identical semantics to bake.ts, off the UI thread. In an
// environment without Worker/OffscreenCanvas (the vitest run) each one delegates straight back to
// bake.ts, so `vi.mock("./bake.js")` still intercepts the image path transitively.
import { THUMB_DIM, TURNED_QUALITY } from "./picture-canvas.js";
import { bakeDisplayMasterAsync, downscaleIfNeededAsync, bakeThumbnailAsync } from "./bake-async.js";
import { headerEdge } from "./image-size.js";
import { isTiffMime, transcodeTiff } from "./tiff-transcode.js";
import { probeAvFile } from "./av-probe.js";
import {
  saveAssetFile, saveOriginalFile, saveThumbFile, copyMediaFrom, exhibitDir, readLibraryText, writeLibraryText,
  ASSET_PREFIX, type ExhibitMeta, type LibraryMeta, type ObjectProvenance,
} from "./store.js";
import { willStore } from "./storing.js";
import { openLibraryId } from "./open-library.js";
import { removeOldLibraries, stageLibrary, type StagedLibrary } from "./library-swap.js";
import { libraryIsStored, unparkLibrary } from "./parked-library.js";
import { readIncomingStructure } from "./structure-import.js";
import { importStarts } from "./stopped-imports.js";
import { folderNameFrom, inferredMime, leftOutMessage, leftOutOf, planFolderImportGroups, planOneExhibit } from "./folder-import.js";
import { manifestToExhibit, ManifestImportError, classifyIiifDocument, labelToString, leftOutNote, type LeftOut, type ManifestPlan } from "./iiif-import.js";
import { traverseCollection, urlSegment, type DiscoveredManifest, type TraverseResult } from "./collection-import.js";
import { readText } from "./table-source.js";
import type { CsvColumnMapping, CsvPendingNote } from "./csv-import.js";
import { planWadmImport } from "./wadm-import.js";
import { createImportRunTracker, type ImportRun, type ImportTone, type IngestStatus } from "./ingest-activity.js";
import { openedText } from "./collab.js";
import { someNames } from "./file-names.js";
import { cannotPlay, didNotPlay, playsNowhere } from "./cannot-play.js";
import { recordImportFreshness } from "./import-freshness.js";
import { LOCAL_TEXT_IMPORT_MAX_BYTES } from "./import-limits.js";
import { rectSel } from "./seed-data.js";
import { assertMayPersist, enqueueSave, FOLDER_QUEUE, holdSaves, mayPersist, ReadOnlyTabError } from "./save-queue.svelte.js";
import { TYPING_QUEUE } from "./typing-draft.svelte.js";
import { requestPersistence } from "./storage-quota.svelte.js";
import { migrateLibraryDir } from "./migrate-ids.js";
import { NotStoredError, type LibraryStore } from "./library-meta.svelte.js";
import type { UndoWire } from "./undo-wire.js";

type LoadedLibrary = Awaited<ReturnType<typeof loadLibrary>>;

/** The name of a file as storage writes it, after the id of its item. The browser's store takes any length, but a disk takes
 *  255 bytes, so a linked folder or a website could not be written. The ending stays, because it says what the file is. The
 *  rest leaves room for what a move, a turn or a copy puts around it. The whole name is still in the title. */
function storedName(name: string): string {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, "_"), ending = /\.[^.]{1,10}$/.exec(safe)?.[0] ?? "";
  return safe.slice(0, safe.length - ending.length).slice(0, 100) + ending;
}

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
/** How long an image server may take until the size is known. A stop costs the item its size for good, so it is long. */
const IMAGE_SIZE_TIMEOUT_MS = 20_000;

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
  /** Another tab took over editing before the end: what to say. */
  takenOver?: string;
  /** Ask it at any time: is the library that the exhibits went into still the open one? Undo removes them by
   *  address, and another library can have exhibits at the same addresses. */
  inOpenLibrary: () => boolean;
};

/** The result of a folder that became several exhibits. Like CollectionImportOutcome, and for the same dialog. */
export type FolderImportOutcome = Pick<CollectionImportOutcome, "createdSlugs" | "cancelled" | "fatal" | "takenOver" | "inOpenLibrary"> & {
  /** How many files the exhibits have now. */
  files: number;
  /** One sentence for each kind of thing that went wrong. */
  troubles: string[];
  /** The exhibit that was being filled when the person stopped the import. */
  cut: { title: string; added: number; of: number } | null;
};

// Binary-asset persistence routes through the save-queue (ISSUES.md Issue 26 / docs/state/ASSETQ.md): the
// queue header promises "NO failure is silent," but the OPFS asset writers (store.ts saveAssetFile /
// saveOriginalFile / saveThumbFile) were called directly, so nobody heard of a failed write.
// enqueueSave NEVER throws — it returns false on failure — so the caller MUST branch on the boolean and
// refuse to append the object on false; that preserves the reference-after-bytes invariant (a
// library.json ref only lands once its bytes did), and the import's message counts the refused file.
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
/** `mute`: it was added, but this browser refused to play it. */
type AddFileResult = { added: boolean; note?: string; reason?: AddFileRefusal; mute?: boolean };

// What the two note imports say when nothing came of a file.
const NONE_ADDED = "No notes were added.";
const waitsToPlace = (n: number): string => `${n} note${n === 1 ? " waits" : "s wait"} under “To place” until you draw ${n === 1 ? "its region" : "their regions"}.`;
/** Every version of the notes that the exhibit has: a note from a file is still that note after somebody corrected it.
 *  Not of a note that is gone, by Undo or because the author deleted it: who opens the file again asks for its notes. */
const versionsHere = (session: Pick<UndoWire, "notes" | "entries">) => {
  const here = new Set(session.notes().map((n) => n.logicalId));
  return session.entries.filter((e) => here.has(e.logicalId));
};
const alreadyHere = (n: number) => `${n} ${n === 1 ? "is" : "are"} already here.`;

/** One clause per reason, so that a batch which loses 200 files reads as one sentence that names the cause. The files
 *  are named too, three of them and a number: who gave Archie fifty scans has to know which two to scan again. */
const REFUSAL_COPY: Record<AddFileRefusal, (names: string[]) => string> = {
  unsupported: leftOutMessage,
  unreadable: (f) => f.length === 1
    ? `Couldn't read ${someNames(f)} from this device — it may have been moved or renamed since you chose it.`
    : `${f.length} files couldn't be read from this device: ${someNames(f)}. They may have been moved or renamed since you chose them.`,
  undecodable: (f) => f.length === 1
    ? `${someNames(f)} isn't a readable image — the file may be damaged, or in a format this browser can't open.`
    : `${f.length} images couldn't be read: ${someNames(f)}. The files may be damaged, or in a format this browser can't open.`,
  storage: (f) => f.length === 1
    ? `${someNames(f)} wasn't added, because it couldn't be stored on this device. Free some space, then add it again.`
    : `${f.length} files weren't added, because they couldn't be stored on this device: ${someNames(f)}. Free some space, then add them again.`,
};

/** Fold a batch's per-file refusals into at most three clauses (the file's established `; …` cap idiom).
 *  Callers pass every refusal in order; identical reasons merge. Returns [] when nothing was refused. */
function refusalSentences(refusals: ReadonlyArray<{ reason: AddFileRefusal; name: string }>): string[] {
  const byReason = new Map<AddFileRefusal, string[]>();
  for (const r of refusals) byReason.set(r.reason, [...(byReason.get(r.reason) ?? []), r.name]);
  const out = [...byReason].map(([reason, names]) => REFUSAL_COPY[reason](names));
  // Past three distinct reasons the sentence stops being readable; the per-file console.warn each refusal
  // already emits is the full record, so nothing is lost — only the band's rendering is capped.
  return out.length > 3 ? [...out.slice(0, 3), "…"] : out;
}
const lostTone = (refusals: ReadonlyArray<{ reason: AddFileRefusal }>): ImportTone => (refusals.some((r) => r.reason === "storage") ? "full" : "problem");
/** Persist one exhibit's asset bytes through the queue (serialized per exhibit). False = write failed; the
 *  caller must NOT append the referencing object. The message of the import is the one place that says so:
 *  nothing that the author made is at risk, so the save status does not speak of it (`told`). */
async function persistAsset(slug: string, write: () => Promise<void>): Promise<boolean> {
  requestPersistence(); // one-shot, first asset write: ask the engine to exempt this origin from eviction
  return enqueueSave(`assets:${slug}`, "Media", write, { told: true });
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

/** What came of a run of files, and what there is to say about it. */
type Tally = { added: number; unexplained: number; notAttempted: number; refusals: { reason: AddFileRefusal; name: string }[]; advice: string[]; unplayable: string[]; mute: string[] };
const newTally = (): Tally => ({ added: 0, unexplained: 0, notAttempted: 0, refusals: [], advice: [], unplayable: [], mute: [] });
/** One sentence for each kind of loss, with its cause. Only a failure that nothing could classify is a bare count. */
function troublesOf(t: Tally): string[] {
  const film = cannotPlay(t.unplayable), mute = didNotPlay(t.mute, isTauri());
  return [
    ...refusalSentences(t.refusals),
    ...(t.notAttempted > 0 ? [STOPPED_EARLY(t.notAttempted)] : []),
    ...(t.unexplained > 0 ? [`${t.unexplained} file${t.unexplained === 1 ? "" : "s"} couldn't be added, for no reason Archie could identify.`] : []),
    ...(film ? [`${film.heading}. ${film.what}`] : []),
    ...(mute ? [mute] : []),
  ];
}
const filesWord = (n: number) => `${n} file${n === 1 ? "" : "s"}`;

/** The library that the import wrote to is gone, so a count of files in it would mislead. */
const LIBRARY_REPLACED = "Another library was opened, so the import stopped. Your last library had only a part of the files.";

/** Another tab has the writer role, and every write of this one is refused. Only the other tab knows what is stored. */
const TAKEN_OVER = "Another tab took over editing, so this import has ended. That tab says how much of it is there. What you see here can be more, and is not stored. Add the rest in the other tab.";
const isTakenOver = (): boolean => !mayPersist();

/** Everything the ingest flows touch in App.svelte's reactive scope, passed explicitly. Reactive reads
 *  are getters (so the flow sees the live value at call time); mutations are setters/store methods. */
export interface IngestContext {
  baseUrl: string;
  lib: LibraryStore;
  /** These items are in the exhibit now, also when they are not stored yet. */
  onAdded?: (ids: readonly string[]) => void;
  /** The author took back what came so far, so the import ends, as when its exhibit is deleted. */
  isStopped?: () => boolean;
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
   *  note and RESOLVE, so rejection is not the signal. Only the producer knows. `item`: the id of the one item
   *  that the message is about, so that it can lead there. */
  setImportNote: (s: string, tone?: ImportTone, item?: string) => void;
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
   *  renders at the Library view). `newExhibit` = this + openExhibit. The exhibit is created whole, in one save:
   *  when that save fails, nothing of it stays, and this throws.
   *  `before` hears the address just before the exhibit is stored under it. */
  newExhibitInLibrary: (title: string, content: Partial<ExhibitMeta>, before?: (slug: string) => unknown) => Promise<string>;
  openExhibit: (slug: string) => Promise<unknown>;
  /** rev++ / dirty / scheduleSave — fired after a bulk note import. */
  bump: () => void;
  /** Another library is stored now, and `lib.meta` is that one: let go of all that belonged to the old one,
   *  and land on the first exhibit at the Library scale. Synchronous, so that nothing sees a part of each. */
  finishReplace: () => void;
  /** Ask before `incoming`, from the file `from`, takes the place of the library that is here. */
  confirmReplace: (incoming: LoadedLibrary, from: { name: string; fs: Filesystem }) => Promise<boolean>;
  /** Ask before `notes` places go on these pictures, which were turned here: their file does not say how they stood. */
  confirmTurned: (labels: readonly string[], notes: number) => Promise<boolean>;
  alert: (msg: string) => void;
  /** Desktop-only (Tauri) native image fetch (plugin-http → a same-origin blob: URL): the webview's own
   *  <img> dimension probe fails on CORS-restricted / redirecting hosts. Injected only under isTauri();
   *  absent on web → imageDims uses the plain <img> probe, byte-identical to before (Archie-fada). */
  fetchRemoteAsBlobUrl?: (url: string) => Promise<string>;
}

/** What the open seam says of a zip that nobody made with Archie, for a person who has photos in it. */
const ORDINARY_ZIP = "It is an ordinary zip file, not an Archie library. If it has photos in it, unzip it first. Then add the photos, or their folder, to an exhibit.";
const isForeignZip = (e: unknown): boolean => e instanceof NotAnArchieLibraryError && e.message.startsWith("This file isn't an Archie library");

export function createIngestFlows(ctx: IngestContext) {
  // ALL ticking flows go through this tracker, never ctx.setImportStatus directly: every ingest call
  // site is fire-and-forget, so two runs can overlap, and with four flows writing the one unkeyed
  // slot their ticks alternated in the band and the first `finally` to fire blanked the survivor
  // mid-run. The tracker (ingest-activity.ts) keys each run and lets the oldest reported one lead.
  const importRuns = createImportRunTracker(ctx.setImportStatus);
  /** An import of items into one exhibit, whose address is asked for at the first tick. */
  function beginItems(slugOf: () => string): ImportRun {
    const run = importRuns.begin();
    let left: ReturnType<typeof importStarts> | undefined;
    return {
      tick(s) {
        if (!left) { const slug = slugOf(); left = importStarts({ slug, before: exhibitBySlug(slug)?.objects.length ?? 0, total: s.total }); }
        run.tick(s);
      },
      end() { left?.end(); run.end(); },
    };
  }
  // Best-effort natural dimensions (IIIF wants them); resolves null if the URL can't be loaded. On desktop
  // a CORS-restricted / cross-origin-redirecting host fails the plain <img> probe (onerror → null), so when
  // a native fetcher is injected (ctx.fetchRemoteAsBlobUrl — Tauri only) pull the bytes through native http
  // to a same-origin blob: URL and probe THAT. Local / blob: / data: sources and the web build (no fetcher)
  // take the plain <img> path unchanged; a native-fetch throw also falls back to it, so it's never worse.
  // `shownNext`: the page is about to show this picture, so its download goes on, and the page joins it.
  const imageDims = async (src: string, shownNext = false): Promise<{ w: number; h: number } | null> => {
    const seen = await probeImage(src, shownNext);
    return typeof seen === "string" ? null : seen;
  };
  /** "none": there is no picture that a browser can show. "slow": nobody knows, because the server did not answer. */
  async function probeImage(src: string, shownNext: boolean): Promise<{ w: number; h: number } | "none" | "slow"> {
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
      return await new Promise<{ w: number; h: number } | "none" | "slow">((resolve) => {
        const img = new Image();
        const size = () => ({ w: img.naturalWidth, h: img.naturalHeight });
        const settle = (dims: { w: number; h: number } | "none" | "slow") => {
          clearInterval(watch);
          clearTimeout(limit);
          img.onload = img.onerror = null;
          resolve(dims);
        };
        // The browser knows the size after the first bytes, turned as EXIF says. No event tells it, so look.
        const watch = setInterval(() => {
          if (!img.naturalWidth || !img.naturalHeight) return;
          settle(size());
          if (!shownNext) img.src = ""; // stops the download
        }, 25);
        // A server can take the question and never answer. The item is then added without its size, as for an
        // image that does not load. Waiting on would add nothing, and hold back the links after it.
        const limit = setTimeout(() => {
          settle("slow");
          img.src = "";
        }, IMAGE_SIZE_TIMEOUT_MS);
        img.onload = () => settle(size());
        img.onerror = () => settle("none");
        img.src = probeSrc;
      });
    } finally {
      if (blobUrl) URL.revokeObjectURL(blobUrl); // release the native-fetched probe bytes (dims already read)
    }
  }
  /** The picture of a new item, for the pages of the open exhibit. Another exhibit makes its own when it opens, and
   *  nothing would let go of these before that. */
  const plate = (slug: string, id: string, picture: Blob): void => { if (slug === ctx.currentSlug()) ctx.setPlate(id, URL.createObjectURL(picture)); };
  /** Ask it later: is the library still the one that is open now? An import belongs to the library in which it
   *  began, and the next library can have an exhibit at the same address. */
  const pinLibrary = (): (() => boolean) => { const at = openLibraryId(); return () => at === openLibraryId(); };
  /** The same for one exhibit, which can also be deleted. */
  const pinExhibit = (slug: string): (() => boolean) => {
    const sameLibrary = pinLibrary();
    return () => sameLibrary() && !ctx.isStopped?.() && exhibitBySlug(slug) !== undefined;
  };
  const exhibitBySlug = (slug: string): ExhibitMeta | undefined => ctx.lib.meta.exhibits.find((e) => e.slug === slug);

  // Objects committed to library.json per durable persist while files or links come in. THE scale fix: the
  // old loops did one lib.appendObject → one whole-library.json rewrite PER object (O(N²) cumulative bytes;
  // 100 exhibits × 100 objects = ~10,000 rewrites). A batch folds a run into ONE rewrite. Chunked (not a
  // single end-of-import persist) DELIBERATELY: a single flush is O(N) bytes but a crash mid-import loses the
  // WHOLE import; chunking bounds crash-loss to <25 objects (roughly the per-object durability granularity
  // the old code paid O(N²) for) while cutting rewrites 25×. A manifest has no steps: importManifestObjects says why.
  const IMPORT_PERSIST_CHUNK = 25;
  // Large files are slow, and 25 of them can be a minute of work. So a chunk also ends at the first item that is done
  // when this time has passed since the last write. It is longer when the write itself is slow, or the writes would
  // take more than a small part of the import (Redis writes its snapshots by the same two limits, changes and seconds).
  const IMPORT_PERSIST_MS = 2000, IMPORT_PERSIST_REST = 50;

  // Object ids are library-global ULIDs (mintObjectId, object-id.ts / Archie-9ea8). A ULID is unique the
  // instant it's minted — it never reads live meta — so the old cross-flow collision risk is gone at the
  // root: a manual add (addObject / addMapObject / paste-a-file) firing mid-batch can't mint an id a batch
  // has queued-but-not-yet-flushed, because no mint site derives an id from the (batch-delayed) object set.
  // That's why there's no reservation registry here anymore: the ordinal `o${n}` mint it guarded against
  // (defect 2, superseded by Archie-9ea8) no longer exists. appendObjectIn's bare push is safe — every id
  // it's ever handed is distinct.

  /** Whether an import may make its newest object the current one: not in another exhibit, and not over an item
   *  that the author has open. Ask when it is about to happen, because an author acts while an import runs. */
  const maySteer = (slug: string): boolean => slug === ctx.currentSlug() && !ctx.itemOpen() && !ctx.isStopped?.();

  /** Put items in the exhibit, and store them. They are there before this waits, so an Undo can come before the end. */
  function append(slug: string, objects: ObjectMeta[]): Promise<void> {
    const stored = ctx.lib.appendObjects(slug, objects);
    ctx.onAdded?.(objects.map((o) => o.id));
    return stored;
  }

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
    let pending: ObjectMeta[] = [], listed: (() => void)[] = [];
    let lastId: string | null = null;
    // The one blob this batch may seed — the LAST added object's, held until flush. Seeding per add was
    // the ingest-reload defect (channel 212399b4): the master slot is SINGULAR, so every per-file
    // seedMaster evicted the object on SCREEN (revoking its blob under live OSD), sourceReadyFor(current)
    // went false, and the canvas tore down + re-minted per ingested file. Since Archie-4855 steers once
    // at flush, only the steered-to object's seed is ever consumed — so the seed moves to the steer.
    let lastSeed: { id: string; url: string } | null = null;
    let dueAt = performance.now() + IMPORT_PERSIST_MS;
    const dropSeed = () => { if (lastSeed) { URL.revokeObjectURL(lastSeed.url); lastSeed = null; } };
    const persistChunk = async (): Promise<void> => {
      if (pending.length === 0) return;
      const chunk = pending, named = listed;
      pending = []; listed = [];
      if (!stays()) return;
      if (isTakenOver()) throw new ReadOnlyTabError(TAKEN_OVER); // or items come on the screen that nobody stores
      try { await append(slug, chunk); }
      catch (e) { throw isTakenOver() ? new ReadOnlyTabError(TAKEN_OVER) : e; }
      for (const isListed of named) isListed();
    };
    return {
      /** False when the exhibit was deleted, or another library was opened: nothing more may be written for it. */
      stays,
      add(obj: ObjectMeta, isListed?: () => void, blobUrl?: string): void {
        // Keep at most ONE pending seed, and only if it belongs to the LAST object: seeding an older
        // object's blob at flush would put a never-current object in the slot — the defect again.
        dropSeed();
        if (blobUrl) lastSeed = { id: obj.id, url: blobUrl };
        pending.push(obj);
        if (isListed) listed.push(isListed);
        lastId = obj.id;
      },
      /** Ask it after each item. */
      async flushIfDue(): Promise<void> {
        const from = performance.now();
        if (pending.length === 0 || (pending.length < IMPORT_PERSIST_CHUNK && from < dueAt)) return;
        await persistChunk();
        const to = performance.now();
        dueAt = to + Math.max(IMPORT_PERSIST_MS, (to - from) * IMPORT_PERSIST_REST);
      },
      /** Persist the tail, THEN steer — once. The steer is deliberately NOT inside persistChunk: at a
       *  file count that is an exact multiple of IMPORT_PERSIST_CHUNK the tail was already drained by
       *  flushIfDue, so a steer guarded by `pending.length` would never fire at all (measured while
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
    await append(targetSlug, [obj]);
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
    const file = src.split(/[?#]/)[0]!.split("/").pop()!;
    if (playsNowhere(file)) {
      ctx.setImportNote(`Nothing was added: no browser plays “${file}”. Give the address of an MP4 (MP3 for sound).`, "problem");
      return;
    }
    const mt = mediaTypeFromSource(src); // .mp3/.mp4/… → sound/video; else image (OSD)
    const stays = pinExhibit(ex.slug);
    const seen = mt === "image" ? await probeImage(src, true) : "slow"; // only an image is looked at before it is added
    if (!stays()) return;
    // What the browser cannot show here, the item could not show either. A slow server gets the benefit of the doubt.
    if (seen === "none") {
      ctx.setImportNote(`Nothing was added: there is no picture at ${src}. A web page cannot be an item. Give the address of the picture itself; it often ends in .jpg or .png. For sound or film, it ends in .mp3 or .mp4.`, "problem");
      return;
    }
    const name = label.trim() || "Untitled object";
    await appendObject({ id, source: src, label: name, ...(seen === "slow" ? {} : { width: seen.w, height: seen.h }), ...(mt !== "image" ? { mediaType: mt } : {}) }, undefined, ex.slug);
    ctx.setImportNote(`Added “${name}” to “${ex.title}”.`, "ok", id);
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
    let added = 0, sizeless = 0;
    const sameLibrary = pinLibrary();
    const run = beginItems(() => targetSlug);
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
        if (!batch.stays()) break;
        for (const { src, label, mt, dims } of probed) {
          if (mt === "image" && !dims) sizeless++;
          batch.add({
            id: mintObjectId(),
            source: src,
            label: label.trim() || "Untitled object",
            ...(dims ? { width: dims.w, height: dims.h } : {}),
            ...(mt !== "image" ? { mediaType: mt } : {}),
          });
          added++;
        }
        await batch.flushIfDue();
      }
      await batch.flush(); // durable-before-return, same tail contract as addFiles
    } finally {
      run.end();
    }
    if (!sameLibrary()) { ctx.setImportNote(LIBRARY_REPLACED, "problem"); return; }
    const where = exhibitBySlug(targetSlug)?.title;
    if (where === undefined || added === 0) return; // the exhibit was deleted, and the links with it
    const unread = sizeless > 0 ? ` The size of ${sizeless} image${sizeless === 1 ? "" : "s"} could not be read.` : "";
    ctx.setImportNote(`Added ${added} linked image${added === 1 ? "" : "s"} to “${where}” — they stay on their server; Archie keeps the links.${unread}`);
  }
  // Add-map modal (Phase 3 / Q3 — invented UX, human-gated): a Map is an Object whose source is its tile
  // template and which carries the tileSource descriptor (medium = Map). The modal supplies template + bounds.
  async function addMapObject(m: { label: string; tileSource: XyzTileSource }) {
    const ex = exhibit();
    if (!ex) return;
    const id = mintObjectId();
    await appendObject({ id, source: m.tileSource.template, label: m.label, tileSource: m.tileSource });
    if (ctx.isStopped?.()) return;
    ctx.setImportNote(`Added “${m.label}” to “${ex.title}”.`);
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
  async function addObjectFromFile(file: File, targetSlug: string = ctx.currentSlug(), batch?: AppendBatch, turn?: Promise<void>, folder = ""): Promise<AddFileResult> {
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
    const place = async (made: ObjectMeta, isListed: () => void, blobUrl?: string): Promise<void> => {
      const named = { ...made, fileName: file.name };
      const obj = folder ? { ...named, metadata: [{ property: "dcterms:isPartOf", label: "Folder", value: folder }] } : named;
      if (batch) return batch.add(obj, isListed, blobUrl);
      await appendObject(obj, blobUrl, slug);
      isListed();
    };
    const safe = storedName(file.name);

    // AV INGEST (§152 gate lifted 2026-05-26, user): store an audio/video file as an OPFS asset.
    // It renders in AvEditor (WaveSurfer waveform for audio · <video> for video). Local blob → no CORS on decode.
    if (file.type.startsWith("audio/") || file.type.startsWith("video/")) {
      if (!(await myTurn())) return { added: false }; // one recording at a time
      const mediaType: "sound" | "video" = file.type.startsWith("video/") ? "video" : "sound";
      const avName = `${id}-${safe}`;
      // Bytes THROUGH the queue, then the object (reference-after-bytes): a failed write is now visible
      // in the import message AND aborts the add, so library.json never references bytes that didn't land.
      const isListed = await willStore(slug, id, { source: `${ASSET_PREFIX}${avName}`, thumbnail: `${THUMB_PREFIX}${avName}` });
      const refused = await store(() => saveAssetFile(slug, avName, file));
      if (refused) return refused;
      // Archie-0c7f: pull a poster frame + duration/dimensions (docs/thumbnail-mitigations.md gap 1 —
      // video plates rendered BLACK because nothing was ever extracted here). Same posture as the image
      // thumbnail below: through persistAsset, but never blocking — an AV
      // file whose codec this engine lacks still imports, just without a plate. probeAvFile resolves
      // rather than throwing and bounds its own waits, so a bad file cannot wedge the import queue.
      let avThumb: string | undefined;
      // In WebKitGTK a canvas gets noise from a video, which may be memory that nobody filled (ADR-0035).
      const native = isTauri() && navigator.platform.startsWith("Linux");
      const probe = await probeAvFile(file, mediaType === "video" ? "video" : "audio", undefined,
        native ? async (seconds, height) => (await import("./film-poster.js")).filmPoster(slug, avName, seconds, height) : undefined);
      if (probe.poster && !(await store(() => saveThumbFile(slug, avName, probe.poster!)))) {
        avThumb = `${THUMB_PREFIX}${avName}`;
        plate(slug, id, probe.poster);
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
        // The desktop plays the stored file, as after a restart: WebKitGTK holds a blob: in memory, and one of 2.5 GB fails (ADR-0035).
      }, isListed, isTauri() ? undefined : URL.createObjectURL(file));
      return {
        added: true,
        ...(probe.refused ? { mute: true } : {}),
        ...(file.size > LARGE_MEDIA_BYTES ? { note: `“${file.name}” is large (${Math.round(file.size / (1024 * 1024))} MB). For very large recordings, paste a link instead — it keeps your library small.` } : {}),
      };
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

    // A canvas writes a PNG for a kind that it cannot write, such as a WebP in WebKitGTK. The name says what the file is.
    if (master.type === "image/png" && masterMime !== master.type) {
      masterMime = master.type;
      name = `${id}-${safe.replace(/\.[^.]+$/, "")}.png`;
    }

    // Drawn again, so it has pixels only: put the credits back. For a TIFF and a picture over the size limit this is
    // the only copy that Archie keeps.
    if (master.size !== file.size) {
      const drawn = master;
      master = await import("./location/credits.js").then((m) => m.withCredits(drawn, file)).catch((e: unknown) => {
        console.warn(`[ingest] the credits of ${file.name} stay behind`, e);
        return drawn;
      });
    }

    // WRITE PHASE, from here on in the order of the files.
    if (!(await myTurn())) return { added: false };
    // Through the queue: a failed original write aborts the add (no provenance ref to absent bytes).
    const originalName = provenance?.originalName;
    const isListed = await willStore(slug, id, { source: `${ASSET_PREFIX}${name}`, thumbnail: `${THUMB_PREFIX}${name}`, provenance });
    const refused = (originalName !== undefined ? await store(() => saveOriginalFile(slug, originalName, file)) : null)
    // Master bytes THROUGH the queue, before appendObject (reference-after-bytes): a failed write is
    // told in the import message AND aborts the add — library.json never references an asset that didn't land.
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
      // Through the queue, but NON-blocking: a thumbnail is a pure optimization, so a
      // failed thumb write never aborts the import — the object is added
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
    plate(slug, id, plateBlob);
    await place(
      { id, source: `${ASSET_PREFIX}${name}`, label: file.name.replace(/\.[^.]+$/, "") || "Untitled object", width: dims.w, height: dims.h, ...(thumbnail ? { thumbnail } : {}), ...(provenance ? { provenance } : {}) },
      isListed, URL.createObjectURL(master),
    );
    return { added: true };
  }
  /** Add `files` one after the other, each when the caller asks for it by its number, and meanwhile read and decode
   *  the next. Only that overlaps: a file waits for its turn before it writes. So the exhibit keeps the order of the
   *  files, and nothing is written after a file that did not fit. A caller that stops early just asks no more. */
  function addInTurn(files: readonly File[], slug: string, batch: AppendBatch, folders: readonly string[]): (i: number) => Promise<AddFileResult> {
    const begun: { go: () => void; result: Promise<AddFileResult> }[] = [];
    return (i) => {
      while (begun.length < Math.min(files.length, i + PHOTOS_AT_ONCE)) {
        let go!: () => void;
        const turn = new Promise<void>((resolve) => { go = resolve; });
        const result = addObjectFromFile(files[begun.length]!, slug, batch, turn, folders[begun.length]);
        result.catch(() => {}); // the caller sees it when it asks for this file
        begun.push({ go, result });
      }
      begun[i]!.go();
      return begun[i]!.result;
    };
  }
  /** Add `files` to one exhibit, and count what came of each. A file that fails does not end the run: a corrupt scan must
   *  not cost the rest of a folder. A full device does (STOPPED_EARLY), and so does another library that was opened. When another tab
   *  takes over editing, it throws.
   *  Every file that landed is stored when this returns. `stop` is asked before each file but the first, so that no
   *  exhibit stays empty. `folders` has the name of the folder that each file came from, for its details. */
  async function addAll(files: readonly File[], slug: string, tick: (i: number) => void, stop: () => boolean = () => false, folders: readonly string[] = []): Promise<Tally> {
    const t = newTally(), batch = beginBatch(slug), sameLibrary = pinLibrary(), addFile = addInTurn(files, slug, batch, folders);
    for (let i = 0; i < files.length && sameLibrary() && !isTakenOver() && (i === 0 || !stop()); i++) {
      const name = files[i]!.name;
      tick(i);
      try {
        const r = await addFile(i);
        if (r.added) t.added++;
        else if (r.reason) t.refusals.push({ reason: r.reason, name });
        else t.unexplained++; // the exhibit is gone
        if (r.added && playsNowhere(name)) t.unplayable.push(name);
        else if (r.mute) t.mute.push(name);
        if (r.note) t.advice.push(r.note); // on a file that was added: it is very large
        if (r.reason === "storage") { t.notAttempted = files.length - (i + 1); break; }
      } catch (e) {
        // addObjectFromFile classifies its own throws, so this is something else. The console is its only record.
        console.error(`[ingest] unclassified failure adding ${name}`, e);
        t.unexplained++;
      }
      await batch.flushIfDue();
    }
    await batch.flush();
    if (isTakenOver() && t.added < files.length) throw new ReadOnlyTabError(TAKEN_OVER);
    return t;
  }
  // Accepts a FileList (drag-drop / file-input) OR a File[] (the create dialog's folder path in
  // add-to-exhibit scope, Archie-56cf — folder files add straight INTO the current exhibit, no
  // per-subfolder split, which is a new-exhibit concept). Array.from normalizes both.
  async function addFiles(files: FileList | File[] | null) {
    if (!files) return;
    let list = Array.from(files);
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
    const run = beginItems(() => targetSlug);
    const sameLibrary = pinLibrary();
    let t: Tally;
    try {
      const plan = list.some((f) => f.webkitRelativePath) ? await readFolder(list) : null; // files that were picked one by one keep their order
      if (plan) list = plan.all;
      t = await addAll(list, targetSlug, (i) => run.tick({ name: list[i]!.name, index: i + 1, total: list.length }), undefined, plan?.folders);
      t.refusals.unshift(...plan?.leftOut ?? []);
    } finally {
      run.end();
    }
    if (!sameLibrary()) { ctx.setImportNote(LIBRARY_REPLACED, "problem"); return; }
    // Confirm the add AND name where it landed. Successes first, then what went wrong.
    const where = exhibitBySlug(targetSlug)?.title ?? "this exhibit";
    const troubles = troublesOf(t);
    const parts = [...(t.added > 0 ? [`Added ${filesWord(t.added)} to “${where}”.`] : []), ...t.advice, ...troubles];
    // A batch that lost files is NOT a clean success, even when most of them landed: the glyph is scanned first.
    if (parts.length > 0) ctx.setImportNote(parts.join(" "), troubles.length > 0 ? lostTone(t.refusals) : "ok");
  }

  // Folder → exhibit in one gesture (Archie-e1d6): the folder names the exhibit; its media files become objects in
  // reading order. Each file goes through the SAME ingest as a hand-picked one (addAll) — no second path.
  /** What a picked folder holds, ready for addObjectFromFile: one group of files for each exhibit, and `all` of them as
   *  the items of one exhibit, with the folder of each. */
  async function readFolder(files: readonly File[]) {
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
    // Re-wrap typeless files (.tiff, .avif on some platforms) with the inferred MIME the
    // plan admitted them under — addObjectFromFile branches on File.type.
    const typed = (p: (typeof picked)[number]) => p.file.type ? p.file : new File([p.file], p.file.name, { type: inferredMime(p) });
    const one = planOneExhibit(picked);
    return {
      all: one.map((p) => typed(p.file)),
      folders: one.map((p) => p.folder),
      groups: planFolderImportGroups(picked).map((g) => ({ name: g.name, files: g.files.map(typed) })),
      leftOut: leftOutOf(picked).map((name) => ({ reason: "unsupported" as const, name })),
    };
  }
  /** A folder as ONE exhibit, which opens. A folder of folders is newExhibitsFromFolder. `title` is what the person typed
   *  in the dialog (Archie-46bf); without it the folder gives the name. */
  async function newExhibitFromFolder(files: File[], title?: string) {
    const { all, folders, groups, leftOut } = await readFolder(files);
    if (all.length === 0) {
      ctx.alert("No images, audio, or video found in that folder.");
      return;
    }
    const run = beginItems(ctx.currentSlug);
    const sameLibrary = pinLibrary();
    let t = newTally();
    try {
      await ctx.newExhibit(title?.trim() || groups[0]!.name);
      if (sameLibrary()) { // or the current exhibit is one of the new library
        // storeReady is PER-EXHIBIT state — openExhibit (inside newExhibit) just set it.
        if (!ctx.storeReady()) {
          ctx.alert("Made the exhibit, but this browser can't store files — open a normal window to add them.");
          return;
        }
        t = await addAll(all, ctx.currentSlug(), (i) => run.tick({ name: all[i]!.name, index: i + 1, total: all.length }), undefined, folders);
      }
    } finally {
      run.end();
    }
    if (!sameLibrary()) { ctx.setImportNote(LIBRARY_REPLACED, "problem"); return; }
    t.refusals.unshift(...leftOut);
    // The new exhibit is on screen with its files in it, so only a loss has to be told.
    const troubles = troublesOf(t);
    if (troubles.length > 0) ctx.setImportNote([`Added ${filesWord(t.added)} to 1 exhibit.`, ...troubles].join(" "), lostTone(t.refusals));
    else if (t.advice.length > 0) ctx.setImportNote(t.advice.join(" "));
    return { groups: 1 };
  }
  /** A folder of folders: one exhibit for each. It opens none of them, so the person stays on the library page, and the
   *  dialog that asked shows how far it is. The rules are those of newExhibitsFromCollection: a stop and a full device
   *  keep what is there, and it never throws. */
  async function newExhibitsFromFolder(files: File[], { signal, onProgress }: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {}): Promise<FolderImportOutcome> {
    const sameLibrary = pinLibrary(), createdSlugs: string[] = [], sum = newTally();
    let takenOver: { takenOver?: string } = {}, cut: FolderImportOutcome["cut"] = null, fatal: string | null = null, cancelled = false;
    const stopped = () => signal?.aborted === true;
    const all = { name: folderNameFrom(files.map((f) => ({ name: f.name, relativePath: f.webkitRelativePath || f.name, type: f.type }))), slugs: createdSlugs };
    const left = importStarts({ ...all, total: 0 });
    try {
      const { groups, leftOut } = await readFolder(files);
      left.now({ ...all, total: groups.length });
      sum.refusals.push(...leftOut);
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi]!;
        onProgress?.(gi, groups.length);
        if (!sameLibrary()) break;
        if (stopped()) { cancelled = true; break; }
        const slug = await ctx.newExhibitInLibrary(g.name, {}, (next) => left.now({ ...all, slugs: [...createdSlugs, next], total: groups.length, files: g.files.length }));
        createdSlugs.push(slug);
        const t = await addAll(g.files, slug, () => {}, stopped);
        sum.added += t.added;
        sum.unexplained += t.unexplained;
        sum.refusals.push(...t.refusals);
        sum.unplayable.push(...t.unplayable);
        sum.mute.push(...t.mute);
        if (t.refusals.some((r) => r.reason === "storage")) {
          sum.notAttempted = t.notAttempted + groups.slice(gi + 1).reduce((n, later) => n + later.files.length, 0);
          break;
        }
        if (stopped() && t.added + t.refusals.length + t.unexplained < g.files.length) {
          cancelled = true;
          cut = { title: g.name, added: t.added, of: g.files.length };
          break;
        }
        if (gi === groups.length - 1) onProgress?.(groups.length, groups.length);
      }
    } catch (e) {
      if (isTakenOver()) takenOver = { takenOver: TAKEN_OVER };
      console.error("[ingest] a folder of folders stopped", e);
      fatal = e instanceof Error ? e.message : String(e);
    } finally { left.end(); }
    return { createdSlugs: sameLibrary() ? createdSlugs : [], files: sum.added, troubles: troublesOf(sum), cut, cancelled, fatal, ...takenOver, inOpenLibrary: sameLibrary };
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
  // Append a plan's objects onto `targetSlug`. Pinned slug (tend Issue 7, docs/state/NEGSPACE.md): nothing
  // blocks the user from navigating elsewhere while the exhibit is made or the pages are stored — without pinning,
  // they would silently land on whatever exhibit is now current.
  async function importManifestObjects(plan: ManifestPlan, targetSlug: string) {
    // ONE persist, whatever the number of pages. The whole plan is here already and no picture is stored, so nothing
    // is waited for between two pages: steps would only write all of library.json once for each. With one write a tab
    // that closes early, or a full device, does not leave a part of the pages.
    // A flush throwing (NotStoredError) PROPAGATES: each caller says what is stored.
    const batch = beginBatch(targetSlug);
    const run = beginItems(() => targetSlug);
    try {
      for (let i = 0; i < plan.objects.length; i++) {
        const o = plan.objects[i]!;
        run.tick({ name: o.label, index: i + 1, total: plan.objects.length });
        if (!batch.stays()) break; // exhibit vanished (deleted mid-import, or another library was opened) — stop; a flush is a no-op on it
        batch.add({ id: mintObjectId(), ...o });
      }
      await batch.flush();
    } finally {
      run.end();
    }
  }
  /** The manifest's own descriptive data, for an exhibit made from it (Archie-c6bf): summary / rights / credit on
   *  the NATIVE fields, the mapped `metadata` pairs on the entries. Only for a FRESH exhibit: addManifestToExhibit
   *  does NOT use it, because an import into an existing exhibit must not overwrite its authored fields. */
  const detailsOf = (plan: ManifestPlan): Partial<ExhibitMeta> => ({
    ...(plan.summary !== undefined ? { summary: plan.summary } : {}),
    ...(plan.rights !== undefined ? { rights: plan.rights } : {}),
    ...(plan.requiredStatement !== undefined ? { requiredStatement: plan.requiredStatement } : {}),
    ...(plan.metadata && plan.metadata.length ? { metadata: plan.metadata } : {}),
  });
  // One manifest: open the new exhibit first, then add all its pages. These are two writes, so the second can fail alone.
  async function createExhibitFromPlan(plan: ManifestPlan, title: string): Promise<void> {
    const sameLibrary = pinLibrary();
    await ctx.newExhibit(title);
    if (!sameLibrary()) return; // what the open library has at this address is not this exhibit
    const slug = ctx.currentSlug(), details = detailsOf(plan);
    if (Object.keys(details).length > 0) ctx.lib.patchExhibit(slug, details);
    try {
      await importManifestObjects(plan, slug);
    } catch (e) {
      if (!(e instanceof NotStoredError)) throw e;
      const n = plan.objects.length;
      throw new NotStoredError(`“${title}” is stored, but ${n === 1 ? "its item is not. It is on the screen, and a reload loses it." : `its ${n} items are not. They are on the screen, and a reload loses them.`}`);
    }
  }
  // IIIF manifest URL → NEW exhibit (contributor-broadening ②, Archie-bc01): one paste bootstraps from any
  // institutional IIIF collection. Objects reference the REMOTE images (service base preferred), so
  // nothing is downloaded: the manifest's dims ride along and no OPFS bytes are written.
  // `title` (Archie-46bf) is the dialog's optional override of the manifest's own label — used only
  // when non-blank, so a caller that never offers the title field (or leaves it untouched) sees the
  // exact same derived-name behavior as before.
  // Say what the finished single-manifest import did not bring, in the note the CSV and file imports use.
  function reportLeftOut({ objects, leftOut }: ManifestPlan) {
    if (leftOut) ctx.setImportNote(`Added ${objects.length} item${objects.length === 1 ? "" : "s"}. ${leftOutNote(leftOut)}`, "problem");
  }
  // `previewed`: the plan the dialog already fetched for this URL. The import takes it over (its `metadata`
  // arrays land on the created objects), so a caller must not pass the same plan twice.
  async function newExhibitFromManifest(url: string, title?: string, previewed?: ManifestPlan) {
    const plan = previewed ?? await fetchManifestPlan(url);
    if (!plan) return;
    // Failure containment (scale-fix): createExhibitFromPlan mints the exhibit (ctx.newExhibit) then appends
    // its objects. Both reject when they cannot be stored — catch it so the single-manifest path never leaks an
    // unhandled rejection, and surface it through the same ctx.alert channel the fetch/parse failures use. A
    // NotStoredError says what is stored and what is not; of any other failure that is not known.
    try {
      await createExhibitFromPlan(plan, title && title.trim() !== "" ? title.trim() : plan.title);
      reportLeftOut(plan);
    } catch (e) {
      console.error("IIIF manifest import failed", e);
      ctx.alert(e instanceof NotStoredError || e instanceof ReadOnlyTabError ? e.message : "Couldn't finish importing that manifest to this device — some of it may not have been added.");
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
    const n = plan.objects.length, where = exhibitBySlug(targetSlug)?.title;
    if (n > 0 && where !== undefined) ctx.setImportNote(`Added ${n} item${n === 1 ? "" : "s"} to “${where}”.`);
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
    const left = importStarts({ slugs: createdSlugs, total });
    const skipped: { id: string; label?: string; reason: string }[] = [];
    const incomplete: CollectionImportOutcome["incomplete"] = [];
    // One slot per selected manifest: its resolved plan (null = skip, with the reason) once `settled`.
    const slots: { plan: ManifestPlan | null; reason: string; settled: boolean }[] =
      selected.map(() => ({ plan: null, reason: "", settled: false }));
    let nextCommit = 0; // lowest slot not yet committed/skipped — the reorder buffer's read cursor
    let cancelled = false;
    // A commit (storage-side) failure message, once one occurs. FATAL by design: a commit throw means the
    // OPFS write path is broken (the save of the exhibit failed), which won't heal within this batch — so we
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
          if (fatal || isTakenOver()) break; // a prior commit hit a storage failure — stop the batch (see `fatal` above)
          const i = nextCommit;
          const ref = selected[i]!;
          const { plan, reason } = slots[i]!;
          if (plan) {
            try {
              // The trail of the collection wins over the manifest's own summary (PLAN §6).
              createdSlugs.push(await ctx.newExhibitInLibrary(plan.title, {
                ...detailsOf(plan), summary: "From: " + ref.trail.join(" › "), objects: plan.objects.map((o) => ({ id: mintObjectId(), ...o })),
              }, (next) => left.now({ slugs: [...createdSlugs, next], total })));
              if (plan.leftOut) incomplete.push({ title: plan.title, leftOut: plan.leftOut });
            } catch (e) {
              // A STORAGE-side failure, not a manifest-side one. The exhibit was not created, so there is nothing
              // of it to undo. This slot must NEVER be retried: advance past it and mark the batch fatal. The
              // function still RETURNS its summary — a poisoned store never makes this reject.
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
        if (fatal || isTakenOver()) return; // a commit hit a fatal storage failure — stop launching new fetches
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

    try {
      await Promise.all(Array.from({ length: Math.min(4, total) }, () => worker()));
      await drainCommits(); // flush any tail the reentrancy guard deferred (a no-op if the pool already drained)
    } finally { left.end(); }
    // Asked again here: a save that waited for the change-over stored the other library, and reports success.
    return { createdSlugs: sameLibrary() ? createdSlugs : [], skipped, incomplete, cancelled, fatal, ...(isTakenOver() && createdSlugs.length + skipped.length - (fatal ? 1 : 0) < total ? { takenOver: TAKEN_OVER } : {}), inOpenLibrary: sameLibrary };
  }
  /** Places in a file are for the picture as it stood when the file was made (ADR-0033). Only the person knows if that was
   *  before a turn. False: they stop, or went to another exhibit while the question was open. */
  async function mayStandWhereTheySay(notes: readonly { objectId: string }[]): Promise<boolean> {
    const turned = ctx.objects().filter((o) => o.turned && notes.some((n) => n.objectId === o.id)), slug = ctx.currentSlug();
    if (turned.length === 0) return true;
    const ids = new Set(turned.map((o) => o.id));
    if (!(await ctx.confirmTurned(turned.map((o) => o.label), notes.filter((n) => ids.has(n.objectId)).length))) return false;
    assertMayPersist(); // another tab can have taken over meanwhile
    return ctx.currentSlug() === slug;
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
      await readText(file),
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
    const existing = new Set(versionsHere(session).map((e) => keyFor(e.target, commentValue(e.body))));
    const targetOf = ({ objectId, region: [x, y, w, h] }: (typeof plan.notes)[number]) => rectSel(ctx.canvasIdOf(objectId), x, y, w, h);
    if (!(await mayStandWhereTheySay(plan.notes.filter((n) => !existing.has(keyFor(targetOf(n), n.comment)))))) return ctx.setImportNote(NONE_ADDED);
    let imported = 0, dup = 0;
    session.batch(() => {
    for (const n of plan.notes) {
      // ADR-0026 note (review of f344114): a user-supplied `objectId` here is target-AUTHORING, not a
      // migration input — the note is being attached to whatever object the id names. A pasted LEGACY
      // `o<n>` in a migrated library therefore DANGLES (points at nothing), it does not resurrect an
      // object — the same read-time tolerance every `archie:` ref has. This is a pre-existing contract;
      // flagged for a future id-validation/normalization pass, no behavior change here.
      const target = targetOf(n);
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
    if (staged > 0) parts.push(waitsToPlace(staged));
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
    const plan = planWadmImport(json, { objects: ctx.objects() });
    const keyFor = (target: W3CTarget, body: unknown) => `${JSON.stringify(withoutPixelUnit(target))}|${JSON.stringify(body)}`; // a public copy names no unit
    const existing = new Set(versionsHere(session).map((e) => keyFor(e.target, e.body ?? [])));
    const targetOf = (n: (typeof plan.notes)[number]) => ({ type: "SpecificResource" as const, source: ctx.canvasIdOf(n.objectId), selector: n.selector });
    if (!(await mayStandWhereTheySay(plan.notes.filter((n) => !existing.has(keyFor(targetOf(n), n.body)))))) return ctx.setImportNote(NONE_ADDED);
    let imported = 0, dup = 0;
    session.batch(() => {
    for (const n of plan.notes) {
      // ADR-0026 note (review of f344114): as in importNotesCsv, `n.objectId` is target-AUTHORING —
      // planWadmImport already gates it against the exhibit's live object ids, and a pasted legacy id
      // that no longer matches simply dangles (no resurrection). Pre-existing contract; a future
      // id-validation pass may normalize/reject, but this migration wiring changes nothing here.
      const target = targetOf(n);
      const k = keyFor(target, n.body);
      if (existing.has(k)) { dup++; continue; }
      existing.add(k);
      session.createNote({ target, body: n.body }); // typed by the planner's rebuild — no casts
      imported++;
    }
    });
    if (imported > 0) ctx.bump();
    const staged = ctx.addPendingNotes(plan.pending);
    dup += plan.pending.length - staged;
    const head = [
      ...(imported > 0 ? [`Added ${imported} note${imported === 1 ? "" : "s"}.`] : staged > 0 ? [] : [NONE_ADDED]),
      ...(staged > 0 ? [waitsToPlace(staged)] : []),
    ].join(" ");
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
  async function replaceProjectFrom(incoming: LoadedLibrary, srcFs?: Filesystem): Promise<{ missing: string[] }> {
    const loaded = atWorkingAddresses(incoming);
    // Studio always has a current exhibit.
    if (loaded.library.exhibits.length === 0) throw new NotAnArchieLibraryError("That library has no exhibits, so there is nothing to open. Your library was not changed.");
    assertMayPersist();
    let staged: StagedLibrary | null = null;
    let missing: string[] = [];
    try {
      staged = await stageLibrary();
      // libraryToWorking is the inverse of workingToLibrary. Provenance does not round-trip: a Library object
      // has no EXIF transform.
      let meta = libraryToWorking(libraryForDisk(loaded.library)), text: string | null = null;
      // A copy does not say when an exhibit changed, but its notes do.
      for (const ex of meta.exhibits) {
        const at = (loaded.logs[ex.slug] ?? []).reduce((max, r) => (r.modifiedAt > max ? r.modifiedAt : max), "");
        if (at) ex.changedAt = at;
      }
      if (staged) {
        missing = await writeLibrary(staged.dir, loaded, meta, srcFs);
        // ADR-0026 trigger 2 (adoption): the incoming object ids may be of the legacy scheme. They are
        // migrated before the change-over, so no page ever starts on a library that is half-way.
        await migrateLibraryDir(staged.dir);
        text = await readLibraryText(staged.dir);
        meta = JSON.parse(text!) as LibraryMeta;
      }
      const old = ctx.lib.meta.exhibits.flatMap((e) => [`ann:${e.slug}`, `structure:${e.slug}`]);
      await holdSaves([FOLDER_QUEUE, "library-meta", "pending-notes", TYPING_QUEUE, ...old], async () => {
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
  /** The same library with each note at the address where Studio looks for it. Every opening comes through here. */
  function atWorkingAddresses(loaded: LoadedLibrary): LoadedLibrary {
    const logs = { ...loaded.logs };
    for (const { slug, objects } of loaded.library.exhibits) if (logs[slug]) logs[slug] = toWorkingAddresses(logs[slug], slug, objects.map((o) => o.id));
    return { ...loaded, logs };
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
      missing.push(...await copyMediaFrom(source, dir, slug, { slug, name: (_, own) => nameForDisk(own) }));
    }
    if (missing.length > 0) console.warn("[open] the source could not give these media files", missing);
    await writeLibraryText(dir, JSON.stringify(meta, null, 2));
    return missing;
  }
  // Open a published .archie.zip as the project — the symmetric inverse of Download: read it via
  // loadLibrary, then REPLACE the current OPFS project with its structure + per-exhibit logs.
  // Destructive ⇒ confirm-gated. Returns the loaded library on success (App finishes binding + nav), null when
  // the person kept their own. Throws when it could not be opened.
  /** Read a library file, and change nothing. */
  async function readZip(file: File): Promise<{ loaded: LoadedLibrary; fs: Filesystem }> {
    const fs = await openArchieLibrary(file).catch((e: unknown) => { throw isForeignZip(e) ? new NotAnArchieLibraryError(ORDINARY_ZIP) : e; });
    return { loaded: await loadLibrary(fs), fs };
  }
  async function openZip(file: File): Promise<{ loaded: LoadedLibrary; missing: string[] } | null> {
    // openArchieLibrary (@render/core) is the canonical untrusted-zip open seam (ISSUES.md Issue 5):
    // ZipFilesystem.fromZip's zip-bomb caps (ZIP_LIMITS) AND validateArchieMarker's ADR-0020 reject
    // both throw a specific, user-facing message, which App shows (SILENCE row, tend Issue 4).
    const { loaded, fs: srcFs } = await readZip(file);
    if (!(await ctx.confirmReplace(loaded, { name: file.name, fs: srcFs }))) return null;
    const { missing } = await replaceProjectFrom(loaded, srcFs);
    ctx.setCollabNote(openedText(file.name, loaded.library.exhibits, loaded.logs));
    // Freshness watermark (Archie-abf9, decision Archie-d71c part 3c): a merge/import from a colleague
    // just landed — snapshot each imported exhibit's others'-note count so the library card can show
    // "N new notes" next time. App-local localStorage only (import-freshness.ts); never
    // touches the model.
    for (const [slug, log] of Object.entries(loaded.logs)) recordImportFreshness(slug, log, ctx.author());
    return { loaded, missing };
  }

  return {
    imageDims, appendObject, addObject, addUrlObjects, addMapObject, addObjectFromFile, addFiles,
    newExhibitFromFolder, newExhibitsFromFolder, newExhibitFromManifest, addManifestToExhibit, fetchManifestPlan, fetchCollectionPreview, newExhibitsFromCollection,
    importNotesCsv, importNotesWadm, replaceProjectFrom, readZip, openZip,
  };
}
