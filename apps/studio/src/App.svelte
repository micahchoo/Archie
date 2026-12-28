<script lang="ts">
/**
 * @surface root
 * @composes all
 * @variants library, exhibit
 * @constraint root mount — owns global keydown, modality escalation, and session lifecycle
 */
  // Studio editor (Phase-2 UI, browser-verified later). Real annotate loop over the headless-
  // tested @render/core AnnotationSession: draw on the canvas → create note → edit body/tags/
  // layers in the WADM form → publish to .archie.zip. Logic lives in core; this is the thin shell.
  import { onMount, tick, untrack } from "svelte";
  import { lazyComponent } from "./lazy.svelte.js";
  import { missingPart, reloadSafely, whyNoReload } from "./missing-part.svelte.js";
  import SafetyState from "./SafetyState.svelte";
  // Canvas is lazy-loaded (see CanvasLazy below) — it pulls OpenSeadragon + Annotorious, the studio's
  // largest dependency, and Studio boots into the library view that never mounts it. Keeping it out of
  // the static graph drops that weight from the startup bundle.
  import ResizeDivider from "@render/svelte/ResizeDivider.svelte";
  // Publish (the merged chooser + wizard surface, Archie-1921) is lazy-loaded with the publish flows
  // (ensurePub) — see PublishLazy below.
  import LibraryHome from "./LibraryHome.svelte";
  // CmdK is lazy-loaded on first open.
  // AvEditor (AV objects) is lazy-loaded — see AvEditorLazy below (kept out of the startup bundle).
  import { buildCmdEntries, type CmdEntry } from "./cmdk-entry.js";
  import HelpMenu from "./HelpMenu.svelte";
  // About this app's diagnostics — the pool width and fallback counter come from the modules
  // that own them, never from a copied constant, so the panel cannot report a stale ceiling.
  import { bakePoolSize, bakeFallbackCount } from "./bake-async.js";
  import { poolAvailable } from "./dzi-slice-pool.js";
  import NoteEditor from "./NoteEditor.svelte";
  import Marginalia from "./Marginalia.svelte";
  import { matches, typingInField } from "./shortcuts.js";
  import { createTypedText } from "./typed-text.js";
  // The shared modality gate (Archie-5968): App owns the single global keydown, so the Esc dismissal
  // ladder (topmost floater → the one scrimmed surface) routes through `modality.handleEsc()` here.
  import { modality } from "./modality.svelte";
  import { applyClick, selectAll as selectAllIds, type ClickMods } from "./overview-selection.js";
  import type { OverviewSortMode } from "./reorder-state.js";
  import { copyOfExample } from "./keep-copy.js";
  import { teardownAndRemoveExhibits } from "./exhibit-teardown.js";
  import { liveNoteIdsOnCanvas, conflictsBlockingRemoval as blockingRemovalConflicts } from "./conflict-gate.js";
  import { loadAllLogs } from "./all-logs.js";
  import type { CorruptLogFinding } from "./publish-warnings.js";
  import {
    asClientId, stripMarkdown, onEpochChange, LIVE_CHANNEL,
    timeFragmentValue, mediaFragmentValue, fragmentSelector, mediaFragmentOfAnnotation, formatClock, matchesTitle, importTranscript, thumbnailUrl,
    tagsOf, commentTextOf, isBundledExample, workingToLibrary, resolveLayoutType,
    BASE_MARKER,
    DZI_TILE_SIZE,
    type LogicalId, type Library, type LayoutType, type W3CAnnotation, type W3CBody, type AnnotationRecord, type AnnotationLog, type TimeRange, type Section, type Reading, type RightsFields, type Emphasis, type TileSourceDescriptor,
  } from "@render/core";
  import { formatZoomRatio, type DrawTool } from "@render/mount";
  import { openExhibitAnnotationsDir, openExhibitStructureDir, readAssetUrl, residentAssetUrl, readThumbUrl, clearExhibitAnnotations, clearExhibitStructure, keepExhibitLogs, isAsset, ASSET_PREFIX, loadPendingNotes, savePendingNotes, WORKING_STORE_ID, type ExhibitMeta, type ObjectMeta, type PendingNote } from "./store.js";
  import { createLibraryStore, NotStoredError, signalLibraryChanged } from "./library-meta.svelte.js";
  import { ReadOnlyTabError, enqueueSave, forgetFailedSaves, retryFailedSaves, saveStatus, setWriterGate, setWriterOtherName } from "./save-queue.svelte.js";
  import SaveProblem from "./SaveProblem.svelte";
  import { createWriterLock } from "./writer-lock.svelte.js";
  import { zipNameFor, triggerBlobDownload } from "./binding.js";
  import { safeGet, safeSet, safeRemove, persistedFlag } from "./persisted.js";
  import { bootLibrary } from "./library-boot.js";
  import { canStore } from "./resident-store.js";
  import { libraryIsGone, removeOldLibraries } from "./library-swap.js";
  import { hasParkedNotes, restoreParkedNotes } from "./parked-notes.js";
  import { slugify } from "./slug.js";
  import { captionFile, hasCaptions, saveCaptionFile, type CaptionFormat } from "./caption-export.js";
  import { rightsOf } from "./rights-of.js";
  import { createBindingStore, type LoadedLibrary } from "./binding-store.svelte.js";
  // The view-state store (worklist 0.3 cut 3): the canonical editor cursor — view triple + selection +
  // the derivations riding them. See view-state.svelte.ts for the deferred-from-the-DOMINO-cut rationale.
  import { createViewState } from "./view-state.svelte.js";
  // createPublishFlows is imported DYNAMICALLY (ensurePub below) so its fflate + dompurify + GitHub-publish
  // deps stay OUT of the startup bundle — publishing is a deliberate action, never needed at boot.
  import { createReadingState } from "./reading-state.svelte.js";
  import { readingBadge, readingNumber } from "./reading-index.js";
  import { editorLabel, attributionChip } from "./collab-attribution.js";
  import { loadImportFreshness, freshnessBadgeText } from "./import-freshness.js";
  import { roveIndex } from "./roving.js";
  // The editor view-model (Archie P8): the notes/annotations derivation cluster + marginalia rail + LOD
  // dots + co-located-note stack — ONE factory over App's reactive primitives (constructed below, after
  // commentOf). The pure helpers it owns and App still calls directly are imported from the same module.
  import { createEditorModel, oneTarget, selHasSelector } from "./editor-model.svelte.js";
  // Note undo/redo (Archie-9da0): the ONE mutation seam — every sess.session note mutation routes
  // through the wire so it lands in the projection-overlay history, plus the ⌘Z/⇧⌘Z window binding
  // (registry rows in shortcuts.ts) and the tool-strip affordance (UndoControls).
  import { createUndoWire, installUndoKeyboard } from "./undo-wire.js";
  import { bindingLocationLabel, type LibraryPlace } from "./library-home.js";
  import UndoControls from "./UndoControls.svelte";
  import { hasRealWorkIn } from "./safety-state.svelte.js";
  // Persisted editor-chrome view preferences (Archie-c7ef): the filmstrip's collapsed state + the
  // inspector panel's width. Same module the overview Grid/List + library lens live in.
  import { viewPrefs } from "./view-prefs.svelte.js";
  import { deletedExhibitsMessage, putBack, removedItemsMessage, sectionsLosing } from "./removal.js";
  import RemovedNote from "./RemovedNote.svelte";
  // Seed / default-exhibit data lives in seed-data.ts (the DOMINO cut): DEFAULT_EXHIBITS, the per-slug
  // session factories (seededFor), and the shared region/time selector constructors + BASE.
  import { DEFAULT_EXHIBITS, seededFor, BASE } from "./seed-data.js";
  // Light module by design — reading the remembered deploy URL must not pull the lazy deploy bundle
  // into the startup graph (see deploy/remembered.ts's header).
  import { openLibrarySiteId, publishBaseFor } from "./deploy/remembered.js";
  // Geo-note selector math (pure, taking the tileSource explicitly) — the geo half of the DOMINO cut.
  import { geoLabelOf, geoForTarget, selectorValue } from "./geo-notes.js";
  // The ingest flows (object-add, exhibit-create, bulk-note import, library-replace) — the DOMINO cut.
  import { onDemand } from "./on-demand.js";
  import type { IngestContext } from "./ingest-flows.js";
  import { LOCAL_TEXT_IMPORT_MAX_BYTES } from "./import-limits.js";
  import { createExhibitMessages, type ExhibitRun } from "./exhibit-messages.svelte.js";
  import ImportNote from "./ImportNote.svelte";
  import type { ReplaceQuestion } from "./replace-question.js";
  import { isSameFolder } from "./folder-backend.js";
  import Spinner from "./Spinner.svelte";
  import type { CsvPendingNote } from "./csv-import.js";
  // The per-exhibit session state machine (session lifecycle + atomic open) — the DOMINO cut.
  import { createExhibitSession } from "./exhibit-session.svelte.js";
  import { persistPendingNotes } from "./pending-notes-persist.js";
  import { createAuthoringFlush } from "./authoring-flush.js";
  // Structure rev-log (Archie-42f3; DEFAULT ON since Archie-b0b1). archie.structureRevlog survives as
  // an emergency kill-switch ("0" → OFF), which makes the session module inert (no reads, no writes,
  // no structure/ dir).
  import { createStructureSession } from "./structure-session.svelte.js";
  import { structureRevlogEnabled } from "./feature-flags.js";
  import { createAssetUrls } from "./asset-urls.svelte.js";
  // Place-addressable navigation (ADR-0024): the pure place model (parse/serialize/resolve) + Tauri detection.
  import { parsePlace, serializePlace, resolvePlace, librarySnapshot, type Place, type Missing } from "./place.js";
  import { isTauri, fetchRemoteAsBlobUrl, fetchRemoteJson } from "./tauri-fs.js";

  // The library is Studio's entry surface. Keep overview-only UI and closed dialogs out of its
  // critical path; each loader starts once, at the first render that can actually show the component.
  const ExhibitOverviewLazy = lazyComponent(() => import("./ExhibitOverview.svelte"));
  const PropsDrawerLazy = lazyComponent(() => import("./PropsDrawer.svelte"));
  const DetailsEditorLazy = lazyComponent(() => import("./DetailsEditor.svelte"));
  $effect(() => { if (editingObjectId) { PropsDrawerLazy.preload(); DetailsEditorLazy.preload(); } }); // both at once, not one after the other
  const MetadataImportLazy = lazyComponent(() => import("./MetadataImport.svelte"));
  const AnnotationCsvImportLazy = lazyComponent(() => import("./AnnotationCsvImport.svelte"));
  const ReadingsModalLazy = lazyComponent(() => import("./ReadingsModal.svelte"));
  const AboutAppLazy = lazyComponent(() => import("./AboutApp.svelte"));
  const SaveZipDialogLazy = lazyComponent(() => import("./SaveZipDialog.svelte"));
  const CreateExhibitDialogLazy = lazyComponent(() => import("./CreateExhibitDialog.svelte"));
  const DeleteExhibitsDialogLazy = lazyComponent(() => import("./DeleteExhibitsDialog.svelte"));
  const ShortcutsHelpLazy = lazyComponent(() => import("./ShortcutsHelp.svelte"));
  const IdentityPromptLazy = lazyComponent(() => import("./IdentityPrompt.svelte"));
  const MergeReviewLazy = lazyComponent(() => import("./MergeReview.svelte"));
  const TutorialModalLazy = lazyComponent(() => import("./TutorialModal.svelte"));
  // Native-fetch escape hatch for the packaged desktop app (Archie-fada): the webview's own fetch fails
  // on CORS-restricted / cross-origin-redirecting hosts, so on Tauri we route remote image bytes + IIIF
  // info.json through Tauri's native http. Set ONLY under isTauri() — undefined on web, where the mount /
  // dimension-probe then use the plain webview loader, byte-identical to before. Threaded to the Canvas
  // (mount) and passed as the ingest ctx's dimension-probe fetcher.
  const nativeFetch = isTauri() ? { toBlobUrl: fetchRemoteAsBlobUrl, json: fetchRemoteJson } : undefined;

  // Local display name → the clientId stamped as lastEditor in the merge DAG (CONTEXT invention #6).
  // Persisted in localStorage (metadata, not content). null = never prompted (ask on first Import);
  // "" = skipped (Anonymous); else the chosen name. `author` derives from it for any NEW sess.session.
  const IDENTITY_KEY = "archie.displayName.v1";
  let identity = $state<string | null>(safeGet(IDENTITY_KEY));

  // The KEYSTONE matched-pair cue (ADR-0016 staging spec §3): adding the FIRST section flips the exhibit's
  // front door (the published surface leads with the narrative instead of the grid). A first-timer must be
  // told this once — but ONLY once per exhibit, so a later beat never re-announces it. Persist the "shown"
  // flag per slug in localStorage (metadata, not content — same idiom as IDENTITY_KEY).
  const FIRST_ADD_KEY = (slug: string) => `archie.narrativeFirstAddShown.v1.${slug}`;
  function firstAddSeen(slug: string): boolean { return persistedFlag(FIRST_ADD_KEY(slug)).get(); }
  function markFirstAddSeen(slug: string) { persistedFlag(FIRST_ADD_KEY(slug)).set(true); }
  const author = $derived(asClientId(identity || "anonymous"));

  // Lazy identity prompt (Archie-2bf1, decision Archie-d71c): asked the first time a colleague's copy
  // lands with OTHERS' notes in it, or the first share/publish action — never at boot, always skippable.
  // `pendingAfterIdentity` lets a trigger resume its own action (e.g. opening Publish) once the prompt
  // closes, whether the user named themselves or skipped — skip does NOT persist (identity stays null),
  // so the next visit asks again (the "gentle re-prompt" the component's header comments).
  let identityPromptOpen = $state(false);
  let pendingAfterIdentity: (() => void) | null = null;
  let identitySkipped = false; // this visit only: gone when the page reloads
  function maybePromptIdentity(after: () => void) {
    if (identity === null) { pendingAfterIdentity = after; identityPromptOpen = true; }
    else after();
  }
  /** Publish and Export are repeated in one sitting, so a skip answers them until the next visit.
   *  Another person's library does not use this: its notes are a new reason to want a name. */
  function maybePromptIdentityOnce(after: () => void) {
    if (identitySkipped) after();
    else maybePromptIdentity(after);
  }
  function resumePendingIdentity() {
    identityPromptOpen = false;
    const after = pendingAfterIdentity;
    pendingAfterIdentity = null;
    after?.();
  }
  function onIdentitySave(name: string) {
    setIdentity(name);
    resumePendingIdentity();
  }
  function onIdentitySkip() {
    identitySkipped = true; // identity stays null — nothing persisted, so the next visit asks again
    resumePendingIdentity();
  }
  /** Permanent identity edit from Library Details (the other 2bf1 surface) — an explicit name/clear,
   *  distinct from skip: clearing here writes "" (anonymous), same as IDENTITY_KEY's existing semantics,
   *  so it will NOT re-prompt (a deliberate choice, not a dodge). */
  function setIdentity(name: string) {
    identity = name;
    safeSet(IDENTITY_KEY, name);
  }
  const srcOf = (t: unknown): string | undefined => (typeof t === "string" ? t : (t as { source?: string } | null)?.source);

  // --- library / exhibit state (authored structure; persisted at {PROJECT}/library.json) ---
  const lib = createLibraryStore({ exhibits: DEFAULT_EXHIBITS }, {
    // touch() marks the binding unsaved; the incremental folder mirror (spike-0002) then drains whatever
    // onDirty accumulated — one trigger per (debounced) persist, so a keystroke burst coalesces into one.
    onAfterPersist: () => { bnd.touch(); void bnd.autosaveToFolder(); },
    onDirty: (d) => {
      if (d.kind === "library") bnd.markLibraryDirty();
      else if (d.kind === "exhibit-assets") bnd.markAssetsDirty(d.slug);
      else if (d.kind === "exhibit-removed") bnd.markExhibitRemoved(d.slug);
      else bnd.markExhibitDirty(d.slug);
    },
  });

  // "2 new notes" library-card badge (Archie-abf9, decision Archie-d71c part 3c). The
  // watermark itself is written at import completion (ingest-flows.ts's openZip → recordImportFreshness,
  // app-local localStorage only — see import-freshness.ts). Reading it here is a plain derived, not a
  // subscription — recomputes whenever `lib.meta.exhibits` gets a new reference, which a library-replacing
  // import always produces (ctx.lib.setMeta in replaceProjectFrom), so this stays in sync with the ONE
  // production writer without a manual bump.
  const exhibitFreshness = $derived(
    Object.fromEntries(lib.meta.exhibits.map((e) => [e.slug, freshnessBadgeText(loadImportFreshness(e.slug))])),
  );

  const typed = createTypedText(window); // the text of the field in use, for whoever moves the cursor or stores the library
  // --- The canonical VIEW STATE (worklist 0.3 cut 3 — view-state.svelte.ts): the view triple
  // (view / currentSlug / currentObjectId), the selection cursor (selected / editing / creating +
  // hoverNote), and the derivations riding them (currentExhibit / OBJECTS / current / canvasId /
  // currentObjectIndex / currentPlace). switchObject resets the App-owned transients an object switch
  // also drops (placingPendingId, focusSectionId), both declared below — the closure is only CALLED at
  // runtime, never during init, so their TDZ is not a concern. ---
  const vs = createViewState({
    exhibits: () => lib.meta.exhibits,
    baseUrl: BASE,
    initialSlug: DEFAULT_EXHIBITS[0]!.slug,
    onObjectSwitch: () => { placingPendingId = null; focusSectionId = null; },
    onLeave: (part) => {
      typed.commit();
      if (part !== "selected") dropEmptyNote(); // an edit empties `selected` for a moment, and the form stays
    },
  });

  // --- Place-addressable navigation (ADR-0024). A *place* — library | overview(slug) | editor(slug,objId)
  // — is mirrored to the URL as a hash route (docs/research/routing-mechanism.md). Every place change pushes
  // a history entry (#3), and back/forward + a pasted bookmark drive the view through resolvePlace, which
  // degrades an unresolvable place to its nearest surviving ancestor (#4). Modals/drawers are NOT places
  // (currentPlace reads only the view triple), so they never enter history (#6). ---
  let fallbackNotice = $state<string | null>(null); // the "what wasn't found" strip after a degrade (#4)
  // committedUrl = the hash currently reflected in history; syncUrl pushes only when currentPlace diverges.
  // navReady gates out the pre-boot library render; the suspend COUNT silences intermediate states during a
  // multi-step async transition. All three are plain lets (NOT $state) — mutating them must never re-run the
  // sync effect (that would recurse); the effect is driven by currentPlace alone.
  let committedUrl: string | null = null;
  let navReady = false;
  let navSyncSuspendCount = 0;
  function suspendSync() { navSyncSuspendCount++; }
  function resumeSync() { navSyncSuspendCount = Math.max(0, navSyncSuspendCount - 1); }
  // Desktop (Tauri) has no address bar: the last place is remembered in localStorage and restored on launch
  // through the SAME resolver, so a stale remembered place degrades per #4. Read ONCE at init, before any
  // effect can overwrite it (the persist effect writes on every place change).
  const LAST_PLACE_KEY = "archie.lastPlace.v1";
  const savedLastPlace: Place = parsePlace(safeGet(LAST_PLACE_KEY) ?? "");

  // --- Transient screen state mirrors (ADR-0024 #6). Bound into the child screens; App remembers them
  // across the child's remount within the session. The overview's GRID scroll offset is per-slug (an
  // App-instance Map keyed by exhibit slug — replaces the retired canvas's per-slug pan-zoom); the library
  // search is one place, so App-instance state is its session memory (resets on reload). (The overview's
  // Grid/List mode + grid density are PERSISTED prefs owned in view-prefs, not transients.) ---
  const overviewScrollTops = new Map<string, number>();
  let ovScrollInitial = $state(0); // the offset handed DOWN to restore on enter (set only by restoreOverviewScroll)
  let ovScrollSlug = ""; // the exhibit the CURRENT overview grid belongs to — the map key for its scroll writes
  let gallerySearch = $state("");
  let libraryPlace = $state.raw<LibraryPlace>(); // where the library page was left, and by which exhibit
  // The overview's search and sort last from the overview to an item and back, no longer: a filter that the
  // author has forgotten makes media look lost. Opening an exhibit and adding media both show all of it.
  let overviewSearch = $state("");
  let overviewSort = $state<OverviewSortMode>("reading");
  function showAllMedia() { overviewSearch = ""; overviewSort = "reading"; }
  // Lazy deep-zoom canvas (OpenSeadragon + Annotorious — the largest dep). Loaded the moment the user
  // enters an exhibit (overview or editor), so it's warm by the time an object opens, while staying OUT
  // of the startup bundle (the library landing parses less JS). The editor's existing "Loading…" branch
  // covers the brief first-open gap. Loaded once, then cached.
  const CanvasLazy = lazyComponent(() => import("@render/svelte/Canvas.svelte"));
  $effect(() => { if (vs.view !== "library") CanvasLazy.preload(); });
  // Lazy heavy editors, loaded only on the (rare) paths that use them — out of the startup bundle.
  const AvEditorLazy = lazyComponent(() => import("./AvEditor.svelte"));
  const NarrativeEditorLazy = lazyComponent(() => import("./NarrativeEditor.svelte"));
  $effect(() => { if (vs.view === "editor") NarrativeEditorLazy.preload(); });
  // The Publish surface loads alongside the publish flows (ensurePub) — it only renders under {#if pub}.
  // ONE component now (Archie-1921 — PublishDialog + the Publish wizard merged into one scrimmed surface).
  const PublishLazy = lazyComponent(() => import("./Publish.svelte"));
  const PreviewDialogLazy = lazyComponent(() => import("./PreviewDialog.svelte"));
  // CmdK (⌘K cite palette — text Search + image Browse in one surface) loads on first open (rare at startup).
  const CmdKLazy = lazyComponent(() => import("./CmdK.svelte"));
  // Per-exhibit Playground/Project: a bundled EXAMPLE is a template —
  // opening it is a playground (banner, nothing saved); a USER-CREATED exhibit is a project (saved, no
  // banner). One role per exhibit, one path in/out. "Keep a copy" forks an example into a saved exhibit.
  // The stored seedVersion says which one it is: an author's exhibit can have the slug of an example.
  const exampleSlugs = $derived(new Set(lib.meta.exhibits.filter(isBundledExample).map((e) => e.slug)));
  const isTemplate = (slug: string) => exampleSlugs.has(slug);
  // SafetyState's "Action needed" input (Archie-c76d): true
  // once any exhibit is real (non-template) work OR library-level meta has been authored (title/summary/
  // credit — decision (d); extended app-locally in hasRealWorkIn, no model fields added).
  const safetyHasRealWork = $derived(hasRealWorkIn(lib.meta.exhibits, isTemplate, {
    ...(lib.meta.title !== undefined ? { title: lib.meta.title } : {}),
    ...(lib.meta.summary !== undefined ? { summary: lib.meta.summary } : {}),
    ...(lib.meta.rights !== undefined ? { rights: lib.meta.rights } : {}),
    ...(lib.meta.requiredStatement !== undefined ? { requiredStatement: lib.meta.requiredStatement } : {}),
  }));

  // --- imported-image assets: stored in OPFS, source "/assets/{name}", resolved to blob: URLs ---
  // ASSET_PREFIX / isAsset live in store.ts now (one definition — App + publish flows share it).
  // Masters-on-demand (SCALE-GALLERY Phase 1.2 — asset-urls.svelte.ts): thumbs resolve EAGERLY for the
  // whole exhibit (the grid needs every plate); the full-res master (canvas/OSD source) is minted only
  // for the object in view. Injected readers/revoke keep the mint lifecycle unit-testable.
  const assets = createAssetUrls({
    readMaster: readAssetUrl,
    readThumb: readThumbUrl,
    revoke: (u) => URL.revokeObjectURL(u),
    assetName: (src) => (isAsset(src) ? src.slice(ASSET_PREFIX.length) : null),
    // Phase 4: AV masters stream via a native asset:// URL on desktop (convertFileSrc) — no multi-GB
    // blob in heap; returns null on web, so AV falls back to the blob: master. Images never use it.
    resolveNativeAv: residentAssetUrl,
  });

  // --- per-exhibit annotation SESSION state machine (the DOMINO cut — exhibit-session.svelte.ts).
  // Owns session / annDir / storeReady / dirty + the autosave lifecycle + the ATOMIC open transition
  // (fix #3). The editor CURSOR (selected/editing/creating/currentObjectId) + the epoch tick bridge
  // (Archie-acdd) stay in App (bind:-bound).
  // `bnd` deps are deferred getters (bnd is created below) — called only at action time, never at init. ---
  const sess = createExhibitSession({
    baseUrl: BASE,
    author: () => author,
    isTemplate,
    seedFor: (slug) => seededFor(author, slug),
    markExhibitDirty: (slug) => bnd.markExhibitDirty(slug),
    autosaveToFolder: () => void bnd.autosaveToFolder(),
    touchBinding: () => bnd.touch(),
    // Torn/corrupt annotation store on open (Issue 19): surface it (the readable notes still load and
    // nothing is overwritten — the session refuses to seed-fresh-over a torn store). Same window.alert
    // channel the file/IIIF/CSV load errors already use.
    onLoadCorruption: (slug, corrupt) => {
      console.warn(`Archie: annotation store for "${slug}" is partially unreadable`, corrupt);
      window.alert(`Some notes in this exhibit couldn't be read (${corrupt.length} damaged page${corrupt.length === 1 ? "" : "s"}). The readable notes are shown and nothing was overwritten — export a backup before editing further.`);
    },
  });
  // Thin App-side wrappers preserve the zero-arg save()/scheduleSave() call sites (they thread the live slug).
  const save = () => sess.save(vs.currentSlug);
  const scheduleSave = () => sess.scheduleSave(vs.currentSlug);

  // --- Structure rev-log (Archie-42f3; DEFAULT ON since Archie-b0b1) — read ONCE at boot. ON (the
  // default): section mutations reconcile into the append-only structure log (spine/structure.ts),
  // persist beside the annotation history, and library.json's `sections` becomes the log's projection
  // snapshot. The archie.structureRevlog flag now survives only as an emergency KILL-SWITCH ("0" →
  // OFF): OFF makes everything below inert — no structure/ dir, no reads/writes, setSections behaves
  // byte-identically to the pre-revlog build. Conflict RESOLUTION UI is Studio-UX map territory
  // (Archie-d71c/90f1) — here plural heads only GATE editing (NarrativeEditor conflictedIds).
  const STRUCTURE_REVLOG = structureRevlogEnabled();
  const structure = createStructureSession({
    author: () => author,
    openStructDir: openExhibitStructureDir,
    enqueue: enqueueSave,
    isTemplate,
  });
  const flushAuthoring = createAuthoringFlush(save, (slug) => structure.flush(slug), () => vs.currentSlug, () => lib.persist());
  let reloadProblem = $state<string | null>(null); // why the last Reload click kept this page
  let reloading = false;
  async function reloadAfter(store: () => Promise<string | null>) {
    if (reloading) return;
    reloading = true;
    reloadProblem = await reloadSafely(store);
    reloading = false;
  }
  function reloadStudio() {
    return reloadAfter(async () => {
      if (writerLock.promoted) prepareToWrite("promoted");
      if (!writerLock.canWrite) return null; // nothing here can be stored, and the banner says so
      const flushed = await flushAuthoring().then(() => true, () => false);
      // A failed note save does not reject: it leaves the session dirty.
      if (flushed && !(sess.storeReady && sess.dirty)) return null;
      if (saveStatus.unstored) return "Your last changes are not stored yet."; // SaveProblem says why
      return saveStatus.error ?? "Your latest changes couldn't be stored. Try again.";
    });
  }
  // Load the entered exhibit's structure log (once per slug; seeds from a pre-revlog `sections` array
  // on the first flag-on run). Reruns on meta changes but ensureLoaded no-ops once loaded.
  $effect(() => {
    if (!STRUCTURE_REVLOG || vs.view === "library") return;
    const ex = vs.currentExhibit;
    if (!ex) return;
    void structure.ensureLoaded(ex.slug, ex.id, ex.sections ?? []);
  });
  // Flag-ON commit hook (called from setSections/confirmClear AFTER today's patch): reconcile the
  // array into the log; when the log's projection disagrees with the array (a gated conflict kept a
  // row, an un-delete restored content), re-snapshot the PROJECTION into library.json — the log is
  // the source when the flag is on, library.json its snapshot.
  function applyStructure(slug: string, sections: Section[]) {
    const ex = lib.meta.exhibits.find((e) => e.slug === slug);
    if (!ex) return;
    const ws = structure.apply(slug, ex.id, sections);
    if (ws && JSON.stringify(ws.sections) !== JSON.stringify(sections)) lib.patchExhibit(slug, { sections: ws.sections });
  }

  // --- Library binding (invention #3, CONTEXT three-configs persistence): WHERE this Library's canonical
  // bytes live. unbound = OPFS-only (this browser); folder = Chromium FSA autosave-in-place; file = a
  // .archie.zip on disk (Save downloads it). Capability picks folder-vs-file; the user sees only "where". ---
  // Binding state machine lives in the binding store now (worklist 0.3 cut 1 — binding-store.svelte.ts);
  // `bnd` is created below the publish primitives it depends on. The App keeps only zip-open chrome.
  let collabNote = $state<string | null>(null); // ⑧: who-wrote-what after opening a zip (dismissible)
  const PROJECT_TITLE = "Archie Library";
  // Cross-tab single-writer (Issue 22 / ledgers/TABS.md): the first tab to open this working library holds
  // the Web Lock and may save; a second tab is read-only (the save-queue gate refuses its writes) until it
  // takes over. claimed + wired to the queue gate in onMount.
  const writerLock = createWriterLock(WORKING_STORE_ID, {
    onPromoted: () => void restartIfIdle(),
    onDemoted: () => {
      typed.commit();
      sess.parkUnstored(); // notes from the last moments of writing; the next start stores them
      if (fallbackNotice === PROMOTED_NOTICE) fallbackNotice = null;
    },
  });
  // A reader becomes the writer only by a reload (writer-lock.svelte.ts says why). This mark, in the tab's own
  // sessionStorage, tells the next page to take the role: "asked" by a person, or "promoted".
  const TAKE_OVER_KEY = "archie.takeOver";
  const PROMOTED_NOTICE = "The other tab closed, so this tab reloaded with the latest version of your library. You can edit here now.";
  function prepareToWrite(why: "asked" | "promoted") {
    typed.commit();
    sess.parkUnstored();
    try { sessionStorage.setItem(TAKE_OVER_KEY, why); } catch { /* storage denied: the next page asks for the role in the normal way */ }
  }
  const takeOverEditing = () => reloadAfter(async () => { prepareToWrite("asked"); return null; });
  /** Reload a promoted tab, unless that would break into something. The banner then offers it instead. */
  async function restartIfIdle() {
    const idle = () => writerLock.promoted && !modality.hasScrim && !bnd.busy && !messages.importing
      && (document.hidden || !typingInField({ target: document.activeElement }));
    if (reloading || !idle()) return;
    reloading = true;
    const problem = await whyNoReload();
    reloading = false;
    if (!idle()) return; // since then the person began to type, or another tab took the role
    reloadProblem = problem;
    if (problem === null) { prepareToWrite("promoted"); location.reload(); }
  }
  // The gate comes first: until the role is settled, and in a reader tab, the store refuses every write.
  setWriterGate(() => writerLock.canWrite);
  setWriterOtherName(() => writerLock.otherName); // Archie-198c: names the writer in the refusal message
  let takeOver: string | null = null;
  try { takeOver = sessionStorage.getItem(TAKE_OVER_KEY); sessionStorage.removeItem(TAKE_OVER_KEY); } catch { /* storage denied */ }
  const roleSettled = writerLock.claim({ steal: takeOver !== null }); // asked now, answered while the page mounts
  // Archie-198c: name the other tab when we know it (rendered via plain text interpolation below, never
  // {@html} — the name is untrusted same-origin text). otherName is null when that tab is anonymous or
  // the name couldn't be learned (e.g. no BroadcastChannel) — falls back to the prior impersonal copy.
  const otherTabWho = $derived(writerLock.otherName ? `${writerLock.otherName} is editing this library` : "This library is open");
  // UX-CRITIQUE O1+O2: the ONE "this tab cannot write" condition. tabReadOnly feeds the read-only
  // banner and every SafetyState mount (library / overview / editor) so the header can never offer
  // "Try again" in a tab whose writes the save-queue gate refuses by design; canWriteNow is its
  // complement, shared by the overview's affordance gating and the destructive keyboard paths so
  // none can drift. Pre-claim (otherTabActive still false) it reads writable — no read-only flash
  // at boot; the save-queue's writer gate still refuses that brief window as before.
  const tabReadOnly = $derived(writerLock.otherTabActive && !writerLock.canWrite);
  const canWriteNow = $derived(!tabReadOnly);
  /** Run an act that a read-only tab refuses. Its controls are disabled there, but another tab can take over
   *  while a dialog is open: then say why nothing happened. */
  function unlessReadOnly(act: Promise<unknown>): void {
    void act.catch((e: unknown) => {
      if (!(e instanceof ReadOnlyTabError)) throw e;
      messages.say(LIBRARY, { message: e.message, ok: false });
    });
  }
  let zipInputEl = $state<HTMLInputElement | null>(null); // hidden picker for "Open" on non-Chromium
  let csvEl = $state<HTMLInputElement | null>(null); // hidden picker for the notes-CSV import (⑥)
  let wadmEl = $state<HTMLInputElement | null>(null); // hidden picker for the WADM/JSON import (⑦)
  // Until the start is done, the startup screen stays in place of the app. The library in memory is still the
  // built-in one, and the start chooses the first screen last, so whatever a person did before then would be lost.
  let started = $state(false);
  // Why the library was not opened. The start then ends here, and the startup screen says so: a "New exhibit"
  // pressed in the app would store the built-in library over the one that was refused.
  let startupFailure = $state<string | null>(null);
  // Some private windows have no storage at all. Archie works there, but keeps nothing.
  let storesHere = $state(true);
  /** The page may be closing: park what is not stored. A closing page does not take the focus from a field, so
   *  ask for its text first. */
  function parkPending() {
    if (!writerLock.canWrite) return;
    typed.commit();
    sess.parkPending();
    lib.parkUnsaved();
  }
  /** What a start leaves for later, so that the first screen does not wait for it or fail with it. */
  function tendStoredLibrary() {
    if (writerLock.canWrite) void removeOldLibraries().catch((e: unknown) => console.warn("[store] an old or unfinished library could not be removed", e));
    // A reader shows what it read at its own start. When that library is gone, it can only start again.
    const restartIfGone = () => {
      if (!writerLock.canWrite) void libraryIsGone().then((gone) => { if (gone) void reloadAfter(async () => null); });
    };
    restartIfGone(); // it may have gone during the start
    if (typeof BroadcastChannel !== "undefined") new BroadcastChannel(LIVE_CHANNEL).onmessage = restartIfGone;
  }
  // Boot into the Library. library-boot.ts loads the authored library and brings it up to date.
  onMount(async () => {
    await roleSettled; // before anything reads the store
    storesHere = canStore();
    startupFailure = await bootLibrary({
      defaults: DEFAULT_EXHIBITS,
      install: (meta) => lib.setMeta(meta), // set-only: persist stays conditional
      persist: () => lib.persist(),
    }).catch((e: unknown) => {
      console.error("[store] the library could not be opened", e);
      return "Archie couldn't open your library. Reload to try again.";
    });
    if (startupFailure !== null) {
      writerLock.release(); // no session, and no role: nothing writes over a store that could not be read
      return;
    }
    // Restore recents + the active-binding DESCRIPTOR so the chip shows continuity ("bound to X");
    // the folder handle's permission re-grants lazily on the next write (binding store boot).
    bnd.boot();
    // Park first: a tab without the lock parks nothing. A hidden page can be discarded with no further
    // event, so hiding parks too. Leaving the window parks for a tab in another window: it can take over and
    // read the store before this tab hears of it.
    window.addEventListener("beforeunload", parkPending);
    window.addEventListener("blur", parkPending);
    document.addEventListener("visibilitychange", () => { if (document.hidden) parkPending(); void restartIfIdle(); });
    // Give the role up only when the page really goes. A page that the browser kept and shows again has an
    // old copy and no role, so it starts again.
    window.addEventListener("pagehide", () => writerLock.release());
    window.addEventListener("pageshow", (e) => { if (e.persisted) location.reload(); });
    // Notes the last page parked while it closed go back into the store before anything reads it. Only the
    // writer tab may do that; a reader leaves them parked.
    if (writerLock.canWrite) for (const slug of lib.meta.exhibits.map((e) => e.slug)) {
      if (isTemplate(slug) || !hasParkedNotes(slug)) continue;
      await enqueueSave(`ann:${slug}`, "Notes", async () => {
        const dir = await openExhibitAnnotationsDir(slug);
        if (dir) await restoreParkedNotes(slug, dir, () => author, BASE);
      });
      bnd.markExhibitDirty(slug); // a bound folder does not have them either
    }
    // Restore a saved GitHub session (Task 13) — desktop only; web / no stored token resolves null with
    // no network. Non-blocking: the publish machine's live `initialSession` getter picks it up whenever
    // it lands, so a return visit opens straight on the one-click update. Dynamic import keeps the deploy
    // module out of the startup parse.
    void import("./deploy/deploy-flows.svelte.js").then((m) => m.restoreSession()).then((sess) => { initialSession = sess; }).catch(() => {});
    // --- Place-addressable navigation boot (ADR-0024 #5). Wire back/forward + manual hash edits, then install
    // the INITIAL place through the resolver. Web: the URL is authoritative (a bare URL is Library Home).
    // Desktop (Tauri, no address bar): restore the remembered place. Both degrade a stale place per #4. Runs
    // AFTER the library meta is loaded above so resolvePlace sees the real exhibits. replaceState (not push)
    // so boot leaves exactly one history entry. ---
    window.addEventListener("popstate", onLocationChange);
    window.addEventListener("hashchange", onLocationChange);
    navReady = true;
    try { await applyPlace(isTauri() ? savedLastPlace : parsePlace(location.hash), "replace"); }
    finally { started = true; tendStoredLibrary(); }
    if (takeOver === "promoted" && writerLock.canWrite) fallbackNotice ??= PROMOTED_NOTICE;
    void bnd.autosaveToFolder(); // edits that the last page stored and did not mirror
  });

  // The exhibit that will replace the library screen when its files are read. Until then the library can still
  // be seen, but not used: a dialog opened there would vanish, half filled in, when the exhibit arrives.
  let opening = $state<{ slug: string; title: string } | null>(null);
  // Open an exhibit: load its per-exhibit annotation log (seed the sample if empty) and land on its
  // Overview. Wrapped in suspend/resume so this multi-step async transition pushes ONE history entry — the
  // settled landing place — not the intermediate cursor mutations (see syncUrl).
  async function openExhibit(slug: string) {
    suspendSync();
    try {
    const prevSlug = vs.currentSlug;
    const ex = lib.meta.exhibits.find((e) => e.slug === slug);
    if (vs.view === "library") opening = { slug, title: ex?.title ?? slug };
    // The editor CURSOR + reading display are App-owned VIEW state — reset them synchronously up front
    // (cheap, no await), matching the original ordering where currentSlug moves before the async load.
    vs.currentSlug = slug;
    vs.currentObjectId = ex?.objects[0]?.id ?? "o1";
    editingObjectId = null; // drop any overview pencil edit-cursor from the outgoing exhibit
    vs.selected = null;
    vs.editing = null;
    vs.creating = null;
    placingPendingId = null; // drop any armed placement from the outgoing exhibit
    csvMappingSheet = null; // its notes would land in the incoming exhibit
    clearSel(); selectMode = false; // selection is exhibit-scoped (Phase 2) — the incoming exhibit starts clean
    showAllMedia();
    const pendingLoadGeneration = ++pendingNotesLoadGeneration;
    void loadPendingNotes().then((m) => {
      // The load belongs to the exhibit that started it. A slower read from the outgoing exhibit must
      // never install its list after navigation has already moved the cursor elsewhere. The generation
      // also distinguishes A→B→A: the first A read is stale even though its slug matches again.
      if (vs.currentSlug === slug && pendingLoadGeneration === pendingNotesLoadGeneration) pendingNotes = m[slug] ?? [];
    }).catch((e) => {
      console.error("[store] pending notes could not be read", e);
      if (vs.currentSlug === slug && pendingLoadGeneration === pendingNotesLoadGeneration) pendingNotes = [];
    }); // this exhibit's coordinate-free imports awaiting a box
    rdg.resetForExhibit(); // fresh exhibit = everything visible, pen on base (fixes the cross-exhibit leak)
    model.editorFilter = "all"; // the editor lens is exhibit-scoped too — a filter from the outgoing exhibit must not silently hide notes here
    previewSlug = null; firstAddCueSlug = null; removals = []; // drop any narrative-staging cue from the outgoing exhibit
    // The SESSION swap is now one ATOMIC transition (fix #3): exhibit-session.open flushes the OUTGOING
    // exhibit, resolves THIS exhibit's thumbs, then loads/seeds + installs session/annDir/storeReady in a
    // single synchronous batch — no subscriber ever sees a half-opened exhibit (the old inline version
    // interleaved 7 mutations across 2 awaits). Thumb resolution stays App-owned (the `assets` store),
    // injected into the transition so it lands inside the same atomic open. The current object's MASTER is
    // minted separately, on `current` change (the $effect below) — masters-on-demand, Phase 1.2.
    await sess.open(prevSlug, {
      slug,
      resolveAssets: () => assets.resolveThumbs(slug, ex?.objects ?? []), // OPFS /assets → thumb blob: URLs
    });
    // ADR-0024 #2: Overview is MANDATORY. Every exhibit — one object, many, or empty — lands on its
    // Overview; the old single-object skip (→ editor) is removed, so the same click always reaches the
    // same screen and the editor is always one explicit step deeper. Single-object exhibits still need
    // the overview's narrative strip, details, and add-media surface — the skip stranded those.
    enterOverview(slug);
    } finally {
      if (opening?.slug === slug) opening = null;
      resumeSync();
      syncUrl(); // push the settled landing place (no-op if a caller/history replay is still suspending)
    }
  }
  // Enter the overview scale for `slug`, restoring the grid scroll offset remembered for it within this
  // session (ADR-0024 #6). The single funnel for "show overview" so restore never gets skipped. (Grid/List
  // mode + density are persisted view preferences read live by the child; scroll is the transient here.)
  function enterOverview(slug: string) {
    restoreOverviewScroll(slug);
    if (vs.view === "library") libraryPlace = { top: window.scrollY, slug };
    vs.view = "overview";
  }
  async function backToLibrary() {
    sess.cancelPendingSave();
    await save();
    assets.revokeAll(); // free the previous exhibit's blob: URLs (thumbs + master slot)
    editingObjectId = null; // drop any overview pencil edit-cursor as we leave the overview
    if (libraryPlace?.slug !== vs.currentSlug) libraryPlace = { top: libraryPlace?.top ?? 0, slug: vs.currentSlug }; // opened by its address
    vs.view = "library";
  }
  // Overview ↔ object (invention #1): descend from a plate into close annotation, then climb back. Going
  // back to the overview KEEPS the resolved thumbnails (unlike backToLibrary, which frees them).
  // A plain plate/rail open must drop any stale beat focus itself: switchObject's focusSectionId reset is
  // guarded by `id === currentObjectId` (early return), so re-opening the object a deep link just landed on
  // (e.g. overview → beat → back → same object's plate) would otherwise leave the old focusSectionId armed —
  // NarrativeEditor's activeSectionId effect would then steal focus/scroll on a click that meant
  // nothing more than "open this object" (code review, Archie-696d follow-up).
  function openObject(objId: string) { editingObjectId = null; vs.switchObject(objId); focusSectionId = null; vs.view = "editor"; }
  // Library-Gallery wall click-through (Phase 3.2): open an object in ITS exhibit's editor. ALWAYS
  // openExhibit first — `currentSlug` is a cursor, NOT a "this exhibit is loaded" flag: after
  // backToLibrary (assets.revokeAll emptied the thumbs) or at boot/post-replace, currentSlug can name a
  // slug whose SESSION isn't installed, so a same-slug shortcut would open an editor with blank rails.
  // The card path already re-opens same-slug via openExhibit — pay the same (cheap) cost.
  async function openObjectInExhibit(slug: string, objId: string) {
    await openExhibit(slug);
    if (libraryPlace) libraryPlace = { ...libraryPlace, objectId: objId };
    openObject(objId);
  }
  async function backToOverview() { editingObjectId = null; await save(); enterOverview(vs.currentSlug); }

  // --- Destructive removes (Archie-3f4c). Object → tombstone its notes (ADR-0003 append-only; recoverable
  // via history, orphaned tombstones don't project), then drop the object. Exhibit → clear its annotation
  // log, then drop it; the LAST exhibit leaves a truly-empty library (no DEFAULT_EXHIBITS reseed). ---
  /**
   * The logicalIds of an object's live notes, deduped (Archie-7e5b S3b).
   *
   * `session.notes()` returns every live HEAD, so a conflicted note appears once PER head — a delete
   * loop over it would call `deleteNote` on the same logicalId twice. Dedupe at the source.
   */
  function liveNoteIdsOn(objId: string): LogicalId[] {
    return liveNoteIdsOnCanvas(sess.session.notes(), vs.canvasIdOf(objId), srcOf) as LogicalId[];
  }

  /**
   * Refuse an object removal that would abort half-way (Archie-7e5b S3b), and say why.
   *
   * `deleteNote` resolves the note's linear head, which THROWS on plural heads (the C4 merge
   * contract — a conflicted note has no single head to tombstone). A removal is not transactional: a
   * throw partway through leaves some notes tombstoned and the object still there.
   *
   * So the check runs BEFORE any mutation and refuses the whole operation. All-or-nothing is the
   * only honest option here: skipping the conflicted notes instead would remove the object and strand
   * them pointing at a canvas that no longer exists. This is the same posture as the per-note edit
   * gate (`conflictedNoteIds` at the sidebar) — a conflict is resolved in Review, not routed around.
   *
   * Returns the blocking ids, or an empty array when the removal is safe.
   */
  const conflictsBlockingRemoval = (objIds: readonly string[]): string[] =>
    blockingRemovalConflicts(objIds, liveNoteIdsOn, (id) => model.conflictedNoteIds.has(id));

  function refuseForConflicts(blocking: readonly string[], what: string): void {
    const n = blocking.length;
    refuse(`${what} still ${n === 1 ? "has a note that two people" : `has ${n} notes that two people`} edited at the same time. Open Review to settle ${n === 1 ? "it" : "them"} first — nothing has been deleted.`,
      () => blocking.some((id) => model.conflictedNoteIds.has(id)));
  }

  /** What was removed since this exhibit opened, newest last, each with the act that brings it back. Later edits
   *  do not cancel one: `putBack` finds its place among what is there now. Cleared when an exhibit opens. */
  interface Removal { message: string; undo: () => void }
  let removals = $state.raw<Removal[]>([]);
  const lastRemoval = $derived(canWriteNow ? removals.at(-1) : undefined);
  let notesAtRemoval = -1; // epochTick then. ⌘Z takes the newest act back, so a later note change goes first.
  function offerUndo(removal: Removal) {
    goOn(); // an older success is not about this act
    removals = [...removals, removal];
    notesAtRemoval = epochTick;
    focusUndo();
  }
  function undoRemoval() {
    const last = lastRemoval;
    if (!last) return;
    removals = removals.slice(0, -1);
    last.undo();
    notesAtRemoval = epochTick;
  }
  /** Move the keyboard, once the screen shows the change. */
  function focusOn(selector: string) {
    void tick().then(() => document.querySelector<HTMLElement>(selector)?.focus());
  }
  /** The button that removed the thing is often gone with it. Here, and not where the line is drawn: the next
   *  view draws the line again, and must not take the keyboard. */
  const focusUndo = () => focusOn("[data-undo-removal]");

  /** Remove items with their notes: one stored change, and one Undo for all of it. False = refused. */
  async function removeItems(ids: ReadonlySet<string>, refusalSubject: string): Promise<boolean> {
    const slug = vs.currentSlug, before = vs.OBJECTS;
    const gone = before.filter((o) => ids.has(o.id));
    if (gone.length === 0) return true;
    const blocking = conflictsBlockingRemoval(gone.map((o) => o.id));
    if (blocking.length > 0) { refuseForConflicts(blocking, refusalSubject); return false; }
    const notes = gone.flatMap((o) => liveNoteIdsOn(o.id));
    const restoreNotes = undoWire.removeNotes(notes);
    // The bound folder deletes the files that no item uses (spike-0002). The browser's store keeps them, so
    // after an Undo the next write puts them in the folder again.
    for (const o of gone) {
      const assetName = isAsset(o.source) ? o.source.slice(ASSET_PREFIX.length) : undefined;
      bnd.markObjectRemoved(slug, o.id, assetName, o.originalName ?? o.provenance?.originalName);
    }
    const stored = lib.removeObjects(slug, ids);
    if (ids.has(vs.currentObjectId)) { // keep the cursor on an item that exists: the next one, or the last
      const at = before.findIndex((o) => o.id === vs.currentObjectId);
      const next = before.slice(at).find((o) => !ids.has(o.id)) ?? vs.OBJECTS.at(-1);
      if (next) vs.switchObject(next.id);
    }
    offerUndo({
      message: removedItemsMessage(gone.map((o) => o.label), notes.length),
      undo: () => {
        void lib.setObjects(slug, putBack(vs.OBJECTS, before, ids));
        restoreNotes();
        const first = gone[0]!.id;
        if (vs.view === "editor") vs.switchObject(first);
        focusOn(`[data-plate-id="${CSS.escape(first)}"], [data-obj-id="${CSS.escape(first)}"]`);
      },
    });
    await stored;
    return true;
  }
  const sectionsLosingItems = (ids: ReadonlySet<string>) => sectionsLosing(ids, vs.currentExhibit?.sections ?? []);
  async function removeCurrentObject() {
    if (!(await removeItems(new Set([vs.currentObjectId]), "This item"))) return;
    if (vs.OBJECTS.length === 0) { vs.selected = null; vs.editing = null; vs.creating = null; await backToOverview(); focusUndo(); } // last object → empty exhibit overview (valid post-e5c0)
  }
  // Remove exhibits by slug — the ONE teardown definition (Archie-ddaa), used by singular pencil delete,
  // bulk delete, and undo-import. NOT meta-only: each slug's session + on-disk structure/annotation logs are
  // torn down BEFORE the library.json entries go, or a recreated same-slug exhibit resurrects the orphaned
  // logs. Safe for NON-loaded exhibits (Archie-79be): session/asset teardown runs only for the loaded target.
  // The full ordering rationale (forgetCurrent Archie-79be; structure.forget + clearExhibitStructure Archie-2a9a;
  // content-first / meta-last) lives with the sequence in exhibit-teardown.ts.
  // It refuses, with nothing torn down, in a read-only tab: call it through unlessReadOnly.
  function removeExhibitsById(slugs: string[]) {
    return teardownAndRemoveExhibits(
      {
        keepLogs: async (slug) => {
          if (slug === sess.openSlug) { await sess.save(slug); sess.parkUnstored(); } // a save that failed leaves notes
          await structure.flush(slug).catch(() => {}); // the exhibit's own `sections` hold what could not be stored
          return keepExhibitLogs(slug);
        },
        currentSlug: sess.openSlug ?? vs.currentSlug,
        forgetCurrentSession: () => sess.forgetCurrent(),
        forgetStructure: (slug) => { structure.forget(slug); forgetFailedSaves(slug); },
        clearStructure: clearExhibitStructure,
        clearAnnotations: clearExhibitAnnotations,
        removeMeta: (ss) => lib.removeExhibits(ss),
        revokeAssets: () => assets.revokeAll(),
      },
      slugs,
    );
    for (const slug of slugs) messages.forget(slug); // or a new exhibit of the same name inherits them
  }

  let deletingSlugs = $state<string[]>([]); // the exhibits that the open question is about
  const deleting = $derived(lib.meta.exhibits.filter((e) => deletingSlugs.includes(e.slug)));
  /** What was deleted since this library was opened, newest last. Only in memory, so a reload ends it. */
  interface Deletion { exhibits: ExhibitMeta[]; before: ExhibitMeta[]; putLogsBack: Map<string, () => Promise<void>> }
  let deletions = $state.raw<Deletion[]>([]);
  // An exhibit made since then can have the address of a deleted one. That one has no way back any more.
  const undoable = (d: Deletion) => d.exhibits.filter((e) => !lib.meta.exhibits.some((now) => now.slug === e.slug));
  const lastDeletion = $derived(canWriteNow ? deletions.filter((d) => undoable(d).length > 0).at(-1) : undefined);
  async function deleteExhibits(slugs: string[]) {
    const before = lib.meta.exhibits;
    const putLogsBack = await removeExhibitsById(slugs);
    vs.view = "library";
    deletions = [...deletions, { exhibits: before.filter((e) => putLogsBack.has(e.slug)), before, putLogsBack }];
    focusUndo();
  }
  async function undoDeletion() {
    const last = lastDeletion;
    if (!last) return;
    const back = undoable(last);
    deletions = deletions.filter((d) => d !== last);
    // The logs first. A page that closes in between leaves logs without an exhibit, never the reverse.
    const stored = await enqueueSave("undo-delete", "The deleted exhibits", async () => {
      await Promise.all(back.map(({ slug }) => last.putLogsBack.get(slug)!()));
    }, { told: true });
    if (!stored) {
      deletions = [...deletions, last];
      messages.say(LIBRARY, { message: "Couldn't bring that back, because it couldn't be stored. Free some space on this device, then choose Undo again.", ok: false });
      return;
    }
    void lib.restoreExhibits(putBack(lib.meta.exhibits, last.before, new Set(back.map((e) => e.id))), back.map((e) => e.slug));
    focusOn(`[data-exhibit="${CSS.escape(back[0]!.slug)}"]`);
  }
  // The leading published surface is a pure function of sections.length (ADR-0016): the first section makes the
  // exhibit open with the narrative, and without sections it opens with the grid. The first one is announced once
  // per exhibit; the last one says it in its removal message.
  let firstAddCueSlug = $state<string | null>(null); // slug whose inline "now opens with your narrative" cue is showing
  let previewSlug = $state<string | null>(null); // the exhibit the "Preview how it opens" dialog is showing
  /** The publish projection reads stored data, so an edit still inside its save delay is stored first. */
  async function currentPreviewTree() {
    await flushAuthoring();
    return (await ensurePub()).previewTree();
  }
  function dismissFirstAddCue() { firstAddCueSlug = null; }

  // Persist the authored narrative spine (NarrativeEditor onchange) → ExhibitMeta.sections → publishes as
  // IIIF Ranges (buildFullLibrary → toRanges). Library STRUCTURE persists ungated (sections aren't notes).
  function setSections(sections: Section[]) {
    const first = !vs.currentExhibit?.sections?.length && sections.length === 1;
    lib.patchExhibit(vs.currentSlug, { sections });
    // Flag-ON (Archie-42f3): the committed array ALSO reconciles into the structure rev-log (the
    // appends are the source; the patch above is its snapshot). Inert when the flag is off.
    if (STRUCTURE_REVLOG) applyStructure(vs.currentSlug, sections);
    if (sections.length === 0) firstAddCueSlug = null; // no longer true
    if (first && !firstAddSeen(vs.currentSlug)) {
      firstAddCueSlug = vs.currentSlug;
      markFirstAddSeen(vs.currentSlug); // now, so that a refresh before the dismiss does not show it again
    }
  }
  function removeSection(id: string) {
    const before = vs.currentExhibit?.sections ?? [];
    const at = before.findIndex((s) => s.id === id);
    if (at < 0) return;
    if (framingSectionId === id) framingSectionId = null;
    setSections(before.filter((s) => s.id !== id));
    offerUndo({
      message: `Removed section “${before[at]!.title || `Section ${at + 1}`}”.${before.length === 1 ? " The exhibit opens with its media again." : ""}`,
      undo: () => {
        setSections(putBack(vs.currentExhibit?.sections ?? [], before, new Set([id])));
        focusOn(`[data-section-id="${CSS.escape(id)}"]`);
      },
    });
  }
  // --- narrative camera FRAMING (ADR-0005 + placement correction 2026-05-25) ---
  // A Section's camera (`start`) is set by FRAMING it on the editor canvas — the same gesture as a note's
  // geometry — not by typing a fragment. "Frame camera" on a section rail-JUMPS to that section's object
  // (an explicit, visible move — never an implicit rebind), then arms the canvas draw; the next drawn box
  // (or AV in-out) becomes the camera instead of creating a note. Navigating between objects (navigateToSection)
  // WALKS the spine: only "Change" in the open section changes the object that the section shows.
  let framingSectionId = $state<string | null>(null);
  function startFraming(sectionId: string) {
    const s = (vs.currentExhibit?.sections ?? []).find((x) => x.id === sectionId);
    if (!s) return;
    vs.switchObject(s.objectId); // jump the rail to the section's object so you frame on the right canvas
    vs.creating = null; // framing and new-note are mutually exclusive gestures
    framingSectionId = sectionId; // arms the OSD box draw via drawArmed (image objects); AV frames via "Set in"
  }
  function cancelFraming() { framingSectionId = null; }
  // Capture a framed camera onto the section (objectId = the object now in view, set when framing began).
  function setSectionStart(sectionId: string, start: string) {
    setSections((vs.currentExhibit?.sections ?? []).map((s) => (s.id === sectionId ? { ...s, start, objectId: vs.currentObjectId } : s)));
  }

  // --- narrative card NAVIGATION (mirrors the viewer's NarrativeReader.activate) ---
  // A narrative card is the control that MOVES between the exhibit's objects: clicking it jumps the rail to
  // the section's object and FOCUSES its framed region on the canvas, so the author sees exactly what the
  // section shows — the editor counterpart of the reader's focus={activeSection.start} (NarrativeReader.svelte).
  let focusSectionId = $state<string | null>(null);
  let focusSectionIsNew = $state(false); // it was just added, so its title takes the focus
  function navigateToSection(sectionId: string, isNew = false) {
    const s = (vs.currentExhibit?.sections ?? []).find((x) => x.id === sectionId);
    if (!s) return;
    if (s.objectId !== vs.currentObjectId) goOn();
    // rail-jump to the section's object. switchObject early-returns (no-op, INCLUDING skipping its own
    // focusSectionId reset) when already on that object — harmless here because the next line sets
    // focusSectionId unconditionally regardless of which branch switchObject took.
    // A section can outlive its object. It still opens, and the canvas stays where it is.
    if (vs.OBJECTS.some((o) => o.id === s.objectId)) vs.switchObject(s.objectId);
    focusSectionIsNew = isNew;
    focusSectionId = sectionId; // set AFTER switchObject → drives the canvas focus fragment + the open section
  }
  /** "Go to" in the open section asks for the canvas, which is out of view where the parts stack. */
  let mainEl = $state<HTMLElement | null>(null);
  function showSection(sectionId: string) {
    navigateToSection(sectionId);
    void tick().then(() => mainEl?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }
  // --- Spine deep link (Archie-696d, decision Archie-da38): each read-only overview spine row is a beat
  // link — "editor at the beat's object with the Narrative panel scrolled to that section". ADR-0024 #1
  // ("selected notes/panels/scroll are never in the URL") rules out a new URL rung for the section, so the
  // PLACE pushed is the ordinary editor place (unchanged grammar; browser back lands on the overview place
  // that's already in history — no special-casing needed). WHICH section to focus is transient screen state,
  // carried through the same focusSectionId channel the in-editor "Go to" card control already drives
  // (navigateToSection, above) — NarrativeEditor turns a focusSectionId change into scroll and opens
  // that section. A section whose object was removed opens too, because there the author gives it another one.
  function openBeat(sectionId: string) {
    goOn();
    editingObjectId = null;
    vs.view = "editor";
    showNarrative();
    navigateToSection(sectionId);
  }
  // STATE → URL. Runs after any SETTLED place change and pushes a NEW history entry (ADR-0024 #3 — including
  // filmstrip object switches, which flow through currentObjectId). Suspended during multi-step transitions
  // and history replay; a hash-only URL keeps the /studio/ pathname, so this is base-path/static-host safe.
  function syncUrl() {
    if (!navReady || navSyncSuspendCount > 0) return;
    const url = serializePlace(vs.currentPlace);
    if (url === committedUrl) return;
    committedUrl = url;
    history.pushState({ url }, "", url);
    rememberLastPlace(url);
    fallbackNotice = null; // any successful (push) navigation clears a stale degrade notice (N2)
  }
  $effect(() => { void vs.currentPlace; syncUrl(); });
  // Desktop-only: remember the last place so a relaunch (no address bar) can restore it (ADR-0024 #5).
  function rememberLastPlace(url: string) {
    if (!isTauri()) return;
    safeSet(LAST_PLACE_KEY, url);
  }
  // Best-effort session memory for the overview's transient look (ADR-0024 #6): restore/remember the GRID
  // scroll offset per slug (replaces the retired canvas's tx/ty/z restore — the grid persists no pan/zoom).
  // Restore hands the saved offset DOWN on enter; the child reports UP via two channels (see the decoupling
  // rationale on ExhibitOverview's scrollTop/onscrolled/onscrollflush props — a scroll position can't be
  // two-way bound). BOTH writes key on `ovScrollSlug` — the exhibit captured at enter time — never
  // `currentSlug`: a URL/back-forward jump can move currentSlug to another place before the outgoing grid's
  // write lands, and the flush in particular fires from unmount cleanup after currentSlug has moved.
  function restoreOverviewScroll(slug: string) {
    ovScrollSlug = slug;
    ovScrollInitial = overviewScrollTops.get(slug) ?? 0;
  }
  // LIVE report (native scroll event). Suspend-guarded: during an A→B overview switch (grid stays mounted,
  // no unmount) the browser can fire a stray scroll for A's leftover offset after ovScrollSlug has flipped
  // to B — the guard drops it; the post-transition reports + B's restore are the truth.
  function rememberOverviewScroll(top: number) {
    if (navSyncSuspendCount > 0 || !ovScrollSlug) return;
    overviewScrollTops.set(ovScrollSlug, top);
  }
  // UNMOUNT flush (synchronous, from the grid's $effect cleanup). Deliberately UNGUARDED: it fires while
  // leaving overview (→ editor/library), which happens inside applyPlace's suspended window — a suspend
  // guard here would drop the very write that fixes the lost-final-offset race (the reason the native scroll
  // report alone is insufficient: setting scrollTop / coalesced wheel events don't dispatch 'scroll'
  // synchronously). It's safe unguarded because leaving overview never re-enters (never re-keys
  // ovScrollSlug), so this always targets the grid's own exhibit.
  function flushOverviewScroll(top: number) {
    if (!ovScrollSlug) return;
    overviewScrollTops.set(ovScrollSlug, top);
  }

  // URL → STATE. Apply a place to the view, degrading an unresolvable one to its nearest surviving ancestor
  // (ADR-0024 #4) and naming what was missing. Suspends the sync effect for the whole transition, then does
  // its OWN history bookkeeping: push a fresh entry, replace the bar in place (boot + a degrade correction),
  // or stay silent (a back/forward we're only reflecting).
  async function applyPlace(target: Place, history_: "push" | "replace" | "silent") {
    const res = resolvePlace(target, librarySnapshot(lib.meta.exhibits));
    fallbackNotice = noticeFor(res.missing);
    // Commit the URL + guard SYNCHRONOUSLY, before the first await (B1). A single back/forward fires
    // popstate AND hashchange back-to-back; the second handler runs after this function's synchronous
    // prefix (JS is single-threaded, and gotoPlace's await is below). If committedUrl were only updated
    // after that await, the second event would see a stale guard and start a CONCURRENT applyPlace
    // (double backToLibrary/save/revoke, a second openExhibit flushing mid-open). Updating it here — and
    // doing the history op here — closes that window before we ever yield.
    const url = serializePlace(res.place);
    committedUrl = url;
    rememberLastPlace(url);
    const mode = history_ === "silent" && res.degraded ? "replace" : history_;
    if (mode === "push") history.pushState({ url }, "", url);
    else if (mode === "replace") history.replaceState({ url }, "", url);
    // Now move the view (async — session load). Suspended so intermediate cursor states don't re-push;
    // currentPlace settles on res.place, which already equals committedUrl, so the resumed effect no-ops.
    suspendSync();
    try { await gotoPlace(res.place); }
    finally { resumeSync(); }
  }
  // Move the view to a (already-resolved) place, reusing the real transitions so sessions load exactly as a
  // click would. currentSlug is only a cursor (see openObjectInExhibit), so re-open unless we're already
  // inside this exhibit at a non-library scale.
  async function gotoPlace(place: Place) {
    if (place.kind === "library") {
      if (vs.view !== "library") await backToLibrary();
      return;
    }
    if (vs.view === "library" || vs.currentSlug !== place.slug) await openExhibit(place.slug); // lands overview (#2)
    if (place.kind === "overview") enterOverview(place.slug);
    else openObject(place.objectId); // switchObject + view = editor
  }
  // The fallback strip copy (ADR-0024 #4): one plain sentence naming what wasn't found (WWWWH-first).
  function noticeFor(m: Missing | null): string | null {
    if (!m) return null;
    if (m.kind === "exhibit") return `That exhibit (“${m.slug}”) isn’t in this library anymore, so this is your library.`;
    const title = lib.meta.exhibits.find((e) => e.slug === m.slug)?.title ?? m.slug;
    return `That item isn’t in “${title}” anymore, so this is the exhibit.`;
  }
  // Back/forward AND a manually-typed hash both land here (popstate + hashchange). The committedUrl guard
  // dedupes the two events browsers fire together and ignores echoes of the place we already show.
  function onLocationChange() {
    const place = parsePlace(location.hash);
    if (serializePlace(place) === committedUrl) return;
    goOn();
    void applyPlace(place, "silent");
  }

  // The framed region the active card points at, passed to Canvas.focus to fit the viewport to it (ADR-0005
  // Section.start). Gated on object-match so a stale fragment never fits the wrong canvas; a temporal `t=` AV
  // fragment no-ops on the spatial canvas anyway (AV uses AvEditor, which takes no focus).
  const focusSection = $derived((vs.currentExhibit?.sections ?? []).find((s) => s.id === focusSectionId) ?? null);
  const canvasFocus = $derived(focusSection && focusSection.objectId === vs.currentObjectId ? (focusSection.start ?? null) : null);
  // Section count for the Narrative accordion header (shown even when that panel is collapsed).
  const narrativeSectionCount = $derived((vs.currentExhibit?.sections ?? []).length);
  // Section creation lives in App (NarrativeEditor is display-only): the narrative panel's create row calls
  // these. A new section is anchored to the item you're viewing; "from a note" seeds object + camera + prose
  // from an existing Note (ADR-0005 model-(A) mitigation). Either one opens with its title ready to type over.
  const newSectionId = () => `s-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`;
  function appendSection(seed: Pick<Section, "objectId" | "start" | "prose">) {
    const secs = vs.currentExhibit?.sections ?? [];
    const id = newSectionId();
    setSections([...secs, { id, title: `Section ${secs.length + 1}`, ...seed }]);
    navigateToSection(id, true);
  }
  // The new section shows the item in view, so the button says which one it is when there is a choice.
  const addSectionLabel = $derived(vs.OBJECTS.length > 1 && vs.current ? `Add a section with ${vs.current.label}` : "Add a section");
  function addSection() {
    if (vs.currentObjectId) appendSection({ objectId: vs.currentObjectId });
  }
  function addSectionFromNote(n: { objectId: string; start?: string; prose?: string }) {
    appendSection({ objectId: n.objectId, ...(n.start ? { start: n.start } : {}), ...(n.prose ? { prose: n.prose } : {}) });
  }

  // --- Inspector panel (Archie-d48e navigator/inspector split; supersedes the Archie-b671 dock): the RIGHT
  // panel is "what is selected" — the object's notes list, with the selected note expanding IN PLACE into the
  // WADM form (no separate dock, no cross-canvas twin of the selected note). Selecting a note in the list OR a
  // canvas marker populates it; Esc deselects (the existing Esc ladder); its width is a persisted view pref. ---
  // Inspector width: a px OVERRIDE of the CSS clamp() default (null ⇒ default ~320px), persisted via
  // view-prefs (Archie-c7ef). Local $state mirrors the pref so ResizeDivider can bind it; oncommit writes back.
  let inspectorWidth = $state<number | null>(viewPrefs.inspectorWidth);
  // The left navigator's Narrative row is a COLLAPSED accordion (Archie-d48e): the row shows the section
  // count and expands to reveal the existing create-row + NarrativeEditor. Component state only, never routed
  // to the URL (ADR-0024 #6 — a panel's open/closed is not a place).
  let narrativeOpen = $state(false);
  // For the two overview controls that ask for the narrative by name. Opening a media item leaves the row
  // folded. A hidden sidebar comes back until the next reload; the stored preference does not change.
  function showNarrative() {
    narrativeOpen = true;
    asideCollapsed = false;
  }

  // Resizable / collapsible sidebar (Phase-2 expandability). `asideWidth` is a px OVERRIDE
  // of the responsive clamp() default (null ⇒ default); persisted per the archie.*.v1 metadata idiom
  // (same as IDENTITY_KEY). The drag math is headless-tested in @render/core; ResizeDivider is the handle.
  const ASIDE_W_KEY = "archie.notesAsideWidth.v1";
  const ASIDE_COLLAPSED_KEY = "archie.notesAsideCollapsed.v1";
  const asideCollapsedFlag = persistedFlag(ASIDE_COLLAPSED_KEY);
  let asideWidth = $state<number | null>(Number(safeGet(ASIDE_W_KEY)) || null);
  let asideCollapsed = $state<boolean>(asideCollapsedFlag.get());
  function persistAside(s: { width: number | null; collapsed: boolean }) {
    if (s.width == null) safeRemove(ASIDE_W_KEY); else safeSet(ASIDE_W_KEY, String(Math.round(s.width)));
    asideCollapsedFlag.set(s.collapsed);
  }

  // "Done" on the note editor: deselect → the note's inspector card collapses back to its header. The cursor
  // takes the typed text as it leaves (view-state's onLeave).
  function closeNote() {
    vs.selected = null;
    vs.editing = null;
  }
  // Reorder the current exhibit's objects to a new id sequence (the overview's drag-reorder). Object array
  // ORDER is the canonical reading order (Grid display order / Narrative sequence; ADR model.ts) — the
  // published projection derives from it, so this is real structure, settable nowhere else in the app.
  function reorderObjects(orderedIds: string[]) {
    const ex = vs.currentExhibit;
    if (!ex) return;
    const byId = new Map(ex.objects.map((o) => [o.id, o]));
    const next: ObjectMeta[] = [];
    for (const id of orderedIds) { const o = byId.get(id); if (o) next.push(o); }
    for (const o of ex.objects) if (!orderedIds.includes(o.id)) next.push(o); // safety: keep any unlisted
    lib.patchExhibit(ex.slug, { objects: next });
  }

  // --- Overview multi-select (SCALE-GALLERY Phase 2). Selection lives HERE, not in ExhibitOverview: bulk
  // delete rides App's removal path, ⌘A/Delete/Esc dispatch from onGlobalKey, and a future bulk-move is
  // library-scope — all need selection reachable above the one component. The math is the pure
  // overview-selection reducer; ExhibitOverview emits intents (onselect/onmarquee/onclear) + the drag block.
  let selection = $state<Set<string>>(new Set());
  let selAnchor = $state<string | null>(null);
  let selectMode = $state(false); // App-owned so the Esc ladder can exit it (§5) — the toolbar toggles it
  let bulkConfirming = $state(false); // armed second-click guard for bulk delete (inline, on-brand — DetailsEditor idiom)
  // A takeover from the other tab can flip this tab read-only while a bulk delete sits armed — the
  // now-disabled tray button would keep its "Remove N anyway" label. Disarm on the flip; the
  // requestBulkDelete gate already blocks the commit path either way.
  $effect(() => { if (!canWriteNow) bulkConfirming = false; });
  // The VISIBLE object order (filtered/sorted) as ExhibitOverview renders it — reported up via onvisible.
  // Shift-range + ⌘A run over THIS, not the canonical array, so they never touch objects hidden by the
  // active filter (canonical ranging would silently select filtered-out items a bulk delete then removes
  // unseen). An empty list means that nothing is shown: the overview always reports when it opens.
  let visibleIds = $state<string[]>([]);
  function clearSel() { selection = new Set(); selAnchor = null; bulkConfirming = false; }
  function onOverviewSelect(id: string, mods: ClickMods) {
    bulkConfirming = false; // changing the selection disarms a pending bulk delete
    const r = applyClick({ selection, anchor: selAnchor }, id, mods, visibleIds);
    selection = r.selection; selAnchor = r.anchor;
  }
  function onOverviewMarquee(ids: string[]) {
    bulkConfirming = false;
    const r = selectAllIds(ids);
    selection = r.selection; selAnchor = r.anchor;
  }
  function selectAllObjects() {
    bulkConfirming = false;
    const r = selectAllIds(visibleIds);
    selection = r.selection; selAnchor = r.anchor;
  }
  async function bulkRemove(ids: ReadonlySet<string>) {
    // The whole selection, also what a live search hides. The author STAYS on the overview at any object count
    // (ADR-0024 #2): the empty overview is the only place to add again.
    if (!(await removeItems(ids, ids.size === 1 ? "That item" : "One of the selected items"))) return;
    clearSel(); selectMode = false;
  }
  // Undo makes a removal safe, so it asks first only when it takes the item out of a section. Keyboard Delete and
  // the button share this.
  // Read-only guard HERE (UX-CRITIQUE O1/B1), the one choke point both paths share: the tray button is
  // disabled in the overview, but keyboard ⌫ routes straight in (selection is reachable read-only via
  // ⌘A/ctrl-click) — without this, ⌫ really deleted.
  function requestBulkDelete() {
    if (!canWriteNow) return;
    if (selection.size === 0) return;
    if (!bulkConfirming && sectionsLosingItems(selection)) { bulkConfirming = true; return; }
    bulkConfirming = false;
    void bulkRemove(selection);
  }

  // "Keep a copy": fork the current EXAMPLE (playground) into a saved, user-owned
  // exhibit, carrying the current notes (retargeted to the copy's canvas IRIs) — so the work you did
  // while trying the template isn't lost. The copy is a project (persists; no banner). Single example
  // in hand ⇒ nothing else to lose (§146 trap avoided by construction).
  let keeping = $state(false);
  async function keepCopy() {
    const ex = lib.meta.exhibits.find((e) => e.slug === vs.currentSlug);
    if (!ex || !isTemplate(vs.currentSlug)) return;
    keeping = true;
    try {
      const copy = copyOfExample(ex, sess.session.notes(), (slug) => lib.meta.exhibits.some((e) => e.slug === slug));
      await lib.addExhibit(copy.exhibit);
      await openExhibit(copy.exhibit.slug); // not a template → persists; seeds empty
      undoWire.startWith(copy.notes);
      await save();
    } catch (e) {
      if (!(e instanceof NotStoredError)) throw e;
      window.alert(e.message);
    } finally {
      keeping = false;
    }
  }
  // Create an exhibit in the library and return its slug — WITHOUT navigating into it. The shared core of
  // newExhibit (which then opens it) and the collection-import batch (which must NOT open each of N exhibits:
  // opening 520 editors would thrash sess.open/thumb resolution AND unmount the create dialog that hosts the
  // import's progress/summary, since LibraryHome only renders at `view === "library"`). Archie-cbf6.
  async function createExhibitInLibrary(title: string): Promise<string> {
    const base = slugify(title, "exhibit");
    // "sample" is RESERVED (Issue 19e): openExhibitAnnotationsDir special-cases that slug to the LEGACY
    // top-level {project}/annotations/ dir (the pre-multi-exhibit SAMPLE_SLUG path), so a user exhibit
    // slugged "sample" would silently alias any legacy data there. Skip it like a taken slug → "sample-2".
    let slug = base, n = 2;
    while (slug === "sample" || lib.meta.exhibits.some((e) => e.slug === slug)) slug = `${base}-${n++}`;
    // No `layout` written (ADR-0016): the leading surface is DERIVED from content by resolveLayout
    // (sections → narrative, >1 object → grid, else single). The field is deprecated; Studio never writes it.
    await lib.addExhibit({ id: `ex-${slug}`, slug, title: title.trim() || "Untitled exhibit", objects: [] });
    return slug;
  }
  async function newExhibit(title: string) {
    goOn();
    try {
      await openExhibit(await createExhibitInLibrary(title));
    } catch (e) {
      if (!(e instanceof NotStoredError)) throw e;
      window.alert(e.message);
    }
  }
  // The ingest flows (file/URL/AV/map object-add, folder/manifest exhibit-create, CSV/WADM bulk-note
  // import, and the destructive open-zip/open-folder replace) live in ingest-flows.ts now (the DOMINO
  // cut). `flows` is constructed below — after the $state + the lifecycle callbacks it closes over.
  // `newExhibitFromFolder` lands at the LIBRARY scale (several new exhibits) — App finishes the nav.
  // `title` (Archie-46bf) is the create dialog's optional editable-title override, forwarded as-is.
  async function newExhibitFromFolder(files: File[], title?: string) {
    goOn();
    const r = await ingest(null, (flows) => flows.newExhibitFromFolder(files, title),
      "Couldn't finish adding that folder. What is already in your library stays there; try the rest again.");
    if (r && r.groups > 1) await backToLibrary(); // multi-folder import → where they're all visible
  }
  /** The open that waits for an answer: may that library take the place of this one? */
  let replacing = $state.raw<{ Dialog: typeof import("./ReplaceLibraryDialog.svelte").default; question: ReplaceQuestion; from: { name: string; key?: string }; sameFolder: string | undefined; answer: (replace: boolean) => void } | null>(null);
  async function confirmReplace(incoming: LoadedLibrary, from: { name: string; key?: string }): Promise<boolean> {
    if (!safetyHasRealWork) return true; // only the examples are here, and they come with Archie
    if (incoming.library.exhibits.length === 0) return true; // it is refused next, so there is nothing to ask
    // Only an open needs these. When they do not come, the open fails and says so.
    const [{ default: Dialog }, { replaceQuestion }] = await Promise.all([import("./ReplaceLibraryDialog.svelte"), import("./replace-question.js")]);
    const logs = await loadLogs();
    const exhibits = lib.meta.exhibits.filter((e) => !isTemplate(e.slug)).map((e) => ({ ...e, log: logs[e.id] ?? [] }));
    const question = replaceQuestion({ title: lib.meta.title, exhibits }, incoming, from.name, author);
    const here = bnd.binding.handleKey; // Save first can link another folder while the question is open
    const sameFolder = (await isSameFolder(here, from.key)) ? here : undefined;
    try {
      return await new Promise<boolean>((answer) => { replacing = { Dialog, question, from, sameFolder, answer }; });
    } finally {
      replacing = null;
    }
  }
  // Open a .archie.zip then bind to it (the zip is now this Library's canonical file) — App keeps the
  // binding-chip update on its side (the flow stays binding-agnostic).
  async function openZipFile(file: File) {
    const r = await libraryFlows.openZip(file).catch((e: unknown) => { bnd.replaceFailed(file.name, e); return null; });
    if (r) {
      if (r.missing.length > 0) bnd.openedWithGaps(file.name, r.missing.length);
      else bnd.bindToFile(file.name);
      // Lazy identity trigger (Archie-2bf1): a colleague's copy just landed — if it carries notes
      // stamped with a DIFFERENT editor and this browser has never chosen (or explicitly skipped) a
      // name, ask now (the moment collaboration first becomes real), not at boot.
      const others = Object.values(r.loaded.logs).some((log) => log.some((rec) => rec.lastEditor !== undefined && rec.lastEditor !== author));
      if (others) maybePromptIdentity(() => {});
    }
  }

  // --- add media to the current exhibit (Archie-56cf: one scoped chooser) ---
  // The overview's Add media button + the editor "+ Add media" button both open the SAME CreateExhibitDialog
  // in add-to-exhibit scope (folder / IIIF / Map paths). This flag backs that dialog's open chrome; the
  // ingest FLOWS it routes to (addFiles / addManifestToExhibit / addMapObject) live in ingest-flows.ts.
  let addMediaOpen = $state(false);
  // What Archie says about each exhibit, and the import that runs in it. A problem says so in `ok`: every
  // writer must declare it, because a flow that refuses (no OPFS, over quota) resolves in the normal way.
  const messages = createExhibitMessages(() => (vs.view === "library" ? null : vs.currentSlug));
  const ingestActivity = $derived(messages.of(vs.currentSlug));
  $effect(() => messages.dropSettled());
  const LIBRARY = ""; // the address of no exhibit: for a message about the library, said wherever the author is
  const refuse = (message: string, stands?: () => boolean) => messages.say(vs.currentSlug, { message, ok: false, ...(stands ? { stands } : {}) });
  const confirmDone = (message: string) => messages.say(vs.currentSlug, { message, ok: true });
  /** Run an import, and settle its exhibit's message on the outcome. The flows do not name the exhibit that they
   *  talk about, so each run has its own, tied to `slug`, or to each exhibit that the run makes.
   *
   *  `failMessage` is only for a throw that no flow could classify, so it does NOT name a cause it cannot know.
   *  It states the one thing that IS certain — whether anything landed and what to do next. Do not add a
   *  window.alert, which would report the same failure twice. */
  async function ingest<T>(slug: string | null, start: (flows: typeof libraryFlows) => Promise<T>, failMessage: string): Promise<T | undefined> {
    let run: ExhibitRun | null = slug === null ? null : messages.begin(slug);
    const { calls: flows } = ingestFlows({
      ...ingestContext,
      setImportStatus: (s) => { if (s) run?.tick(s); }, // its end is the end of the run, below
      setImportNote: (message, tone) => { if (message) run?.say({ message, ok: tone !== "problem" }); },
      newExhibit: async (title) => {
        const made = await createExhibitInLibrary(title);
        run?.end();
        run = messages.begin(made);
        await openExhibit(made);
      },
    });
    try {
      return await start(flows);
    } catch (e) {
      console.error("Import failed", e);
      const message = e instanceof NotStoredError ? e.message : failMessage;
      if (run) run.say({ message, ok: false }); else window.alert(message);
      return undefined;
    } finally {
      run?.end();
    }
  }
  /** Add media to the exhibit that is open. */
  function addMedia(start: (flows: typeof libraryFlows) => Promise<unknown>, failMessage: string): void {
    showAllMedia(); // once, at the start: a search typed while a long import runs is the author's own
    void ingest(vs.currentSlug, start, failMessage);
  }
  const addFiles = (files: FileList | File[] | null) => addMedia((flows) => flows.addFiles(files),
    "Couldn't finish adding those files — the import stopped part-way. Anything already added is in the grid; try the rest again.");
  /** The author goes on to another screen or item, so the success they could read here has done its work.
   *  Called from what the AUTHOR does (a click, a key, the browser's back), never from a move the app makes: a
   *  removed item or an ended import also moves the cursor, and nobody has read the message then. */
  const goOn = messages.goOn;
  // Drag-and-drop onto the canvas area → the ingest flows' addFiles.
  let dragOver = $state(false);
  function onDrop(e: DragEvent) {
    e.preventDefault();
    dragOver = false;
    addFiles([...(e.dataTransfer?.files ?? [])]);
  }

  // Signals adoption (Archie-acdd): every session mutation (create/edit/delete note, merge,
  // conflict resolve) moves AnnotationSession.revision — a signals-layer atom — and onEpochChange
  // is the ONE push edge. A single $state tick bridges that external signal into Svelte's graph;
  // the $deriveds that read session state still gate on `void epochTick` (Svelte cannot observe an
  // external signal without a $state bridge — the read gates stay, only the counter changed).
  // markDirty + scheduleSave ride the SAME edge, so a future session mutation can no longer
  // forget persistence the way a forgotten bump() call silently did.
  let epochTick = $state(0);
  $effect(() => onEpochChange(() => { epochTick += 1; sess.markDirty(); scheduleSave(); if (sess.openSlug && !isTemplate(sess.openSlug)) lib.notesChanged(sess.openSlug); }));
  // Force a re-read WITHOUT a log write — no atom moves, so the tick bridge alone won't fire.
  // Used by the refused-drag/delete gates below (the marker must snap back to the log's truth)
  // and by consumers whose onchange contract predates the epoch edge (MergeReview, ingest-flows).
  const resync = () => { epochTick += 1; };

  // ── The undo wire (Archie-9da0) — the ONE note-mutation seam. ──
  // Every sess.session create/edit/delete/resolve of NOTES routes through `undoWire` (the manager
  // records the projection diff; the append-only log is never rewritten), and the surface derives
  // from the wire's undo-aware projection. notify = resync: routed mutations already move
  // session.revision (the epoch edge above fires on its own), but undo/redo move ONLY the overlay,
  // so this explicit tick is what makes them visible. Session-scoped by decision (Archie-69a6) and
  // by construction: the wire mints a FRESH manager per session instance, so history never crosses
  // an exhibit switch (and never survives a reload — the log is the only durable thing).
  const undoWire = createUndoWire(() => sess.session, resync, () => currentReadings);
  const removalIsNewest = () => lastRemoval !== undefined && notesAtRemoval === epochTick;
  // ⌘Z / ⇧⌘Z (registry rows in shortcuts.ts). For notes in the editor view only — the library/overview screens
  // have no notes on screen, and inside a text field the browser's own text undo must win (the installer
  // skips typing targets). The effect returns the installer's detach as its cleanup.
  $effect(() => installUndoKeyboard({
    undo: () => { if (vs.view === "library") void undoDeletion(); else if (removalIsNewest()) undoRemoval(); else undoWire.undo(); },
    redo: () => undoWire.redo(),
    enabled: () => vs.view === "editor" || (vs.view === "overview" ? removalIsNewest() : lastDeletion !== undefined && !modality.hasScrim),
  }));
  // Reactive gates for the affordance: the epoch tick makes the manager's plain-array state visible
  // to the template; reading sess.session tracks the exhibit switch (fresh manager ⇒ both false).
  const notesUndoable = $derived.by(() => { void epochTick; return undoWire.canUndo; });
  const notesRedoable = $derived.by(() => { void epochTick; return undoWire.canRedo; });
  // `editing` drives the WADM form. It FOLLOWS `selected` on real selections but NOT on the null
  // deselect Annotorious fires when setAnnotations replaces the set (which happens on every edit) —
  // otherwise the form would close after every change (P2-5). Cleared explicitly on delete/switch.
  // Per-note edit gate (Archie-90f1, merge contract C4: appendEdit/appendDelete refuse a plural-head
  // note). Selecting a conflicted note still highlights it on the canvas (`selected`), but `editing`
  // stays null so the note's inspector card expands to the "needs review" gate (below) instead of a form
  // that would throw on its first write — resolve in MergeReview first, then it opens normally.
  $effect(() => { if (vs.selected !== null) vs.editing = model.conflictedNoteIds.has(vs.selected) ? null : vs.selected; });
  // ADR-0011: creation is gesture-initiated, not a sticky tool mode. Selection is ambient (the canvas
  // resting state). `creating` is the transient armed state for a NEW NOTE — null = not drawing; a chosen
  // shape = "draw the next region, then disarm". Narrative camera framing (framingSectionId) shares the
  // same draw path. The two are mutually exclusive. No persistent Select|Rect|Polygon palette anymore.
  // Scale cue (Archie-93fd): current zoom / home zoom, streamed live from the canvas (Canvas.svelte's
  // onzoom, itself MountSurface.getZoomRatio — the ratio zoomBand bands). Defaults to 1 (home/fit) so
  // the tool strip reads "1×" before the canvas has mounted, matching the eventual at-rest value.
  let zoomRatio = $state(1);
  // The note that the next draw changes. A note that is deleted or undone meanwhile is not here, and the draw makes a new one.
  const redrawn = $derived.by(() => { void epochTick; return vs.redrawing === null ? undefined : undoWire.notes().find((r) => r.logicalId === vs.redrawing); });
  const redrawnName = $derived.by(() => {
    const text = redrawn ? stripMarkdown(commentOf(redrawn)).trim() : "";
    return text.length > 48 ? `${text.slice(0, 47).trimEnd()}…` : text || "Untitled note";
  });
  // Coordinate-free CSV imports (Archie-79c0 sub-cycle B): notes whose TEXT arrived without a region,
  // staged exhibit-scoped (persisted via the pending-notes sidecar) until the author draws each box.
  // `placingPendingId` arms that draw — geometry comes from onCreate, exactly like narrative framing.
  let pendingNotes = $state<PendingNote[]>([]);
  let pendingNotesLoadGeneration = 0;
  let placingPendingId = $state<string | null>(null);
  const drawArmed = $derived(vs.creating !== null || framingSectionId !== null || placingPendingId !== null); // canvas in draw mode while any gesture is live
  const drawShape = $derived<DrawTool>(vs.creating ?? "rectangle"); // framing always frames a box
  // P-2 (archie-ux Q-2): reading DISPLAY state — visible SET + active pen, never conflated.
  // The Readings panel in the navigator's "This object" zone is the one home (Archie-b671 / Archie-d48e);
  // the floating canvas rail and the old dropdown are both retired.
  const rdg = createReadingState();
  $effect(() => { rdg.reconcile(currentReadings); });
  // The unified Readings modal: name+colour+description in ONE place, the concept explained in its
  // header. Replaces the ADR-0007 first-add gate (ReadingHelp + localStorage flag) — the teaching
  // copy lives permanently in the modal, so there's nothing to remember or re-nag about.
  let readingsOpen = $state(false);
  // The overview pencil's edit target (pencil-CRUD, Archie-79be) — a transient cursor independent of
  // currentObjectId, so editing a plate's details opens a drawer WITHOUT navigating into the object.
  let editingObjectId = $state<string | null>(null);
  const editingObject = $derived(vs.currentExhibit?.objects.find((o) => o.id === editingObjectId) ?? null);
  // AV objects (sound/video) get the temporal AvEditor instead of the OSD Canvas (draw tools too).
  const isAvCurrent = $derived(vs.current?.mediaType === "sound" || vs.current?.mediaType === "video");
  $effect(() => { if (vs.view === "editor" && isAvCurrent) AvEditorLazy.preload(); });
  // Map objects (geo-annotation): a tileSource descriptor mounts a slippy-map basemap on the same OSD
  // Canvas. The pin tool + lng/lat readout are gated on this.
  const currentTileSource = $derived(vs.current?.tileSource);
  const isMapCurrent = $derived(!!vs.current?.tileSource);
  const xyzSource = $derived(currentTileSource?.kind === "xyz" ? currentTileSource : undefined);
  const geoOf = (a: W3CAnnotation) => geoForTarget(oneTarget(a.target), xyzSource);
  // The image URL the Canvas mounts: imported (/assets) objects resolve to their on-demand master blob;
  // non-asset (IIIF/remote) objects use their source directly (the `assets` store owns the distinction).
  const currentSource = $derived(assets.canvasSource(vs.currentSlug, vs.current));
  // Mint the CURRENT object's master ON DEMAND (Phase 1.2). Thumbs are resolved eagerly for the whole
  // exhibit at open; the full-res master (canvas/OSD source) is read only for the object in view, and
  // re-read on object/exhibit switch. ensureMaster id-guards so a rapid switch commits only the last mint.
  // Only the editor shows it, so no other view reads it.
  $effect(() => { if (vs.view === "editor") void assets.ensureMaster(vs.currentSlug, vs.current); });
  // Resolved image URL for an object's rail thumbnail (asset → baked-thumb blob, or a master fallback for
  // a legacy no-thumb import; else a RENDERABLE derivative — a bare IIIF service base isn't an image, so
  // thumbnailUrl derives a sized JPEG; plain files pass through).
  const thumbSrc = (o: { id: string; source: string; tileSource?: TileSourceDescriptor }): string => (
    o.tileSource ? thumbnailUrl(o.tileSource, 240) // a Map → its z0 world tile (thumbnailUrl handles the descriptor)
    : isAsset(o.source) ? assets.thumbFor(o.id) : thumbnailUrl(o.source, 240)
  );
  // Keep the ACTIVE rail tile on screen at scale: narrative jumps, [ / ] stepping, and wall click-through
  // all move currentObjectId without a rail click, and at 100+ objects the tile is usually off-screen.
  // $effect runs post-DOM-update, so .obj.on is already the new tile.
  let railEl = $state<HTMLElement | null>(null);
  $effect(() => {
    void vs.currentObjectId;
    const tile = railEl?.querySelector(".obj.on")?.getBoundingClientRect();
    if (!railEl || !tile) return;
    // Not scrollIntoView: that scrolls the page too where the parts stack, away from the section at work.
    const rail = railEl.getBoundingClientRect();
    railEl.scrollBy({ left: tile.left + tile.width / 2 - rail.left - rail.width / 2, behavior: "smooth" });
  });

  // --- Filmstrip rail roving tabindex + aria-current (Archie-f260 §2, docs/research/a11y-interactions.md §2).
  // The rail is the one nav scheme ([ / ] is its keyboard face, Archie-5e96); this adds APG-grid roving so
  // exactly ONE tile is in the Tab sequence (the current object), and arrows move focus between tiles
  // (activation stays Enter/Space/click → switchObject). aria-current marks the open object. Works the same in
  // collapsed slim-tick mode (same buttons, narrower chrome). The tab stop snaps to the current object whenever
  // it changes (click / [ ] / narrative jump) so tabbing in lands on where you are; arrows then rove freely. ---
  let railFocusId = $state<string | null>(null);
  $effect(() => {
    railFocusId = vs.OBJECTS.some((o) => o.id === vs.currentObjectId) ? vs.currentObjectId : (vs.OBJECTS[0]?.id ?? null);
  });
  function onRailKeyDown(e: KeyboardEvent) {
    const ids = vs.OBJECTS.map((o) => o.id);
    const cur = railFocusId ? ids.indexOf(railFocusId) : ids.indexOf(vs.currentObjectId);
    const next = roveIndex(cur, ids.length, e.key);
    if (next === null) return; // Enter/Space activate the focused tile natively (onclick → switchObject)
    e.preventDefault();
    const id = ids[next]!;
    railFocusId = id;
    railEl?.querySelector<HTMLElement>(`[data-obj-id="${CSS.escape(id)}"]`)?.focus();
  }
  // --- pending notes (coordinate-free imports → "Set area" placement; Archie-79c0 sub-cycle B) ---
  // This item's own, then the rest as counts per item. A note whose item was removed waits everywhere, so
  // that its text is never out of reach.
  const notesToPlace = $derived(pendingNotes.filter((p) => (p.objectId === vs.currentObjectId || !vs.OBJECTS.some((o) => o.id === p.objectId))
    && (p.id === placingPendingId || filterFinds(p.comment, p.tags))));
  const toPlaceElsewhere = $derived(vs.OBJECTS.filter((o) => o.id !== vs.currentObjectId)
    .map((o) => ({ id: o.id, label: o.label, count: pendingNotes.filter((p) => p.objectId === o.id).length }))
    .filter((o) => o.count > 0));
  const newPendingId = () => `p-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`;
  // Persist the current exhibit's pending list into the slug-keyed sidecar (whole-map I/O; single writer).
  // Routed through the save queue (SILENCE row 1, tend Issue 4): a direct OPFS write here had no catch
  // anywhere in its call chain, so a quota/permission failure was an unhandled rejection — invisible.
  async function persistPending(slug: string, notes: PendingNote[]) {
    await persistPendingNotes({ load: loadPendingNotes, save: savePendingNotes, enqueue: enqueueSave }, slug, notes);
  }
  // IngestContext hook: stage coordinate-free CSV rows, deduped by (object, comment). Returns the NEW count.
  function addPendingNotes(incoming: CsvPendingNote[]): number {
    const key = (p: { objectId: string; comment: string }) => `${p.objectId}\0${p.comment}`;
    const seen = new Set(pendingNotes.map(key));
    let added = 0;
    for (const n of incoming) {
      if (seen.has(key(n))) continue;
      seen.add(key(n));
      pendingNotes.push({ id: newPendingId(), ...n });
      added++;
    }
    if (added > 0) void persistPending(vs.currentSlug, [...pendingNotes]);
    return added;
  }
  function removePending(id: string) {
    pendingNotes = pendingNotes.filter((p) => p.id !== id);
    // The "To place" group lives inside the always-visible Notes zone now; it simply disappears at 0.
    void persistPending(vs.currentSlug, [...pendingNotes]);
  }
  // "Place on image": arm the draw; onCreate consumes the next box.
  function startPlacing(id: string) {
    vs.creating = null; framingSectionId = null;
    placingPendingId = id;
  }
  function cancelPlacing() { placingPendingId = null; }
  // "Fill in the blank" on-ramp: download a starter CSV seeded with THIS exhibit's items (csv-import).
  async function downloadCsvTemplate() {
    const made = await import("./csv-import.js").catch(() => null);
    if (!made) { messages.say(LIBRARY, { message: "Couldn't make the starter CSV. Reload the page and try again.", ok: false }); return; }
    const csv = made.buildCsvTemplate(vs.OBJECTS.map((o) => ({ id: o.id, label: o.label, ...(o.mediaType ? { mediaType: o.mediaType } : {}) })));
    triggerBlobDownload(new Blob([csv], { type: "text/csv;charset=utf-8" }), `${vs.currentSlug || "exhibit"}-notes-template.csv`, 60_000);
  }
  // --- The annotation CSV door's opt-in mapping step (Archie-96e6). The ZERO-CONFIG invariant lives
  // here: a header that already speaks the dialect (csvHeaderConforms) imports directly, exactly as
  // before. A nonconforming one opens the shared ColumnMapper prefilled from whatever the header DOES
  // say, and Import runs the SAME flows.importNotesCsv with the role→column mapping — one planner,
  // one reporting path, no second import implementation.
  const addNotes = (start: (flows: typeof libraryFlows) => Promise<unknown>) => void ingest(vs.currentSlug, start, "Couldn't add those notes.");
  let csvMappingSheet = $state<{ file: File; header: string[]; sample: string[] } | null>(null);
  async function pickNotesCsv(f: File) {
    // Same cap as flows.importNotesCsv: this read is on the main thread too.
    const csv = f.size > LOCAL_TEXT_IMPORT_MAX_BYTES ? null : await import("./csv-import.js").catch(() => null);
    const rows = csv?.parseCsv(await f.text());
    const head = rows?.[0] ?? [];
    if (!csv || !rows || csv.csvHeaderConforms(head)) { // the flow says that a file is too large, or that this code did not load
      addNotes((flows) => flows.importNotesCsv(f));
      return;
    }
    csvMappingSheet = { file: f, header: head, sample: rows[1] ?? [] };
  }
  // --- Bulk metadata import (Archie-3754). The dialog owns the file, the mapping and the preview; it hands
  // back updates whose patches are already KEYED PARTIALS, so this handler forwards each verbatim and
  // reconstructs nothing (.claude/rules/metadata-rights-keyed-writebacks.md rule 2).
  let metadataImportOpen = $state(false);
  function applyMetadataImport(updates: import("./metadata-import.js").PlannedUpdate[]) {
    for (const u of updates) lib.patchObject(vs.currentSlug, u.objectId, u.patch);
    const n = updates.length;
    confirmDone(`Updated ${n} media item${n === 1 ? "" : "s"} from your spreadsheet.`);
  }
  function goToObject(objId: string) {
    if (objId !== vs.currentObjectId) goOn();
    vs.switchObject(objId);
  }
  // Step to the previous/next object on the rail ([ / ] shortcuts).
  function stepObject(dir: -1 | 1) {
    if (vs.OBJECTS.length < 2) return;
    const i = vs.OBJECTS.findIndex((o) => o.id === vs.currentObjectId);
    const j = Math.max(0, Math.min(vs.OBJECTS.length - 1, i + dir));
    if (vs.OBJECTS[j]) goToObject(vs.OBJECTS[j]!.id);
  }
  // Rename an object (its label is authored structure → persist to library.json). Empty = ignored.
  function renameObject(objId: string, label: string) {
    const l = label.trim();
    if (!l) return;
    lib.patchObject(vs.currentSlug, objId, { label: l });
  }

  // --- Reading mode (ADR-0016 "narrative as an emergent reading mode"): the leading surface is a PURE
  // FUNCTION OF CONTENT — no stored/picked layout. DELEGATES to render-core's single-source discriminant
  // (resolveLayoutType); drives only display (the overview intent line). The deprecated stored
  // `exhibit.layout` is NEVER read or written here. The LayoutPicker is retired.
  const currentLayout = $derived<LayoutType>(
    vs.currentExhibit ? resolveLayoutType(vs.currentExhibit.objects, vs.currentExhibit.sections) : "single",
  );
  const currentReadings = $derived<Reading[]>(vs.currentExhibit?.readings ?? []);
  // Reading identity is no longer colour-only (W25 / Archie-f260 §3, WCAG 1.4.1): a shared NUMBER — base is
  // ①, each reading follows in registry order — labels the reading in the readings panel, the notes-list
  // layer chip, the note editor's picker, the filing cue, AND the keyboard note-selection announcement, so a
  // reader who can't tell the hues apart still reads which reading a mark belongs to. reading-index.ts derives
  // it from THIS id order (the same order the panel/legend iterate) — no model/persist change.
  const readingIds = $derived(currentReadings.map((r) => r.id));
  // The current exhibit's notes, shaped for the NarrativeEditor's "add section from a Note" shortcut
  // (ADR-0005 mitigation): objectId from the target canvas, start = the selector fragment.
  // `lead` is the plain preview in the list. `prose` is the comment as written, because a section's prose is
  // markdown too; an empty note has none.
  const narrativeNotes = $derived.by(() => {
    void epochTick; // re-derive when the log changes (the epoch tick bridges the signals atom)
    return undoWire.notes().filter((r) => !r.deleted).map((r) => {
      const objectId = (srcOf(r.target) ?? "").split("/canvas/")[1] ?? "";
      const start = selectorValue(r);
      const prose = commentOf(r);
      return { id: r.logicalId, objectId, ...(start ? { start } : {}), ...(prose.trim() ? { prose } : {}), lead: stripMarkdown(prose) || "No text yet" };
    });
  });
  // --- Readings (ADR-0007): the exhibit's curated interpretive passes. Persisted on ExhibitMeta,
  // published as a registry + per-reading AnnotationPages. A note belongs to ONE reading or none (base). ---
  function setReadings(readings: Reading[]) {
    lib.patchExhibit(vs.currentSlug, { readings });
  }
  /** The last reading that was removed here, with the notes that moved to general notes: what Undo puts back. */
  let removedReading = $state.raw<{ slug: string; reading: Reading; at: number; noteIds: readonly LogicalId[]; chosen: boolean } | null>(null);
  function removeReading(reading: Reading) {
    const noteIds = undoWire.moveReading(reading.id, null);
    removedReading = { slug: vs.currentSlug, reading, at: currentReadings.findIndex((r) => r.id === reading.id), noteIds, chosen: rdg.active === reading.id };
    setReadings(currentReadings.filter((r) => r.id !== reading.id));
  }
  // A new reading of the same name takes the same id, and then there is no place to put the old one back.
  const removedHere = $derived(removedReading?.slug === vs.currentSlug && !currentReadings.some((r) => r.id === removedReading?.reading.id) ? removedReading : null);
  function undoRemoveReading() {
    if (!removedHere) return;
    const { reading, at, noteIds, chosen } = removedHere;
    setReadings([...currentReadings.slice(0, at), reading, ...currentReadings.slice(at)]);
    undoWire.moveReading(null, reading.id, noteIds);
    if (chosen) rdg.setActive(reading.id); // new notes went there
    removedReading = null;
  }
  function setNoteReading(reading: string | null) {
    if (!vs.editing) return;
    undoWire.editNote(vs.editing as LogicalId, { reading });
  }
  // Per-note emphasis (Archie-1489): EMPHASIS ONLY — opacity/weight, never hue (hue = the reading, ADR-0007).
  function setNoteEmphasis(emphasis: Emphasis) {
    if (!vs.editing) return;
    undoWire.editNote(vs.editing as LogicalId, { emphasis });
  }

  // --- Rights & credit (rights grill Phase 2): the shared RightsEditor sets these at all three levels.
  // Each replaces the level's rights fields with the editor's emitted next-state, then persists.
  // DELIBERATE EXCLUSION (Archie-5a9b metadata audit): these patches are KEYED to rights +
  // requiredStatement only — `metadata` (the Dublin Core entries) is NOT part of the RightsEditor
  // loop, and the keyed patch + spread-preserving reducers leave an object's/exhibit's/library's
  // entries intact. Do not widen these to a whole-RightsFields replace. ---
  function setObjectRights(next: RightsFields) {
    const objId = vs.currentObjectId;
    lib.patchObject(vs.currentSlug, objId, { rights: next.rights, requiredStatement: next.requiredStatement });
  }
  function setExhibitRights(next: RightsFields) {
    lib.patchExhibit(vs.currentSlug, { rights: next.rights, requiredStatement: next.requiredStatement });
  }
  function setLibraryRights(next: RightsFields) {
    lib.patchLibrary({ rights: next.rights, requiredStatement: next.requiredStatement });
  }

  // --- Title + description editing (Phase 4): library/exhibit/object identity, editable wherever the
  // level's details surface lives. Object TITLE is the inline rail label (renameObject); object DESCRIPTION
  // (summary) is set here. Empty string clears (stripped at publish). ---
  function setLibraryTitle(v: string) { lib.patchLibrary({ title: v }); }
  function setLibrarySummary(v: string) { lib.patchLibrary({ summary: v }); }
  function setExhibitTitle(v: string) {
    lib.patchExhibit(vs.currentSlug, { title: v });
  }
  function setExhibitSummary(v: string) {
    lib.patchExhibit(vs.currentSlug, { summary: v });
  }
  // Gallery-visibility lever (Archie-bdc0): the "Hide from the public gallery" toggle writes straight to the
  // working-store `unlisted` field, which buildFullLibrary → workingToLibrary projects onto the published
  // exhibits.json card. Storing `false` (not clearing) is fine — workingToLibrary drops any falsy value, so a
  // re-listed exhibit publishes with no card flag.
  function setExhibitUnlisted(v: boolean) {
    lib.patchExhibit(vs.currentSlug, { unlisted: v });
  }
  function setObjectSummary(v: string) {
    const objId = vs.currentObjectId;
    lib.patchObject(vs.currentSlug, objId, { summary: v });
  }

  // --- Per-item metadata edit (pencil CRUD, Archie-79be): id-parameterized siblings of the cursor wrappers
  // above. The library grid edits any EXHIBIT and the overview edits any OBJECT without opening it, so these
  // take an explicit id instead of reading currentSlug/currentObjectId. Object edits target the open exhibit. ---
  function patchExhibitMeta(slug: string, fields: Partial<ExhibitMeta>) { lib.patchExhibit(slug, fields); }
  function patchObjectMeta(objId: string, fields: Partial<ObjectMeta>) { lib.patchObject(vs.currentSlug, objId, fields); }

  let mergeReviewOpen = $state(false);
  // --- Notes-panel DISCLOSURE surface (Archie-f260 §4 obligation, re-derived for Archie-d48e).
  // The WebGL/PixiJS marks have no per-marker DOM node a screen reader can reach (confirmed: no marker-level
  // ARIA is possible), so the inspector's notes list IS the accessible parallel structure standing in for the
  // marks. Under Archie-d48e, selecting a note EXPANDS it into the edit form in place — so this is a DISCLOSURE
  // (accordion), not a listbox: each note is a native <button aria-expanded> (real focus + native Enter/Space
  // activation), and activating it drives `selected` — the SAME channel a canvas-marker click uses
  // (bind:selected on the Canvas). Selection is DELIBERATE (activation), never selection-follows-focus: because
  // selecting now opens a heavy edit form, arrowing must not silently open one. The old roving/listbox
  // machinery (roving tabindex, arrow-nav, spoken position) retired WITH the listbox role it served — a native
  // button needs none of it (it's a real tab stop, natively activatable, and carries its own expanded state). ---
  let notesListEl = $state<HTMLElement | null>(null);
  // Marker-follow (Archie-d48e): selecting a note on the CANVAS expands its card IN PLACE in the inspector
  // list — bring that card into view when it might be off-screen (the list can be taller than the panel).
  // Runs post-DOM on `editing` change so the expanded form is already laid out; a no-op when already visible.
  $effect(() => {
    const id = vs.editing;
    if (!id) return;
    notesListEl?.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(id)}"]`)?.parentElement?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  });
  // A note made with one press (whole item, or this moment) that nobody wrote in leaves with its form. A drawn
  // region stays: the outline is work too, and its text can come later.
  let onePressNote: { id: string; place: string } | null = null;
  function dropEmptyNote() {
    const made = onePressNote;
    if (!made || made.id !== vs.editing) return;
    onePressNote = null;
    const r = undoWire.notes().find((n) => n.logicalId === made.id);
    if (r && !commentOf(r).trim() && tagsOf(r).length === 0 && selectorValue(r) === made.place) undoWire.deleteNote(r.logicalId);
  }
  /** Open a new note to write in it. With a finger the focus would raise a keyboard over the image. */
  async function writeNote(id: string) {
    vs.selected = id;
    vs.creating = null; // the gesture produced its note; disarm back to ambient selection (ADR-0011)
    await tick();
    if (window.matchMedia("(pointer: fine)").matches) commentEl?.focus({ preventScroll: true }); // the card scrolls itself into view
  }
  // --- canvas lifecycle ---
  function onCreate(a: W3CAnnotation) {
    if (framingSectionId) {
      // Framing a narrative camera, not creating a note: the drawn box's xywh fragment becomes the camera.
      const frag = (a.target as { selector?: { value?: string } } | undefined)?.selector?.value;
      if (frag) setSectionStart(framingSectionId, frag);
      framingSectionId = null;
      return;
    }
    if (placingPendingId) {
      // Placing a coordinate-free import: the drawn box gives the staged note its geometry, then it's
      // consumed from the tray. Body mirrors importNotesCsv (comment + tags); reading + geo carried too.
      const p = pendingNotes.find((n) => n.id === placingPendingId);
      if (p) {
        const geo = geoOf(a);
        const id = undoWire.createNote({
          target: oneTarget(a.target),
          body: [
            { type: "TextualBody", value: p.comment, purpose: "commenting" },
            ...p.tags.map((t) => ({ type: "TextualBody" as const, value: t, purpose: "tagging" as const })),
          ],
          ...(geo ? { geo } : {}),
          ...(p.reading ? { reading: p.reading } : {}),
        });
        removePending(p.id); // drop from the worklist + persist (reveals Notes once the list empties)
        vs.selected = id;
      }
      placingPendingId = null;
      return;
    }
    // Re-target the OPEN note (ADR-0018): the Scope control's "Draw a region" (whole→region) and "Redraw
    // bounds" (replace a region's geometry) arm a draw that EDITS the open note's target instead of making a
    // new note. Only fires when explicitly armed (vs.redraw), so an ordinary draw still creates.
    if (redrawn) {
      const cgeo = isMapCurrent ? geoOf(a) ?? null : undefined;
      undoWire.editNote(redrawn.logicalId, { target: oneTarget(a.target), ...(cgeo !== undefined ? { geo: cgeo } : {}) });
      vs.creating = null;
      return;
    }
    // On a Map, capture the region's geo-truth (lng/lat) alongside the pixel selector (Q4/ADR-0015).
    const geo = geoOf(a);
    const id = undoWire.createNote({ target: oneTarget(a.target), ...(geo ? { geo } : {}), ...(rdg.newNoteReading() !== undefined ? { reading: rdg.newNoteReading()! } : {}) }); // the PEN, never visibility (Q1)
    void writeNote(id);
  }
  // Whole-object (Object-level) Note — a BARE canvas IRI target, no selector (ADR-0018). The toolbar toggle
  // CREATES one (there's no region to draw). CONVERTING an existing note is a separate, EXPLICIT affordance
  // in the note's own form (`setNoteScope`) — not an overload of this create button.
  function createWholeObjectNote() {
    closeNote();
    const id = undoWire.createNote({ target: vs.canvasId, ...(rdg.newNoteReading() !== undefined ? { reading: rdg.newNoteReading()! } : {}) });
    onePressNote = { id, place: "" };
    if (isAvCurrent) vs.selected = id; // no focus: the keys of the player stay in use
    else void writeNote(id);
  }
  // Change the OPEN note's scope (ADR-0018) — the explicit conversion affordance, surfaced in the note form
  // beside the note it acts on. "whole" drops the selector → bare IRI (clearing any geo); "region" arms a box
  // so the next draw gives the note geometry (onCreate's whole→region branch performs the edit). Both are
  // versioned `target` edits, reversible.
  function setNoteScope(scope: "whole" | "region") {
    if (!vs.editing) return;
    if (scope === "whole") {
      if (!selHasSelector(model.sel)) return; // already whole-object — no-op
      undoWire.editNote(vs.editing as LogicalId, { target: srcOf(model.sel!.target) ?? vs.canvasId, ...(isMapCurrent ? { geo: null } : {}) });
    } else if (isAvCurrent) {
      const start = avEditor?.playhead() ?? 0;
      applyTime({ start, end: start + MOMENT_SECONDS });
    } else {
      // "Draw a region" (whole→region) OR "Redraw bounds" (replace a region): arm a draw that re-targets
      // THIS note. Default to a box; the toolbar can switch to Outline before drawing (the redraw persists).
      vs.redraw(vs.editing);
    }
  }
  // Geometry edit on canvas → re-derive geo-truth on a Map (null clears it if the new shape is unparseable).
  // The canvas drag path used to bypass the note-level C4 edit gate entirely (Archie-7e5b S3a): the
  // sidebar refuses to open a conflicted note for editing, but a geometry drag called `editNote` by
  // id regardless — and `editNote` resolves the linear head, which THROWS on plural heads. Inside an
  // Annotorious callback that throw is uncaught, so the drag left the marker moved on screen and
  // nothing written. Refuse here too, with the same message the removal paths use, and re-render so
  // the marker snaps back to its stored geometry rather than lying about an edit that never landed.
  const onUpdate = (a: W3CAnnotation) => {
    if (model.conflictedNoteIds.has(a.id)) {
      refuse("Two people edited this note at the same time. Open Review to settle it before moving its marker — nothing has changed.", () => model.conflictedNoteIds.has(a.id));
      resync(); // no log write happened — force the re-read so the dragged marker snaps back to the log's truth
      return;
    }
    undoWire.editNote(a.id as LogicalId, { target: oneTarget(a.target), ...(isMapCurrent ? { geo: geoOf(a) ?? null } : {}) });
  };
  const ondelete = (id: string) => {
    // Same gate as onUpdate: deleteNote resolves the linear head and throws on plural heads.
    if (model.conflictedNoteIds.has(id)) {
      refuse("Two people edited this note at the same time. Open Review to settle it before deleting it — nothing has changed.", () => model.conflictedNoteIds.has(id));
      resync(); // no log write happened — force the re-read so the refused delete leaves the canvas as it is
      return;
    }
    undoWire.deleteNote(id as LogicalId); if (vs.selected === id) vs.selected = null; if (vs.editing === id) vs.editing = null;
  };
  const MOMENT_SECONDS = 5;
  const recordingTarget = (value: string) => ({ type: "SpecificResource" as const, source: vs.canvasId, selector: fragmentSelector(value) });
  let avEditor = $state<{ playhead: () => number } | null>(null);
  // Hand-annotate AV: AvEditor marked a [start,end] region → create a supplementing time note, then
  // select it so the WADM form opens to type the note (the temporal analogue of onCreate for OSD draws).
  // Without an `end` the author marked no range: the note is about this moment, and gets five seconds.
  function onCreateTime(start: number, end?: number, box?: { x: number; y: number; w: number; h: number }) {
    const until = end ?? start + MOMENT_SECONDS;
    // A video region note is SPATIOTEMPORAL — `t=…&xywh=percent:…` (ADR-0006); audio/whole-frame stay `t=`.
    const value = box ? mediaFragmentValue({ time: { start, end: until }, box, unit: "percent" }) : timeFragmentValue(start, until);
    if (framingSectionId) {
      // Framing an AV-bound narrative camera: the moment (± region) becomes the section's `start`, not a note.
      setSectionStart(framingSectionId, value);
      focusSectionId = framingSectionId; // so the timeline shows the moment just set
      framingSectionId = null;
      return;
    }
    closeNote();
    const reading = rdg.newNoteReading();
    const id = undoWire.createNote({ target: recordingTarget(value), body: [{ type: "TextualBody", value: "", purpose: "supplementing" }], motivation: "supplementing", ...(reading !== undefined ? { reading } : {}) });
    if (end === undefined && !box) onePressNote = { id, place: value };
    vs.selected = id;
  }
  // Import a WebVTT/SRT transcript for the current AV object → supplementing time notes. APPEND-ONLY
  // (archie-av Q-1, advisor): each cue becomes a new note even if it overlaps existing ones — no
  // destructive replace, no heuristic merge. Format-agnostic (importTranscript's parser handles both).
  function onImportTranscript(text: string) {
    const cued = importTranscript([], text, { source: vs.canvasId, lastEditor: author });
    const n = cued.length;
    const reading = rdg.newNoteReading();
    undoWire.batch(() => { for (const r of cued) { undoWire.createNote({ target: r.target, ...(r.body !== undefined ? { body: r.body } : {}), ...(r.motivation !== undefined ? { motivation: r.motivation } : {}), ...(reading !== undefined ? { reading } : {}) }); } });
    if (n > 0) {
      confirmDone(`Added ${n} note${n === 1 ? "" : "s"} from your captions${reading === undefined ? "" : ` to “${model.activeReadingLabel}”`}.`);
    } else {
      // parseCues found no `-->` cue lines — a malformed file or the wrong format entirely. Without
      // this, an unparseable .vtt/.srt gave zero feedback: no alert, no toast (tend Issue 7, NEGSPACE
      // row 1/2) — the user couldn't tell the import from a no-op success.
      refuse("That file didn't have any usable captions — check it's a valid .vtt or .srt file.");
    }
  }

  const canDownloadCaptions = $derived.by(() => { void epochTick; return isAvCurrent && hasCaptions(undoWire.notes(), vs.canvasId); });
  function downloadCaptions(format: CaptionFormat) {
    const slug = vs.currentSlug;
    saveCaptionFile(captionFile(undoWire.notes(), { source: vs.canvasId, title: vs.current?.label ?? "", format }))
      .catch((e) => {
        console.error("Caption download failed", e);
        messages.say(slug, { message: "Couldn't save the caption file. Try again, or choose a different folder.", ok: false });
      });
  }

  // --- WADM form helpers ---
  const commentOf = (r: AnnotationRecord) => commentTextOf(r) ?? "";
  // Constructed after commentOf, which the model takes as a dependency. UI-only state (notesListEl, mergeReviewOpen) stays in App.
  const model = createEditorModel({
    session: () => undoWire, // the undo-aware read surface (Archie-9da0): notes/workingAnnotations carry the overlay
    vs,
    rdg,
    structure,
    rev: () => epochTick,
    currentReadings: () => currentReadings,
    isAvCurrent: () => isAvCurrent,
    zoomRatio: () => zoomRatio,
    srcOf,
    commentOf,
  });

  // --- The note filter: narrows the LIST, and the notes to place, by text and tags, per item. The marks stay on the canvas. ---
  const FILTER_FROM = 8; // fewer notes than this fit on the screen
  let noteFilter = $state("");
  let toPlaceEl = $state<HTMLElement | null>(null);
  $effect.pre(() => { void vs.canvasId; noteFilter = ""; });
  const filterFinds = (comment: string, tags: string[]) => matchesTitle([comment, ...tags.map((t) => `#${t}`)].join(" "), noteFilter);
  // The open note stays, or it would close under the author's hands when its new text no longer matches.
  const listedNotes = $derived(model.notes.filter((r) => r.logicalId === vs.editing || r.logicalId === vs.selected
    || filterFinds(stripMarkdown(commentOf(r)), tagsOf(r))));
  // The pressed line leaves the list, so focus goes on to the first note to place there.
  async function goToNotesToPlace(objId: string) {
    goToObject(objId);
    await tick();
    toPlaceEl?.querySelector<HTMLElement>(".np-actions button")?.focus();
  }
  // Where a note sits on a recording or a map; null on an image, where its box says it.
  function placeLabelOf(r: AnnotationRecord): string | null {
    if (isMapCurrent) { const g = geoLabelOf(r, xyzSource); return g && `📍 ${g}`; }
    if (!isAvCurrent) return null;
    const t = mediaFragmentOfAnnotation(r).time;
    if (!t) return "Whole recording";
    return [...new Set([t.start, t.end ?? t.start].map(formatClock))].join("–");
  }

  function applyForm(comment: string, tagsCsv: string) {
    if (!vs.editing) return;
    const body: W3CBody[] = [{ type: "TextualBody", value: comment, purpose: "commenting" }];
    for (const t of tagsCsv.split(",").map((s) => s.trim()).filter(Boolean)) body.push({ type: "TextualBody", value: t, purpose: "tagging" });
    undoWire.editNote(vs.editing as LogicalId, { body }); // reading carries forward; change it via setNoteReading
  }
  // AV note time range (for the WADM form's conditional time fieldset). Null for image (xywh) notes.
  const timeOf = (r: AnnotationRecord) => mediaFragmentOfAnnotation(r).time ?? null;
  // A note on a video can also have a box, which stays.
  function applyTime(time: TimeRange) {
    if (!vs.editing || !model.sel) return;
    undoWire.editNote(vs.editing as LogicalId, { target: recordingTarget(mediaFragmentValue({ ...mediaFragmentOfAnnotation(model.sel), time })) });
  }

  // --- ⌘K intra-Library linking: cite another note/exhibit into the Comment ---
  let cmdkOpen = $state(false);
  let cmdkEntries = $state<CmdEntry[]>([]);
  let commentEl = $state<HTMLTextAreaElement | null>(null);

  // Everything citable, read from loadLogs so the current exhibit's live/unsaved notes are in it too.
  // An example is never published, so only another example may cite one.
  async function citeEntries(): Promise<CmdEntry[]> {
    const logsById = await loadLogs();
    // Thumbnails feed the picker's Browse (tile) view — the cite-by-image path (Archie-5968). thumbSrc
    // works against the live OBJECTS, so only the current exhibit has them; the others stay text-only.
    const thumbOf = (slug: string, objectId?: string): string => {
      if (slug !== vs.currentSlug) return "";
      const obj = objectId === undefined ? vs.OBJECTS[0] : vs.OBJECTS.find((o) => o.id === objectId);
      return obj ? thumbSrc(obj) : "";
    };
    return buildCmdEntries(buildFullLibrary({ includeTemplates: isTemplate(vs.currentSlug) }), (id) => logsById[id] ?? [], thumbOf);
  }
  // The cite palette (⌘K) is FIELD-AGNOSTIC: a requester supplies an `insert` closure that splices the
  // chosen `[label](ref)` into ITS OWN text field — a note's Comment, or a Section's prose (the spine→note
  // bridge, ADR-0005). One palette, many targets. (This abstraction survives Wave 2 — the note Comment moves
  // into the marker popover, but its insert closure comes with it.)
  let pendingCiteInsert: ((md: string) => void) | null = null;
  async function requestCite(insert: (md: string) => void) {
    pendingCiteInsert = insert;
    cmdkEntries = await citeEntries();
    cmdkOpen = true;
  }
  function insertCite(entry: CmdEntry) {
    pendingCiteInsert?.(`[${entry.label}](${entry.ref})`);
    pendingCiteInsert = null;
    cmdkOpen = false;
    // Confirm the outcome via the existing status idiom — the dogfood gap was "wasn't sure what the cite did".
    confirmDone(`Added a link to “${entry.label}”. Readers can click through to it in your published exhibit.`);
  }
  // The note-Comment cite target: splice at the cursor, persist via applyForm, restore focus past the link.
  async function citeIntoComment(md: string) {
    if (!model.sel) return;
    const full = commentEl?.value ?? commentOf(model.sel);
    const start = commentEl?.selectionStart ?? full.length;
    const end = commentEl?.selectionEnd ?? full.length;
    const next = full.slice(0, start) + md + full.slice(end);
    applyForm(next, tagsOf(model.sel).join(", "));
    await tick();
    const pos = start + md.length;
    commentEl?.focus();
    commentEl?.setSelectionRange(pos, pos);
  }
  let helpOpen = $state(false); // the `?` shortcuts cheat-sheet
  let tutorialOpen = $state(false); // the onboarding tutorial modal (embeds the learn decks)
  let aboutOpen = $state(false); // About this app (door: the HelpMenu)
  // Runtime facts About this app READS (diagnostics, never knobs). Passed as a thunk so the
  // panel reads them when it opens rather than this component re-deriving them on every tick;
  // bakeFallbackCount in particular is a plain module counter, not reactive state.
  function appDiagnostics() {
    return {
      bakeWorkers: bakePoolSize(),
      bakeFallbacks: bakeFallbackCount(),
      tilePoolAvailable: poolAvailable(),
      dziTileSize: DZI_TILE_SIZE,
    };
  }
  // Global + image-editor keyboard shortcuts (registry-driven; AV shortcuts live in AvEditor, palette in CmdK).
  function onGlobalKey(e: KeyboardEvent) {
    if (!started) return;
    // ? opens the shortcuts cheat-sheet when NOTHING is scrimmed (not while typing). When ShortcutsHelp IS
    // the open scrim, ? also closes it (the sheet's own toggle, handled in the gate); while any OTHER scrim
    // is open, ? is swallowed by the gate below like every shortcut — it never silently replaces that surface.
    if (matches(e, "?") && !typingInField(e) && !modality.hasScrim) { e.preventDefault(); helpOpen = true; return; }
    // A scrimmed surface owns the keyboard while open (single-scrim, focus-trapped, CONTEXT.md → Surfaces):
    // route Esc through the shared ladder and swallow every OTHER global shortcut so none leaks to the page
    // behind the scrim — but let ordinary typing reach the surface's own fields (no preventDefault there).
    // ⌘S is the ONE deliberate exception: SafetyState's own window listener still flushes while a scrim is
    // open (it preventDefaults the browser Save dialog; autosave makes the flush lossless — CONTEXT.md
    // Persistence). (Archie-5968; this one gate replaces the old scattered `if (cmdkOpen) return` cases.)
    if (modality.hasScrim) {
      if (matches(e, "Esc")) { e.preventDefault(); modality.handleEsc(); }
      else if (matches(e, "?") && helpOpen && !typingInField(e)) { e.preventDefault(); helpOpen = false; } // ? closes the shortcuts sheet
      return;
    }
    // No scrim, but a floater (e.g. the help menu) is open: Esc closes it first — the ladder's top rung.
    if (matches(e, "Esc") && modality.hasFloater) { e.preventDefault(); modality.handleEsc(); return; }
    // ADR-0024 #5: the Tauri webview has no browser chrome, so wire Alt+←/→ to its history (the web target
    // already has the browser's own back/forward + Alt+Arrow). NOT while a field is focused — Option+arrow
    // is word-navigation inside macOS text inputs, so stealing it there would break typing (N3).
    if (isTauri() && e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight") && !typingInField(e)) {
      e.preventDefault();
      if (e.key === "ArrowLeft") history.back(); else history.forward();
      return;
    }
    // ⌘K — cite into the note being edited (works inside the textarea too). With nothing selected, give a
    // hint instead of a silent no-op (shortcuts.ts advertises ⌘K; the dead-key was a dogfood gap).
    if (matches(e, "⌘K") && vs.view === "editor") {
      e.preventDefault();
      if (model.sel) void requestCite(citeIntoComment);
      else refuse("Open a note first — then ⌘K cites another note or exhibit into it.", () => !model.sel);
      return;
    }
    // Overview organizing (Phase 2): select-all + bulk delete, only at the overview scale and not while
    // typing in the toolbar search. ⌘A must preventDefault or the browser selects the whole page's text.
    if (matches(e, "⌘A") && vs.view === "overview" && !typingInField(e)) { e.preventDefault(); selectAllObjects(); return; }
    if (matches(e, "⌫") && vs.view === "overview" && !typingInField(e) && selection.size > 0) { e.preventDefault(); requestBulkDelete(); return; }
    // Esc page-level ladder (only reached with NO scrimmed surface open — the modality gate above returns
    // first): disarm a new-note gesture → camera framing → pending placement → SELECTION → select-mode →
    // overview → library.
    if (matches(e, "Esc")) {
      if (vs.creating) { e.preventDefault(); vs.creating = null; return; } // disarm a new-note gesture first
      if (framingSectionId) { e.preventDefault(); cancelFraming(); return; }
      if (placingPendingId) { e.preventDefault(); cancelPlacing(); return; } // disarm a pending-note placement
      if (model.sel) { e.preventDefault(); vs.selected = null; vs.editing = null; return; }
      // Phase 2 rungs — clear a selection first, then leave select-mode, BEFORE backing out of the overview.
      if (vs.view === "overview" && selection.size > 0) { e.preventDefault(); clearSel(); return; }
      if (vs.view === "overview" && selectMode) { e.preventDefault(); selectMode = false; return; }
      if (vs.view === "editor") { e.preventDefault(); goOn(); void backToOverview(); return; }
      if (vs.view === "overview") { e.preventDefault(); goOn(); void backToLibrary(); return; }
      return;
    }
    // Image-canvas shortcuts — bare letters, so skip while typing / on AV / while framing.
    if (typingInField(e) || vs.view !== "editor" || isAvCurrent || framingSectionId) return;
    if (matches(e, "⌫") && vs.editing) { e.preventDefault(); ondelete(vs.editing); }
    else if (matches(e, "[")) { e.preventDefault(); stepObject(-1); }
    else if (matches(e, "]")) { e.preventDefault(); stepObject(1); }
  }

  // Publish/Download project the WHOLE library — every exhibit (the published site IS the library:
  // collection.json + the Gallery list all exhibits). Each exhibit's notes live in its own log.
  function buildFullLibrary(opts: { includeTemplates?: boolean } = {}): Library {
    // Exclude bundled EXAMPLE exhibits by default (opt in via
    // `includeTemplates`) — a template is a Playground example, not the author's content. The mapping
    // itself is core's workingToLibrary (Q-3: one mapper with the Viewer's live source, no drift).
    return workingToLibrary(lib.meta, {
      fallbackTitle: PROJECT_TITLE,
      ...(opts.includeTemplates !== undefined ? { includeTemplates: opts.includeTemplates } : {}),
    });
  }
  // The damaged exhibits of the last load for an export, which publish-flows reads right after that load to
  // warn in its dialog (Archie-a690). Not $state: publish-flows has its own reactive copy.
  let publishAnnotationCorruption: CorruptLogFinding[] = [];
  async function loadLogs(forPublish = false): Promise<Record<string, AnnotationLog>> {
    const { byId, damaged } = await loadAllLogs({
      exhibits: lib.meta.exhibits, author, openDir: openExhibitAnnotationsDir, forPublish,
      // Not vs.currentSlug: that names the next exhibit while the session still holds the last one.
      openSession: (slug) => (slug === sess.openSlug ? sess.session : null),
    });
    if (forPublish) publishAnnotationCorruption = damaged;
    return byId;
  }

  // The ingest flows (DOMINO cut): object-add (file/URL/AV/map), folder/manifest exhibit-create,
  // CSV/WADM bulk-note import, and the destructive open-zip/open-folder replace. Every component-scope
  // dependency arrives through the explicit context — reactive reads are getters (live value at call
  // time), mutations are setters. Created BEFORE bnd (which consumes flows.replaceProjectFrom).
  const ingestContext: IngestContext = {
    baseUrl: BASE,
    lib,
    author: () => author,
    currentSlug: () => vs.currentSlug,
    storeReady: () => sess.storeReady,
    objects: () => vs.OBJECTS,
    currentObjectId: () => vs.currentObjectId,
    itemOpen: () => vs.view === "editor" && vs.currentObjectIndex >= 0,
    currentReadings: () => currentReadings,
    session: () => undoWire, // bulk note imports land in undo history like every routed mutation
    seedMaster: (slug, id, url) => assets.seedMaster(slug, id, url),
    setPlate: (id, url) => assets.setPlate(id, url),
    setCurrentObjectId: (id) => { vs.currentObjectId = id; },
    // Of a run that belongs to no single exhibit: its dialog tells the progress and the result.
    setImportStatus: () => {},
    setImportNote: () => {},
    addPendingNotes,
    setCollabNote: (s) => { collabNote = s; },
    canvasIdOf: vs.canvasIdOf,
    switchObject: vs.switchObject,
    toEditor: () => { vs.view = "editor"; },
    newExhibit,
    newExhibitInLibrary: createExhibitInLibrary, // Archie-cbf6: non-navigating create for the collection batch
    openExhibit,
    // ingest-flows' bulk imports already move the epoch (they go through the session) — resync keeps
    // its "refresh after a bulk note import" contract without a second invalidation idiom.
    bump: resync,
    finishReplace: () => {
      typed.forget(); // it was for the old library, and the new one can have an exhibit of the same address
      bnd.closeProject(); // the bound copy is of the old library; whoever opened the new one binds it
      sess.forgetCurrent();
      structure.reset();
      forgetFailedSaves();
      deletions = [];
      libraryPlace = undefined;
      vs.currentSlug = lib.meta.exhibits[0]!.slug;
      vs.view = "library";
      pendingNotes = [];
      messages.forget();
      void enqueueSave("pending-notes", "Pending notes", () => savePendingNotes({})); // a save of the old ones may have waited for the change-over
      signalLibraryChanged();
    },
    confirmReplace,
    alert: (msg) => window.alert(msg),
    // Desktop only (Archie-fada): the dimension probe pulls remote image bytes through Tauri's native http
    // so a CORS-restricted / redirecting host still yields width/height. Absent on web → the plain <img> probe.
    ...(nativeFetch ? { fetchRemoteAsBlobUrl: nativeFetch.toBlobUrl } : {}),
  };
  // They load at the first import, or when the browser is idle, so that opening Studio does not wait for them.
  const ingestFlows = (context: IngestContext) => onDemand(() => import("./ingest-flows.js").then((m) => m.createIngestFlows(context)));
  const { calls: libraryFlows, preload: preloadIngestFlows } = ingestFlows(ingestContext);
  onMount(() => { (window.requestIdleCallback ?? window.setTimeout)(preloadIngestFlows); });

  // The publish flows (worklist 0.3 cut 2): every Library→world path — the unified Publish menu's
  // two destinations (local folder / GitHub Pages), the zip download, the site projection + cache,
  // broken-links advisory, and the large-library size guards — lives in publish-flows.svelte.ts.
  // Deps are function declarations above (hoisted) or deferred reads of `bnd` (created below;
  // called only at action time, never during init).
  // Lazy publish flows (fflate + dompurify + GitHub publisher live behind this dynamic import). Created on
  // first publish / save-to-folder action, then cached — so none of that weight is in the startup bundle.
  let pub = $state<ReturnType<typeof import("./publish-flows.svelte.js").createPublishFlows> | null>(null);
  // Desktop "Publish to the web" seams (Task 13). `df` is the deploy-flows MODULE (sign-in / persist /
  // repo pre-flight / picker / Pages recheck — all token-in-only); `deploy` is the one-motion deploy over
  // the SAME site projection every sink uses (`pub.projectSiteFs`). Both load with the publish flows
  // (ensurePub) so their weight stays out of the startup bundle. `initialSession` is restored separately
  // at startup (onMount) — the publish machine reads it through a live getter once it lands, opening a
  // return visit straight on the one-click update.
  let df = $state<typeof import("./deploy/deploy-flows.svelte.js") | null>(null);
  let deploy = $state<ReturnType<typeof import("./deploy/deploy-flows.svelte.js").createDeployFlows> | null>(null);
  let initialSession = $state<import("./deploy/types.js").DeploySession | null>(null);
  // Read at each use, because opening another library changes both. Each library has a site of its own.
  const deployLibrary = {
    get id() { return openLibrarySiteId(); },
    get title() { return lib.meta.title || PROJECT_TITLE; },
  };
  // The machine's platform seams, packaged only once the deploy flows have loaded (null before then, so
  // the <Publish> mount stays gated).
  const deployProps = $derived(df && deploy ? {
    deviceFlowAvailable: df.deviceFlowAvailable,
    signIn: df.signInWithGitHub,
    persistSession: df.persistSession,
    signOut: df.signOut,
    deployToPages: deploy.deployToPages,
    checkRepoExists: df.checkRepoExists,
    listRepos: df.listRepos,
    recheckPages: df.recheckPages,
  } : null);
  // A removed item, a removed exhibit and another library all arrive here.
  $effect(() => { const { meta } = lib; if (pub) untrack(() => pub!.libraryChanged(meta)); });
  async function ensurePub() {
    if (pub) return pub;
    const { createPublishFlows } = await import("./publish-flows.svelte.js");
    const created = createPublishFlows({
      // NOT `BASE` (= WORKING_IRI_BASE). That is the working store's internal identifier namespace and
      // must never reach a published artifact — baking it made every deployed site carry manifest and
      // canvas ids on a domain nobody owns. Resolved per publish instead: the library's live URL if it
      // has deployed, else relative ids. See deploy/remembered.ts.
      publishBase: () => publishBaseFor(openLibrarySiteId()),
      flushExhibit: flushAuthoring,
      loadAllLogs: () => loadLogs(true),
      annotationCorruption: () => publishAnnotationCorruption, // findings from that same load → dialog advisory
      buildFullLibrary: () => buildFullLibrary(),
      canFolder: () => bnd.canFolder,
      currentZipName: () => suggestedZipName,
      tell: (message) => messages.say(LIBRARY, { message, ok: false }),
    });
    pub = created;
    // The desktop deploy seams: the module (sign-in / repo helpers) + the one-motion deploy bound to the
    // library's SAME site projection (no duplicated tiling). Awaited here so the machine has them the
    // moment the dialog opens.
    const deployMod = await import("./deploy/deploy-flows.svelte.js");
    df = deployMod;
    deploy = deployMod.createDeployFlows({ library: deployLibrary, projectSite: (baseUrl: string) => created.projectSiteFs(baseUrl) });
    // Load the Publish surface UI now too (it renders under {#if pub} once ready).
    PublishLazy.preload();
    return created;
  }
  // The binding store (worklist 0.3 cut 1): the three-configs state machine + its Save/Open/Close/
  // autosave flows live in binding-store.svelte.ts; its disk sinks lazy-load the publish flows on first use.
  const bnd = createBindingStore({
    flushExhibit: flushAuthoring,
    // The whole plan goes in and the whole result comes back. The plan never says which exhibits to write,
    // because some are stale for a reason the dirty-set never records (publish address, quality tier, a cite
    // into a deleted exhibit). It says only which images are unchanged, and the writer checks that claim.
    writeToFolder: async (fs, plan) => (await ensurePub()).writeToFolder(fs, plan),
    downloadProjectZip: async (opts) => (await ensurePub()).downloadProjectZip(opts),
    replaceProjectFrom: (loaded, srcFs) => libraryFlows.replaceProjectFrom(loaded, srcFs),
    confirmReplace,
    tell: (message) => messages.say(LIBRARY, { message, ok: false }),
    zipName: () => zipNameFor(lib.meta.title || PROJECT_TITLE),
  });
  function stopSavingThere() {
    const { name } = bnd.binding, behind = bnd.dirty;
    bnd.closeProject();
    messages.say(LIBRARY, { ok: true, message: `Your changes are now kept only in ${bindingLocationLabel(bnd.binding, isTauri())}. “${name}” ${behind ? "does not have your last changes" : "stays as it is"}.` });
  }
  /** The capability-routed Open (folder on Chromium, else the zip file picker). */
  function openProject() { messages.dismiss(LIBRARY); if (bnd.canFolder) unlessReadOnly(bnd.openProjectFolder()); else zipInputEl?.click(); }
  // The Save dialog (SaveZipDialog): shown only when this Save lands in a `.archie.zip` — a file
  // binding, or the first save on a browser with no folder picker. A folder-bound Save writes the
  // tree in place with no prompt (unchanged), and the automatic safety flushes below never route
  // here — they call saveProject() directly, whole library, no dialog.
  let saveZipOpen = $state(false);
  const savesAsZip = $derived(bnd.binding.kind === "file" || (bnd.binding.kind === "unbound" && !bnd.canFolder));
  /** The save act, and the retry of one that failed. True = it ran to its end; false = a dialog asks first. */
  async function requestSave(): Promise<boolean> {
    typed.commit(); // the shortcut leaves the focus in the field
    if (saveStatus.unstored) {
      if (!(await retryFailedSaves())) return true; // SaveProblem still says why
      await flushAuthoring().catch(() => {}); // what was written since then
      if (saveStatus.unstored || (bnd.binding.kind !== "folder" && bnd.error === null)) return true;
    }
    if (savesAsZip) { saveZipOpen = true; return false; }
    await bnd.saveProject();
    return true;
  }
  /** The way out when this device cannot store the library: the file is made from what is on the screen. It is
   *  not a save, because what the store lacks it still lacks. */
  async function downloadCopy() {
    typed.commit();
    try { await (await ensurePub()).downloadProjectZip(); }
    catch (e) {
      console.error("A copy could not be made", e);
      messages.say(LIBRARY, { message: "Couldn't make a copy of your library. Free some space on this device, then try again.", ok: false });
    }
  }
  const exportableExhibits = $derived(lib.meta.exhibits.filter((e) => !isTemplate(e.slug)).map((e) => ({ slug: e.slug, title: e.title })));
  const suggestedZipName = $derived(bnd.binding.kind === "file" && bnd.binding.name ? bnd.binding.name : zipNameFor(lib.meta.title || PROJECT_TITLE));
</script>

<svelte:window onkeydown={onGlobalKey} />
{#if !started}
  <!-- Same look as the static startup screen; its styles are in index.html. Not a <main>: the editor's
       styles for that tag would apply. -->
  <div class="archie-boot-shell" role="main">
    <div>
      <h1 class="archie-boot-wordmark">Archie</h1>
      {#if startupFailure}
        <div role="alert">
          <p class="archie-boot-failure">{startupFailure}</p>
          <button type="button" class="archie-boot-reload" onclick={() => location.reload()}>Reload</button>
        </div>
      {:else}
        <p class="archie-boot-status">Opening the library…</p>
      {/if}
    </div>
  </div>
{:else}
<input bind:this={zipInputEl} type="file" accept=".zip,application/zip" style="display:none"
  onchange={(e) => { const el = e.currentTarget as HTMLInputElement; const f = el.files?.[0]; if (f) unlessReadOnly(openZipFile(f)); el.value = ""; }} />

<div class="app">
{#if missingPart.missing}
  <div class="playground-banner missing-part" role="alert">
    <span class="pg-msg">{reloadProblem ?? "Part of Archie didn't load. Reload to continue."}</span>
    <button class="pg-keep" onclick={() => void reloadStudio()}>Reload</button>
  </div>
{/if}
{#if tabReadOnly}
  <!-- Issue 22 single-writer: this tab is read-only because another tab holds the writer lock. Editing
       here won't save (the save-queue gate refuses it) until the user takes over. Reuses the amber
       banner styling (attention, not error). Archie-198c: names the other tab when known (otherTabWho),
       falling back to the impersonal phrasing when that tab is anonymous. -->
  <div class="playground-banner" role="status">
    <span class="pg-tag">Read-only</span>
    {#if writerLock.promoted}
      <!-- The reload waits while the person types or has a dialog open (restartIfIdle). -->
      <span class="pg-msg">The other tab closed. This tab must reload before you can edit here. It keeps the notes you wrote.{reloadProblem ? ` ${reloadProblem}` : ""}</span>
      <button class="pg-keep" onclick={() => void takeOverEditing()}>Reload and edit</button>
    {:else}
      <span class="pg-msg">{otherTabWho} in another tab — changes here won't be kept, to protect that tab's work.{reloadProblem ? ` ${reloadProblem}` : ""}</span>
      <button class="pg-keep" onclick={() => void takeOverEditing()}>Take over editing</button>
    {/if}
  </div>
{/if}
{#if !tabReadOnly && (saveStatus.unstored ?? bnd.error ?? saveStatus.error)}
  <SaveProblem unstored={saveStatus.unstored} mirror={bnd.error ?? saveStatus.error ?? ""} stopped={bnd.stopped} bound={bnd.binding.kind !== "unbound"}
    busy={bnd.busy} onretry={requestSave} ondownload={() => void downloadCopy()}
    onrecover={() => { bnd.closeProject(); void bnd.saveProject(); }}
    ondismiss={saveStatus.error ? undefined : () => bnd.dismissError()} />
{/if}
{#each messages.elsewhere as said (said.slug)}
  {@const exhibit = lib.meta.exhibits.find((e) => e.slug === said.slug)}
  <div class="status-strip elsewhere" class:problem={!said.ok} role="status">
    <ImportNote message={said.message} ok={said.ok} opens={exhibit?.title ?? ""} ondismiss={() => messages.dismiss(said.slug)}
      onopen={exhibit ? () => { goOn(); void openExhibit(said.slug); } : undefined} />
  </div>
{/each}
{#if fallbackNotice}
  <!-- ADR-0024 #4: the place in the URL no longer resolved, so we degraded to its nearest surviving
       ancestor. Name what wasn't found so this isn't a silent redirect. Dismissible; reuses the
       collab-note info strip. Modals/drawers never trigger this — only unresolvable PLACES do. -->
  <div class="collab-note" role="status">
    <span class="cn-msg">{fallbackNotice}</span>
    <button type="button" class="cn-x" onclick={() => (fallbackNotice = null)} aria-label="Dismiss">✕</button>
  </div>
{/if}
<!-- What was just removed, and its Undo: in the overview's band and in the editor's status strip. -->
{#snippet removedNote()}
  {#if lastRemoval}<RemovedNote message={lastRemoval.message} onundo={undoRemoval} ondismiss={() => (removals = [])} />{/if}
{/snippet}
{#snippet deletedNote()}
  {#if lastDeletion}
    <RemovedNote message={deletedExhibitsMessage(undoable(lastDeletion))} onundo={() => void undoDeletion()} ondismiss={() => (deletions = [])} />
  {/if}
{/snippet}
{#if deleting.length > 0 && DeleteExhibitsDialogLazy.current}
  <DeleteExhibitsDialogLazy.current
    exhibits={deleting}
    all={lib.meta.exhibits.every((e) => isTemplate(e.slug) || deleting.includes(e))}
    ondelete={() => { const slugs = deletingSlugs; deletingSlugs = []; unlessReadOnly(deleteExhibits(slugs)); }}
    onclose={() => (deletingSlugs = [])}
  />
{/if}
<!-- The one save status (Archie-0b7b / Archie-c76d), in the header of every place; owns ⌘S. sessDirty is passed explicitly
     (optional prop — silent under-report if omitted, save-reviewer contract). -->
{#snippet safetyState()}
  <SafetyState example={vs.view !== "library" && isTemplate(vs.currentSlug)} stores={storesHere} unstored={saveStatus.unstored !== null} destination={bindingLocationLabel(bnd.binding, isTauri())} readOnly={tabReadOnly} sessDirty={lib.unsaved || (vs.view !== "library" && sess.storeReady && sess.dirty)} saveHealth={saveStatus.health}
    bindingKind={bnd.binding.kind} bindingDirty={bnd.dirty} bindingBusy={bnd.busy} bindingError={bnd.error} bindingStopped={bnd.stopped}
    hasRealWork={safetyHasRealWork} onflush={() => void requestSave()} />
{/snippet}
{#snippet loading(part: { readonly failed: boolean })}
  <div class="no-canvas">{part.failed ? "This part of Archie didn't load. Reload to try again." : "Loading…"}</div>
{/snippet}
{#if vs.view === "library"}
  {#if collabNote}
    <!-- ⑧ collaboration summary (draft copy — human-gated): amber=transient, the playground
         banner's tone family at library scale. -->
    <div class="collab-note" role="status">
      <span class="cn-msg">{collabNote}</span>
      <button type="button" class="cn-x" onclick={() => (collabNote = null)} aria-label="Dismiss">✕</button>
    </div>
  {/if}
  <header>
    <span class="wordmark">Archie</span><span class="sub">Studio</span>
    <span class="opening" role="status">{#if opening}<span><Spinner size={12} /> Opening “{opening.title}”…</span>{/if}</span>
  </header>
  <LibraryHome
    exhibits={lib.meta.exhibits}
    freshness={exhibitFreshness}
    onopen={(slug) => { goOn(); void openExhibit(slug); }}
    onopenobject={(slug, objId) => { goOn(); void openObjectInExhibit(slug, objId); }}
    oncreate={newExhibit}
    oncreatefromfolder={(files, title) => void newExhibitFromFolder(files, title)}
    oncreatefrommanifest={(url, title, plan) => { goOn(); void ingest(null, (flows) => flows.newExhibitFromManifest(url, title, plan), "Couldn't load that IIIF link."); }}
    previewcollection={libraryFlows.fetchCollectionPreview}
    hydratemanifest={libraryFlows.fetchManifestPlan}
    oncreatefromcollection={(selected, planCache, hooks) =>
      // The batch creates exhibits WITHOUT navigating (newExhibitInLibrary), so the view stays at the
      // Library — LibraryHome (and this dialog hosting the progress/summary) stays mounted, and the new
      // exhibits appear behind the scrim reactively (lib.addExhibit). No backToLibrary needed. Returns the
      // outcome to the dialog, which owns the progress/summary/undo UI (Archie-cbf6).
      libraryFlows.newExhibitsFromCollection(selected, { signal: hooks.signal, onProgress: hooks.onProgress, planCache })}
    onundoimport={(slugs) => unlessReadOnly(removeExhibitsById(slugs))}
    {isTemplate}
    readOnly={tabReadOnly}
    binding={bnd.binding}
    bindingBusy={bnd.busy}
    safety={safetyState}
    opening={opening !== null}
    recents={bnd.recents}
    onopenproject={openProject}
    onopenrecent={(r) => { messages.dismiss(LIBRARY); unlessReadOnly(bnd.openRecent(r, openProject)); }}
    onforgetrecent={(r) => bnd.forgetRecent(r)}
    onclose={stopSavingThere}
    rights={rightsOf(lib.meta)}
    onrights={setLibraryRights}
    onmetadata={(metadata) => lib.patchLibrary({ metadata })}
    libTitle={lib.meta.title}
    librarySummary={lib.meta.summary}
    ontitle={setLibraryTitle}
    onsummary={setLibrarySummary}
    onpatchexhibit={patchExhibitMeta}
    onbulkrights={(slugs, patch) => void lib.patchExhibits(slugs, patch)}
    ondelete={(slugs) => (deletingSlugs = slugs)}
    deleted={lastDeletion ? deletedNote : undefined}
    ontutorial={() => (tutorialOpen = true)}
    onshortcuts={() => (helpOpen = true)}
    onabout={() => (aboutOpen = true)}
    identity={identity ?? ""}
    onidentity={setIdentity}
    bind:gallerySearch
    cameFrom={libraryPlace}
  />
{:else if vs.view === "overview" && vs.currentExhibit}
  <div class="overview-stage">
    {#if ExhibitOverviewLazy.current}
    <ExhibitOverviewLazy.current
      safety={safetyState}
      title={vs.currentExhibit.title}
      layout={currentLayout}
      objects={vs.OBJECTS}
      noteCountOf={model.noteCountOf}
      thumbFor={(o) => (o.mediaType && o.mediaType !== "image") ? "" : thumbSrc(o)}
      sections={vs.currentExhibit.sections ?? []}
      onopenobject={(objId) => { goOn(); openObject(objId); }}
      onopenbeat={openBeat}
      oneditobject={(objId) => (editingObjectId = objId)}
      onaddobject={() => (addMediaOpen = true)}
      onimportmetadata={canWriteNow ? () => (metadataImportOpen = true) : undefined}
      onback={() => { goOn(); void backToLibrary(); }}
      onreorder={reorderObjects}
      lastAnnotatedOf={model.lastAnnotatedOf}
      {selection}
      {selectMode}
      onselectmode={() => { selectMode = !selectMode; if (!selectMode) clearSel(); }}
      onselect={onOverviewSelect}
      onmarquee={onOverviewMarquee}
      onclear={clearSel}
      onbulkdelete={requestBulkDelete}
      bulkWarning={bulkConfirming ? sectionsLosingItems(selection) : null}
      removed={lastRemoval ? removedNote : undefined}
      onvisible={(ids) => (visibleIds = ids)}
      bind:search={overviewSearch}
      bind:sortMode={overviewSort}
      scrollTop={ovScrollInitial}
      onscrolled={rememberOverviewScroll}
      onscrollflush={flushOverviewScroll}
      canWrite={canWriteNow}
      ingest={ingestActivity}
      onimportdismiss={() => messages.dismiss(vs.currentSlug)}
      onstartnarrative={() => { goOn(); openObject(vs.OBJECTS[0]?.id ?? vs.currentObjectId); showNarrative(); }}
      rights={rightsOf(vs.currentExhibit)}
      onrights={setExhibitRights}
      onmetadata={(metadata) => lib.patchExhibit(vs.currentSlug, { metadata })}
      summary={vs.currentExhibit.summary}
      unlisted={vs.currentExhibit.unlisted ?? false}
      onunlisted={setExhibitUnlisted}
      ontitle={setExhibitTitle}
      onsummary={setExhibitSummary}
      onremove={() => (deletingSlugs = [vs.currentSlug])}
    />
    {:else}
      {@render loading(ExhibitOverviewLazy)}
    {/if}
    <!-- Object pencil-CRUD drawer (Archie-79be): edit ANY plate's details (title/description/rights) +
         remove, without descending into the object. App-owned because it holds the full ObjectMeta + the
         object mutation wrappers; the overview only signals which object via oneditobject. -->
    {#if editingObject && PropsDrawerLazy.current && DetailsEditorLazy.current}
    <PropsDrawerLazy.current open={true} title="Media details" onclose={() => (editingObjectId = null)}>
        <!-- Read-only (UX-CRITIQUE O1/B3), same treatment as the exhibit drawer: fields disabled with a
             reason line, remove withheld — viewing stays legitimate. -->
        <DetailsEditorLazy.current
          title={editingObject.label}
          summary={editingObject.summary ?? ""}
          rights={rightsOf(editingObject)}
          scope="object"
          ontitle={(v) => renameObject(editingObject!.id, v)}
          onsummary={(v) => patchObjectMeta(editingObject!.id, { summary: v })}
          onrights={(next) => patchObjectMeta(editingObject!.id, { rights: next.rights, requiredStatement: next.requiredStatement })}
          onmetadata={(metadata) => patchObjectMeta(editingObject!.id, { metadata })}
          removeWarning={sectionsLosingItems(new Set([editingObject.id]))}
          onremove={canWriteNow ? () => { const id = editingObject!.id; editingObjectId = null; void removeItems(new Set([id]), "That item"); } : undefined}
          readonly={!canWriteNow}
        />
    </PropsDrawerLazy.current>
    {/if}
    <!-- Bulk metadata import (Archie-3754) — the catalogue-spreadsheet door, at the EXHIBIT level because
         one sheet describes many media items. Its trigger is the overview toolbar's "Import metadata…"
         (onimportmetadata above); the notes CSV on-ramp stays in the inspector beside the notes it makes. -->
    {#if metadataImportOpen && MetadataImportLazy.current}
    <MetadataImportLazy.current
      open={metadataImportOpen}
      exhibitName={vs.currentExhibit.title}
      objects={vs.OBJECTS}
      onapply={applyMetadataImport}
      onclose={() => (metadataImportOpen = false)}
    />
    {/if}
  </div>
{:else}
  <header>
    <button class="exhibit-back" onclick={() => { goOn(); void backToOverview(); }}><span aria-hidden="true">←</span> Overview</button>
    <!-- Breadcrumb: Exhibit › Object — surfaces the two scales (the spine lives at the exhibit level, notes
         at the object level; the crumb names where you are). -->
    <div class="place"><h1 class="wordmark">{vs.currentExhibit?.title}</h1>{#if vs.current}<span class="crumb">› {vs.current.label}</span>{/if}</div>
    <!-- ADR-0011: no persistent tool palette. Selection is ambient; drawing arms only from a CREATE act
         ("New note" in the notes pane, or narrative camera framing). -->
    <div class="hdr-actions">
      {@render safetyState()}
      <!-- ONE entry point, two verbs (Q-15): the primary publishes the library to its home (or runs the
           first-run setup); the menu reaches the artifact exports. They were one dialog carrying both,
           which is what made that surface unreadable. -->
      <div class="publish-entry">
        <button class="publish-signal" onclick={() => maybePromptIdentityOnce(() => void ensurePub().then((p) => p.openMenu("publish")))}>Publish</button>
        <button class="publish-more" data-action="export-a-copy" aria-label="Export a copy"
          onclick={() => maybePromptIdentityOnce(() => void ensurePub().then((p) => p.openMenu("export")))}>Export a copy…</button>
      </div>
      <HelpMenu ontutorial={() => (tutorialOpen = true)} onshortcuts={() => (helpOpen = true)}
        onabout={() => (aboutOpen = true)} />
    </div>
  </header>

  {#if readingsOpen && ReadingsModalLazy.current}
    <ReadingsModalLazy.current readings={currentReadings} removed={removedHere} onchange={setReadings} onremove={removeReading} onundoremove={undoRemoveReading} onadd={(id) => rdg.setActive(id)} onclose={() => (readingsOpen = false)} />
  {/if}

  {#if isTemplate(vs.currentSlug)}
    <!-- Per-exhibit playground banner: an EXAMPLE is a template — exploring it is honest play,
         stated plainly, with the keep-path right here. Amber = transient/attention (not green=action,
         not vermillion=error). A user's own exhibit shows no banner (it's saved). -->
    <div class="playground-banner" role="status">
      <span class="pg-tag">Example</span>
      <span class="pg-msg">This is a template — your changes here aren't kept. Keep a copy to make it your own.</span>
      <button class="pg-keep" onclick={() => void keepCopy()} disabled={keeping}>{keeping ? "Keeping…" : "Keep a copy"}</button>
    </div>
  {/if}

  <!-- Filmstrip rail (Archie-5e96) — NAVIGATION ONLY now: pick which object to annotate. The +Media/+Map
       adders left for the EXHIBIT-zone header (adding media is an exhibit action); the mode/toast
       banners left for the status strip below. A collapse control shrinks the rail to a slim strip; its
       collapsed state is a persisted view preference (Archie-c7ef), default EXPANDED (Archie-b671).
       Horizontal overflow scrolls; a vertical wheel maps onto it. -->
  <div class="rail-region" class:collapsed={viewPrefs.railCollapsed}>
    <button type="button" class="rail-collapse" onclick={() => viewPrefs.setRailCollapsed(!viewPrefs.railCollapsed)}
      aria-label={viewPrefs.railCollapsed ? "Expand the object filmstrip" : "Collapse the object filmstrip"}
      title={viewPrefs.railCollapsed ? "Expand the filmstrip" : "Collapse the filmstrip"}>
      <span class="chev" aria-hidden="true">‹</span>
    </button>
    <nav class="objects" aria-label="Exhibit objects" bind:this={railEl}
      onwheel={(e) => { const el = e.currentTarget as HTMLElement; if (el.scrollWidth <= el.clientWidth || e.deltaY === 0) return; el.scrollLeft += e.deltaY; e.preventDefault(); }}>
      {#if vs.OBJECTS.length === 0}
        <span class="no-objects">No media yet — add one from the “Exhibit” panel.</span>
      {/if}
      {#if vs.OBJECTS.length > 1}
        <!-- Orientation at scale: sticky, so "where am I" survives scrolling a 100+ rail. -->
        <span class="rail-pos" aria-live="polite">{vs.currentObjectIndex + 1} / {vs.OBJECTS.length}</span>
      {/if}
      {#each vs.OBJECTS as o (o.id)}
        <button class="obj" class:on={o.id === vs.currentObjectId} data-obj-id={o.id}
          onclick={() => goToObject(o.id)}
          onkeydown={onRailKeyDown}
          onfocus={() => (railFocusId = o.id)}
          tabindex={o.id === railFocusId ? 0 : -1}
          aria-current={o.id === vs.currentObjectId ? "true" : undefined}
          title={o.label}>
          <span class="obj-thumb" style={`background-image:url(${thumbSrc(o)})`}></span>
          <span class="obj-meta">
            <span class="obj-label">{o.label}</span>
            <span class="obj-count">{model.noteCountOf(o.id)} notes</span>
          </span>
        </button>
      {/each}
    </nav>
  </div>

  <!-- Status strip (Archie-5e96 / Archie-b671) — ABSENT when idle. Between the rail and the canvas: the ONE
       slim bar the rail's non-nav cargo moved into — mode banners (framing / drawing) and import toasts,
       off the rail and off the canvas. role="status" so a screen reader announces the mode/toast. -->
  {#if framingSectionId || vs.creating || (ingestActivity && ingestActivity.kind !== "preparing") || lastRemoval || model.noteConflicts.length > 0}
    <div class="status-strip" class:problem={ingestActivity?.kind === "done" && !ingestActivity.ok} role="status">
      {#if framingSectionId}
        <span class="ss-tag">Setting the view</span>
        <span class="ss-msg">{isAvCurrent ? "Mark a moment on the recording to set where this section opens — the view, not a note." : "Draw a box to set what this section shows — the view, not a note."}</span>
        <button type="button" class="ss-cancel" onclick={cancelFraming}>Cancel <kbd>Esc</kbd></button>
      {:else if vs.creating}
        <span class="ss-tag">{redrawn ? "Changing a note" : "New note"}</span>
        <span class="ss-msg">Draw the {vs.creating === "rectangle" ? "box" : "outline"} on the {isMapCurrent ? "map" : "image"} — it becomes {redrawn ? `the new place of “${redrawnName}”` : "your new note’s place"}{isMapCurrent ? ", anchored to its longitude/latitude" : ""}. Drag pans again once you’ve drawn.</span>
        {#if !redrawn}<span class="ss-into" title="This note goes to the reading you chose in the Readings panel.">Filing into <span class="ss-rd" style={`border-color:${model.activeReadingColour}`}><span class="ss-rd-num" aria-hidden="true">{readingBadge(rdg.active, readingIds)}</span> {model.activeReadingLabel}</span></span>{/if}
        <button type="button" class="ss-cancel" onclick={() => (vs.creating = null)}>Cancel <kbd>Esc</kbd></button>
      {/if}
      {#if lastRemoval}{@render removedNote()}{/if}
      {#if ingestActivity?.kind === "running"}
        <span class="ss-import"><Spinner size={12} /> Adding “{ingestActivity.name}”…{#if ingestActivity.total > 1} ({ingestActivity.index} of {ingestActivity.total}){/if}</span>
      {:else if ingestActivity?.kind === "done"}
        <ImportNote message={ingestActivity.message} ok={ingestActivity.ok} ondismiss={() => messages.dismiss(vs.currentSlug)} />
      {/if}
      {#if model.noteConflicts.length > 0}
        <!-- Non-blocking merge summary (Archie-90f1, decision Archie-d71c): "am I done? what happened?"
             lives HERE now, not inside MergeReview — Review opens the scrimmed card-by-card surface. -->
        <span class="ss-merge">
          <span class="ss-msg">{model.noteConflicts.length} {model.noteConflicts.length === 1 ? "note needs" : "notes need"} a look.</span>
          <button type="button" class="ss-cancel" onclick={() => (mergeReviewOpen = true)}>Review</button>
        </span>
      {/if}
    </div>
  {/if}

  <!-- reading-flow: on a narrow screen the parts are stacked in another order; Tab follows it. Here, because the
       CSS check does not know the property yet. -->
  <div class="body" style:reading-flow="flex-visual">
    {#snippet filingInto()}
      <span class="ts-into" title="New notes go to the reading you chose in the Readings panel.">filing into <span class="ts-rd" style={`border-color:${model.activeReadingColour}`}><span class="ts-rd-num" aria-hidden="true">{readingBadge(rdg.active, readingIds)}</span> {model.activeReadingLabel}</span></span>
    {/snippet}
    <!-- ONE WADM form definition (ADR-0006) — never forked. The inspector's selected note card expands in
         place by {@render}-ing this snippet (Archie-d48e). Declared at .body scope so the inspector site can
         reach it; a single definition keeps the edit form identical wherever it hosts. -->
    {#snippet noteForm()}
      <NoteEditor sel={model.sel!} editing={vs.editing!} recording={isAvCurrent} {currentReadings} bind:commentEl
        {commentOf} {tagsOf} {timeOf}
        {applyForm} {applyTime} {setNoteReading} {setNoteEmphasis} {setNoteScope} {requestCite} {citeIntoComment} {closeNote} {ondelete} undo={() => undoWire.undo()}
        coLocatedIndex={model.coLocatedIndex} coLocatedCount={model.coLocated.length} cycleCoLocated={model.cycleCoLocated} />
    {/snippet}
    <!-- Two-zone sidebar (Archie-5e96): a labeled "Exhibit" scope zone (the narrative spine — ADR-0016
         always-present) over a "This object" scope zone (readings, notes, detail). Sticky zone headers hold
         the boundary while the object zone scrolls; the object zone re-labels with the active object.
         Resizable / collapsible via the left ResizeDivider (unchanged). -->
    <aside class="sidebar" class:collapsed={asideCollapsed} style:--studio-aside-w={asideWidth != null ? `${asideWidth}px` : null}>

      <!-- ── ZONE 1 · EXHIBIT — spans EVERY item; persists across rail switches. The narrative spine is
           ALWAYS mounted (ADR-0016): a narrative exists iff sections.length>0, and adding the first section
           IS the act that turns this exhibit narrative-led (the published reading mode emerges from content). -->
      <section class="zone zone-exhibit">
        <header class="zone-header">
          <span class="zone-kicker">Exhibit</span>
          <span class="zone-name">{vs.currentExhibit?.title}</span>
          <!-- ONE "bring something in" affordance (Archie-beb6 / Archie-56cf): the split +Media / +Map
               pair is retired for a single "+ Add media" that opens the scoped chooser (folder / IIIF /
               Map) in add-to-exhibit scope — the same dialog the overview plate opens. Adding media grows
               the EXHIBIT's collection, so it lives in the Exhibit zone, not the object nav. -->
          <div class="obj-add">
            <button type="button" class="add-obj-toggle" onclick={() => (addMediaOpen = true)}><span aria-hidden="true">+</span> Add media</button>
          </div>
        </header>
        <div class="zone-body">
      {#if firstAddCueSlug === vs.currentSlug}
        <!-- KEYSTONE matched-pair cue, FIRST-ADD (0→1): the one-time, non-blocking, dismissible note that
             adding beat #1 changed the exhibit's published front door. Sits directly above the spine card so
             it reads as "about this thing you just did", and is one line, because the author is about to write.
             Dismisses on "Got it" and never re-shows for this exhibit (the localStorage flag set at fire-time). -->
        <div class="narrative-cue" role="status">
          <p class="nc-msg">Visitors now see your sections first.</p>
          <div class="nc-actions">
            {#if !isTemplate(vs.currentSlug)}
              <!-- An example is left out of every publish, so there is no visitor's view of it to show. -->
              <button type="button" class="nc-preview" onclick={() => (previewSlug = vs.currentSlug)}>Preview how it opens</button>
            {/if}
            <button type="button" class="nc-dismiss" onclick={dismissFirstAddCue} aria-label="Dismiss">Got it</button>
          </div>
        </div>
      {/if}
          <!-- Narrative (exhibit-wide) — a COLLAPSED navigator row (Archie-d48e): the spine spans every item
               and persists across rail switches, but in the navigator ("where am I") it folds to a labelled
               count row that expands to the EXISTING create-row + display-only spine (no new authoring
               surface). Open/closed is component state only — never a place (ADR-0024 #6). -->
          <button type="button" class="nav-row" aria-expanded={narrativeOpen} onclick={() => (narrativeOpen = !narrativeOpen)}>
            <span class="nav-row-chev" aria-hidden="true">▸</span>
            <h3 class="panel-title">Narrative</h3>
            <span class="panel-note">{narrativeSectionCount > 0 ? `${narrativeSectionCount} ${narrativeSectionCount === 1 ? "section" : "sections"}` : "Not started"}</span>
          </button>
          {#if narrativeOpen}
            {#if NarrativeEditorLazy.current}
              <NarrativeEditorLazy.current
                slug={vs.currentSlug}
                sections={vs.currentExhibit?.sections ?? []}
                objects={vs.OBJECTS}
                currentObjectId={vs.currentObjectId}
                conflictedIds={model.conflictedSectionIds}
                activeSectionId={focusSectionId}
                activeIsNew={focusSectionIsNew}
                framingId={framingSectionId}
                onchange={setSections}
                onremove={removeSection}
                onframe={startFraming}
                oncancelframe={cancelFraming}
                onnavigate={navigateToSection}
                onshow={showSection}
                onrequestcite={requestCite}
              />
            {/if}
            <!-- Held at the foot of the view, so section 26 needs no scroll. -->
            <div class="panel-create">
              <button type="button" class="create-add" onclick={addSection} disabled={vs.OBJECTS.length === 0} title={addSectionLabel}><span aria-hidden="true">＋</span> {addSectionLabel}</button>
              {#if narrativeNotes.length > 0}
                <select class="from-note" aria-label="Add a section from an existing note" title="Turn an existing note into a new section"
                  onchange={(e) => { const el = e.currentTarget as HTMLSelectElement; const n = narrativeNotes.find((x) => x.id === el.value); if (n) addSectionFromNote(n); el.selectedIndex = 0; }}>
                  <option value="">＋ from a note…</option>
                  {#each narrativeNotes as n (n.id)}<option value={n.id}>{n.lead.slice(0, 40)}</option>{/each}
                </select>
              {/if}
            </div>
          {/if}
        </div>
      </section>

      <!-- ── ZONE 2 · THIS OBJECT — object-LOCAL "what is this object": readings (visibility) and detail
           belong to the one media item in view and SWAP as you switch objects on the rail (unlike the
           exhibit-wide spine above). The notes list + new-note tools left for the inspector / canvas strip
           (Archie-d48e); this zone is navigator-only now. -->
      <section class="zone zone-object">
        <header class="zone-header">
          <span class="zone-kicker">This object</span>
          {#if vs.current}
            <!-- THE object title — editable in place (Enter or blur commits via renameObject). Was doubled:
                 this header span + a big .object-title input above the note list; the input had no edit
                 affordance and clipped long labels with no ellipsis (usability pass 2026-07-18). The ✎ is
                 the affordance; title= carries the full label when it ellipsizes. -->
            <input class="zone-name-edit" value={vs.current.label} title={vs.current.label}
              onchange={(e) => renameObject(vs.currentObjectId, (e.currentTarget as HTMLInputElement).value)}
              onkeydown={(e) => { if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur(); }}
              aria-label="Object label" />
            <span class="zone-name-pen" aria-hidden="true">✎</span>
          {:else}
            <span class="zone-name">No media yet</span>
          {/if}
        </header>
        <div class="zone-body">
          <!-- Readings (Archie-d48e) — the navigator's "what's visible" control, PRIMARY in the object zone
               now that the notes list moved to the inspector: a visibility checkbox + colour swatch + name +
               this-object count + a radio for where new notes go. "Manage readings…" opens the existing
               ReadingsModal. (Amends Archie-b671, where Readings sat subordinate under a Notes header.) -->
          {#if vs.current}
            <div class="panel-title-row">
              <h3 class="panel-title">Readings</h3>
              {#if currentReadings.length > 0}<span class="panel-note">New notes go to</span>{/if}
            </div>
            <section class="readings-panel" aria-label="Readings">
              <div class="readings-rows">
                {#each [{ id: "base", name: "General notes", colour: BASE_MARKER }, ...currentReadings] as r (r.id)}
                  <div class="reading-row" class:active-reading={rdg.active === r.id}
                    onmouseenter={() => (model.soloReading = r.id)} onmouseleave={() => (model.soloReading = null)} role="group" aria-label={`${r.name} — reading ${readingNumber(r.id, readingIds)}`}>
                    <input type="checkbox" class="rd-vis" checked={rdg.isVisible(r.id)} onchange={() => rdg.toggle(r.id)} aria-label={`Show ${r.name} notes`} title={`Show “${r.name}” notes on the image`} />
                    <!-- Colour-independent identifier (Archie-f260 §3): a small circled number paired with the
                         swatch, so the reading is legible without perceiving the hue. aria-hidden — the reading
                         name + the group's "reading N" label already carry identity for AT. -->
                    <span class="reading-num" aria-hidden="true">{readingBadge(r.id, readingIds)}</span>
                    <span class="reading-dot" style={`background:${r.colour ?? BASE_MARKER}`}></span>
                    <label class="reading-name" for={`new-notes-${r.id}`}>{r.name}</label>
                    <span class="reading-count">{r.id === "base" ? model.objNotes.filter((n) => !n.reading).length : model.objNotes.filter((n) => n.reading === r.id).length}</span>
                    <!-- With no readings, every note is a general note: there is nothing to choose. -->
                    {#if currentReadings.length > 0}
                      <input type="radio" class="rd-into" id={`new-notes-${r.id}`} name="active-reading" value={r.id} checked={rdg.active === r.id} onchange={() => rdg.setActive(r.id)} aria-label={`New notes go to ${r.name}`} />
                    {/if}
                  </div>
                {/each}
              </div>
              {#if !rdg.isVisible(rdg.active)}<p class="hint">New notes go to {model.activeReadingLabel}, which is hidden.</p>{/if}
              <button type="button" class="readings-manage" onclick={() => (readingsOpen = true)}>{#if currentReadings.length === 0}<span aria-hidden="true">+</span> New reading{:else}Manage readings…{/if}</button>
            </section>
          {/if}
          {#if model.showAttribution}
            <!-- Filter-by-editor lens (Archie-90f1) — a visibility lens like the Readings toggles, so it
                 stays in the navigator; it composes with them to narrow the inspector's notes list on the
                 right (both are "which notes show"). Gated on ≥2 distinct editors so a solo exhibit never
                 shows this control. -->
            <label class="editor-filter">
              <span class="field-head">Editor</span>
              <select value={model.editorFilter} onchange={(e) => (model.editorFilter = (e.currentTarget as HTMLSelectElement).value)}>
                <option value="all">All editors</option>
                {#each model.editorOptions as e (e)}<option value={e}>{editorLabel(e, author)}</option>{/each}
              </select>
            </label>
          {/if}

          <!-- Details (this item) — the object's description + credit/licence (rights grill Q6). Always
               visible in the object zone now (was a separate accordion panel). Label unified to "Details"
               (decision Archie-3e0a, ticket Archie-ebf4) — same word the library/exhibit chips and the
               card/plate/row pencils use for this same surface. -->
          {#if vs.current && DetailsEditorLazy.current}
            <div class="panel-title-row">
              <h3 class="panel-title">Details</h3>
              {#if vs.current.summary || vs.current.rights || vs.current.requiredStatement || vs.current.metadata?.length}<span class="panel-note" title="Description, credit, or metadata set for this item">Set</span>{/if}
            </div>
            <DetailsEditorLazy.current
              showTitle={false}
              summary={vs.current.summary ?? ""}
              rights={rightsOf(vs.current)}
              scope="object"
              onsummary={setObjectSummary}
              onrights={setObjectRights}
              onmetadata={(metadata) => patchObjectMeta(vs.currentObjectId, { metadata })}
              removeWarning={sectionsLosingItems(new Set([vs.currentObjectId]))}
              onremove={canWriteNow ? removeCurrentObject : undefined}
              readonly={!canWriteNow}
            />
          {/if}
        </div>
      </section>
    </aside>
    <ResizeDivider side="left" label="sidebar" min={260} max={760} bind:width={asideWidth} bind:collapsed={asideCollapsed} oncommit={persistAside} />
    <main bind:this={mainEl}
      class:drawing={drawArmed}
      class:drag-over={dragOver}
      ondrop={onDrop}
      ondragover={(e) => { e.preventDefault(); dragOver = true; }}
      ondragleave={(e) => { if (e.target === e.currentTarget) dragOver = false; }}
    >
      <!-- New-note tool strip (Archie-d48e / Archie-a9fc) — chrome on the canvas's TOP EDGE, its own row,
           NEVER floating over the image (it sits above .canvas-plate, not on it). The Box/Outline/Whole-image
           create tools (ADR-0011: drawing arms only from a create act) + a read-only "filing into <reading>"
           indicator echoing the pen set in the Readings panel. Image/Map objects only — AV creation is the
           AvEditor's own transport. -->
      {#if vs.current && !isAvCurrent}
        <div class="tool-strip">
          <span class="ts-lead">New note</span>
          <!-- Box / Outline ARM a draw mode (aria-pressed reflects it; click again to disarm); the armed tool
               wears a filled amber state so "I'm drawing this shape" reads at a glance. Geo-annotations reuse
               Box/Outline on a Map (no pin tool — 2026-06-18 grilling Q4); geo-truth is captured on draw. -->
          <button type="button" class="ts-tool" class:armed={vs.creating === "rectangle"} aria-pressed={vs.creating === "rectangle"} onclick={() => (vs.creating = vs.creating === "rectangle" ? null : "rectangle")} title={isMapCurrent ? "Draw a rectangular region on the map" : "Draw a rectangular region"}><span aria-hidden="true">▭</span> Box</button>
          <button type="button" class="ts-tool" class:armed={vs.creating === "polygon"} aria-pressed={vs.creating === "polygon"} onclick={() => (vs.creating = vs.creating === "polygon" ? null : "polygon")} title={isMapCurrent ? "Trace an irregular region on the map" : "Trace an irregular outline"}><span aria-hidden="true">⬠</span> Outline</button>
          <!-- Whole-object Note (ADR-0018): no region — targets the bare canvas IRI, frames the whole object,
               fires immediately (no armed draw mode). (Converting an EXISTING note is the Scope control in the
               note form, not here.) -->
          <button type="button" class="ts-tool" onclick={() => createWholeObjectNote()} title={isMapCurrent ? "Note on the whole map (no region)" : "Note on the whole image (no region)"}><span aria-hidden="true">▣</span> Whole {isMapCurrent ? "map" : "image"}</button>
          <!-- Filing-into indicator: the destination reading (it is chosen in the navigator's Readings
               panel). Hidden WHILE drawing (creating) — the status strip shows its own "filing into" then,
               so keeping this would double it (review nit Archie-d48e). -->
          {#if !vs.creating}
            {@render filingInto()}
          {/if}
          <!-- Scale cue (Archie-93fd): HOW FAR IN, the locator's missing companion. Quiet chrome ON
               the tool strip's own row — never floating over the artefact (Archie-a9fc, same rule this
               strip itself follows). aria-live so a screen-reader user can hear the zoom level change
               without it stealing focus; formatZoomRatio (the SAME formatter the viewer reader uses)
               is the one place "3.2×" gets built, so the two surfaces read the number identically.
               Note undo/redo (Archie-9da0) shares the row's right edge — the strip is the notes-action
               surface — and the disclosure states the session-scope limit (the Archie-69a6 decision)
               in the surface itself. -->
          <UndoControls canUndo={notesUndoable} canRedo={notesRedoable} onundo={() => undoWire.undo()} onredo={() => undoWire.redo()} />
          <span class="ts-zoom" aria-live="polite"><span class="ts-zoom-label">Zoom</span> {formatZoomRatio(zoomRatio)}</span>
        </div>
      {/if}
      <div class="canvas-plate">
        <!-- {#key} forces a fresh mount when the object changes: Canvas reads `source` only in
             onMount (no source $effect), so switching objects must remount to load the new image.
             Gated on sourceReadyFor(current) so the object's on-demand master (Phase 1.2) is minted AND
             in the slot before mount — a non-asset (IIIF) source is ready at once. -->
        {#if vs.current && isAvCurrent && assets.sourceReadyFor(vs.currentSlug, vs.current)}
          <!-- AV object → temporal editor (remount on object switch so the media element reloads). -->
          {#key vs.canvasId}
            {#if AvEditorLazy.current}
              <AvEditorLazy.current bind:this={avEditor} source={currentSource} mediaType={vs.current.mediaType}
                slug={vs.currentSlug} objectId={vs.current.id} assetName={isAsset(vs.current.source) ? vs.current.source.slice(ASSET_PREFIX.length) : null}
                annotations={model.annotations} marks={model.dotItems} section={focusSection?.objectId === vs.currentObjectId ? focusSection : null} bind:selected={vs.selected} oncreate={onCreateTime} oncreatewhole={createWholeObjectNote} onimport={onImportTranscript}
                destination={currentReadings.length ? filingInto : undefined}
                onimporterror={(msg) => refuse(msg)}
                ondownloadcaptions={canDownloadCaptions ? downloadCaptions : undefined} />
            {:else}
              {@render loading(AvEditorLazy)}
            {/if}
          {/key}
        {:else if vs.current && assets.sourceReadyFor(vs.currentSlug, vs.current)}
          {#key vs.canvasId}
            {#if CanvasLazy.current}
              <!-- noteViewFraction 0.5: selecting a note frames it at HALF the view, not edge-to-edge —
                   an editing canvas needs the surrounding context and the shape's resize handles on
                   screen, and a full-bleed fit shoved the marker under the viewport edges. Section
                   camera targets (focus) still frame exactly as authored (fitRegion pins fraction=1). -->
              <CanvasLazy.current source={currentSource} tileSource={currentTileSource} canvasId={vs.canvasId} annotations={model.canvasAnnotations} frame={model.studioFrame} focus={canvasFocus} tool={drawShape} drawing={drawArmed} styleOf={model.styleOfLive} locator dots={model.dotItems} bind:selected={vs.selected} oncreate={onCreate} onupdate={onUpdate} ondelete={ondelete} onzoom={(r) => (zoomRatio = r)} rectIds={model.marginaliaRectIds} onmarkerrects={(r) => (model.markerRects = r)} nativeFetch={nativeFetch} />
            {:else}
              {@render loading(CanvasLazy)}
            {/if}
          {/key}
          {#if isMapCurrent && currentTileSource?.kind === "xyz" && currentTileSource.attribution}
            <!-- Basemap attribution (REQUIRED by the tile provider's terms — DESIGN.md D6). Narrowed to the
                 xyz (basemap) variant: only XyzTileSource carries attribution, DZI is an image pyramid (Issue 12). -->
            <div class="map-attribution">{currentTileSource.attribution}</div>
          {/if}
        {:else if vs.current}
          <div class="no-canvas">Loading…</div>
        {:else}
          <div class="no-canvas">Add media — drop an image here, or use “+ Add media” in the “Exhibit” panel.</div>
        {/if}
      </div>
      <!-- Nothing floats over the artefact (Archie-a9fc): the note editor is the INSPECTOR on the right, the
           new-note tools are the strip on this canvas's TOP EDGE (above), readings live in the navigator, and
           mode/toast messaging is the status strip. -->
    </main>
    <!-- Marginalia rail (Archie-dff3, direction C) — a near-invisible density index BETWEEN the canvas
         and the inspector (a layout column, never over the artefact — Archie-a9fc). Only for image/map
         objects with notes: AV notes are temporal (no screen rect), and a note-less object gets no rail
         at all. Sparse exhibits show only faint ticks (revealed on hover); crowded ones show counted
         cluster chips + a heat band. Chips DRIVE selection/hover, they don't edit — the inspector on the
         right is still where a note opens. -->
    {#if vs.current && !isAvCurrent && model.marginaliaItems.length > 0}
      <Marginalia
        items={model.marginaliaItems}
        rects={model.markerRects}
        selected={vs.selected}
        onselect={(id) => (vs.selected = vs.selected === id ? null : id)}
        onhover={(id) => (vs.hoverNote = id)}
      />
    {/if}
    <!-- Inspector panel (Archie-d48e) — "what is selected", a STABLE right-edge element (layout, not a
         floater): the object's notes list, where the selected card expands IN PLACE into the WADM form
         (no dock, no cross-canvas twin). Selecting a note here OR a marker on the canvas expands it; Esc
         deselects (the Esc ladder). Width is a persisted view preference, resizable via the ResizeDivider. -->
    <ResizeDivider side="right" label="inspector" min={280} max={560} collapsible={false} bind:width={inspectorWidth} oncommit={(s) => viewPrefs.setInspectorWidth(s.width)} />
    <aside class="inspector" style:--studio-inspector-w={inspectorWidth != null ? `${inspectorWidth}px` : null} aria-label="Notes inspector">
      <div class="inspector-head">
        <div class="panel-title-row">
          <h3 class="panel-title">Notes</h3>
          <span class="panel-note" role="status">{#if listedNotes.length < model.objNotes.length}{listedNotes.length} of {model.objNotes.length} shown{:else if listedNotes.length === 1}1 note{:else}{listedNotes.length} notes{#if listedNotes.length > 1}, {isAvCurrent ? "by time" : "oldest first"}{/if}{/if}</span>
        </div>
        {#if model.notes.length >= FILTER_FROM || noteFilter}
          <input type="search" class="note-filter" bind:value={noteFilter} placeholder="Filter notes" aria-label="Filter notes" autocomplete="off"
            onkeydown={(e) => { if (e.key === "Escape" && noteFilter) { e.preventDefault(); e.stopPropagation(); noteFilter = ""; } }} />
        {/if}
      </div>
      <!-- Bulk on-ramps (⑥ CSV, ⑦ WADM) folded into ONE quiet disclosure — the import affordance travels with
           the notes list to the inspector (Archie-d48e). Native <details>, the "To place" summary dress. -->
      <details class="import-notes">
        <summary>Import notes…</summary>
        {#if vs.current && !isAvCurrent}
          <!-- Bulk on-ramp for spreadsheet-first authors (⑥): regions are xywh, so image objects only. -->
          <button type="button" class="text-link csv-import" onclick={() => csvEl?.click()} title="Import notes from a CSV. Columns: object, comment — x, y, w, h, tags, reading all optional, header row first. Rows with no x,y,w,h wait under “To place” until you draw their box. Use a media item’s label in the object column, or leave it blank for the current one. If your sheet doesn’t use these columns, Archie asks you to point each column at what it holds.">From a CSV</button>
          <input bind:this={csvEl} type="file" accept=".csv,text/csv" style="display:none" aria-label="Add notes from a CSV file"
            onchange={(e) => { const el = e.currentTarget as HTMLInputElement; const f = el.files?.[0]; el.value = ""; if (f) void pickNotesCsv(f).catch((err) => { console.error("CSV read failed", err); refuse(`Couldn't read “${f.name}”.`); }); }} />
          <button type="button" class="text-link csv-import" onclick={downloadCsvTemplate} title="Download a starter CSV pre-filled with this exhibit's items. Fill in the blanks in Excel or Sheets, then add it back — rows without x,y,w,h wait under “To place”.">Download a starter CSV to fill in</button>
        {/if}
        <!-- WADM on-ramp (⑦): annotations exported by Archie, Recogito, or any W3C producer. -->
        <button type="button" class="text-link csv-import" onclick={() => wadmEl?.click()} title="Import notes from Archie or another annotation tool.">From an annotation file</button>
        <input bind:this={wadmEl} type="file" accept=".json,application/json,application/ld+json" style="display:none" aria-label="Add notes from a file"
          onchange={(e) => { const el = e.currentTarget as HTMLInputElement; const f = el.files?.[0]; if (f) addNotes((flows) => flows.importNotesWadm(f)); el.value = ""; }} />
      </details>

      <!-- Notes that wait for a place (Archie-b671): this item's on top, because they are work to do here. The
           rest is one line per item, which goes there. -->
      {#if notesToPlace.length > 0}
        <details class="to-place" open>
          <summary>To place<span class="count-badge">{notesToPlace.length}</span></summary>
          <ul bind:this={toPlaceEl} aria-label={`Notes to place on this ${isMapCurrent ? "map" : "image"}`}>
            {#each notesToPlace as p (p.id)}
              <li class="np-row" class:placing={p.id === placingPendingId}>
                <p class="np-cmt">{p.comment}</p>
                {#if p.tags.length}<div class="meta">{#each p.tags as t}<span class="tag">#{t}</span>{/each}</div>{/if}
                <div class="np-actions">
                  {#if p.id === placingPendingId}
                    <span class="np-drawing">Draw its box on the {isMapCurrent ? "map" : "image"}</span>
                    <button type="button" class="text-link np-del" onclick={cancelPlacing}>Cancel</button>
                  {:else}
                    {#if !isAvCurrent}<button type="button" class="np-set" onclick={() => startPlacing(p.id)}>Place on {isMapCurrent ? "map" : "image"}</button>{/if}
                    <button type="button" class="text-link np-del" onclick={() => removePending(p.id)} title="Remove this imported note">Remove</button>
                  {/if}
                </div>
              </li>
            {/each}
          </ul>
        </details>
      {/if}
      {#if toPlaceElsewhere.length > 0 && !noteFilter}
        <details class="to-place" open={toPlaceElsewhere.length <= 3}>
          <summary>To place on other items<span class="count-badge">{toPlaceElsewhere.reduce((n, o) => n + o.count, 0)}</span></summary>
          <ul>
            {#each toPlaceElsewhere as o (o.id)}<li><button type="button" class="text-link csv-import" onclick={() => void goToNotesToPlace(o.id)}>{o.count} on {o.label}</button></li>{/each}
          </ul>
        </details>
      {/if}

      <!-- What's on this item — the present-notes list (empty-state when none or all hidden). -->
      {#if model.notes.length === 0}
        <p class="empty">{isAvCurrent ? "No notes on this recording yet. Mark a moment, then add a note to pin it." : model.objNotes.length > 0 ? (model.editorFilter !== "all" ? "No notes here from that editor. Try “All editors”." : "This media item has notes, but they’re hidden. Turn on a reading to show them.") : "No notes on this media item yet. Pick Box or Outline on the canvas strip, then draw the region."}</p>
      {:else if listedNotes.length === 0 && notesToPlace.length === 0}
        <p class="empty">No notes match “{noteFilter.trim()}”.</p>
      {/if}
      <!-- Notes-panel DISCLOSURE (Archie-f260 §4 obligation, re-derived for Archie-d48e): the keyboard/AT
           surface standing in for the un-focusable WebGL marks. Each note is a native <button aria-expanded>
           (a real tab stop, natively activatable — no roving tabindex / arrow machinery to strand); activating
           it selects the note (drives the canvas via the existing `selected` wire) AND expands it in place into
           the edit form. Keyed by logicalId so a live edit (which appends a new rev) does NOT remount the row
           and drop focus mid-interaction. The conflicted-selected note expands to the review gate instead. -->
      <ul class="notes-list" aria-label="Notes on this object" bind:this={notesListEl}>
        {#each listedNotes as r (r.logicalId)}
          {@const showForm = vs.editing === r.logicalId && !drawArmed}
          {@const showGate = vs.selected === r.logicalId && model.conflictedNoteIds.has(r.logicalId)}
          {@const expanded = showForm || showGate}
          {@const place = placeLabelOf(r)}
          <li class="note-item">
            <!-- Hovering a note solos its MARK on the canvas (the rail's hover affordance, per-note). Clicking
                 selects+expands; clicking the already-open note collapses it (disclosure toggle). -->
            <button type="button" class="note-opt" class:sel={vs.editing === r.logicalId}
              data-note-id={r.logicalId}
              aria-expanded={expanded}
              aria-controls={expanded ? `note-editor-${r.logicalId}` : undefined}
              onmouseenter={() => (vs.hoverNote = r.logicalId)} onmouseleave={() => (vs.hoverNote = null)}
              onclick={() => (vs.selected = vs.selected === r.logicalId ? null : r.logicalId)}>
              <!-- An open note has its text, tags and reading in the form, so its header says only what the note is on. -->
              <span class="comment">{expanded ? `Note on ${selHasSelector(r) ? place ?? "a region" : `the whole ${isAvCurrent ? "recording" : isMapCurrent ? "map" : "image"}`}` : stripMarkdown(commentOf(r)) || "No text yet"}</span>
              {#if !expanded || model.showAttribution}
              <span class="meta">
                {#if !expanded}
                  {#if place}<span class="place" title={isMapCurrent ? "Longitude and latitude — the centre of this region on the map." : undefined}>{place}</span>{/if}
                  {#each tagsOf(r) as t}<span class="tag">#{t}</span>{/each}
                  <!-- border carries the reading colour; text stays ink so ANY user colour passes AA on paper (viewer Reader's border-only pattern).
                       The circled reading number (Archie-f260 §3) leads the chip so the note's reading is identified without relying on the border colour. -->
                  {#if r.reading}{@const rd = currentReadings.find((x) => x.id === r.reading)}<span class="layer" style={rd?.colour ? `border-color:${rd.colour}` : ""}><span class="layer-num" aria-hidden="true">{readingBadge(r.reading, readingIds)}</span> {rd?.name ?? r.reading}</span>{:else if currentReadings.length > 0}<span class="layer" style={`border-color:${BASE_MARKER}`}><span class="layer-num" aria-hidden="true">{readingBadge("base", readingIds)}</span> General notes</span>{/if}
                {/if}
                  <!-- Attribution chip (Archie-90f1) — "Meera · 2d ago", gated on ≥2 distinct editors. -->
                  {#if model.showAttribution}<span class="attribution">{attributionChip(r, author)}</span>{/if}
                  {#if model.conflictedNoteIds.has(r.logicalId)}<span class="conflict-badge" title="Two people edited this note — Review to resolve">Needs review</span>{/if}
              </span>
              {/if}
            </button>
            {#if showForm}
              <!-- Selected note EXPANDS in place into the edit form (never forked — the same {@render noteForm()}
                   the dock used to host). `!drawArmed` collapses it while a region is being (re)drawn. -->
              <div class="note-editor-region" id={`note-editor-${r.logicalId}`}>
                {@render noteForm()}
              </div>
            {:else if showGate}
              <!-- Per-note edit gate (Archie-90f1): plural heads (merge contract C4) — edit actions would throw,
                   so the expanded region points at Review instead of a form. -->
              <div class="note-editor-region conflict" id={`note-editor-${r.logicalId}`}>
                <p class="de-lead">Two people edited this note.</p>
                <p class="de-sub">Resolve it in Review before editing — the other version stays in history either way.</p>
                <button type="button" class="de-review" onclick={() => (mergeReviewOpen = true)}>Review</button>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    </aside>
  </div>

  {#if pub && PublishLazy.current}
    {@const p = pub}
    {@const dp = deployProps}
    <!-- ONE merged Publish & Share surface (Archie-1921): the old PublishDialog (destination chooser) +
         Publish (GitHub wizard) are now one component with one open flag. The GitHub-specific seams below
         degrade gracefully (optional props, `?.`) for the brief window before `deployProps` resolves —
         the destination chooser itself is available the moment `pub`/PublishLazy are ready, same as
         PublishDialog was before the merge. -->
    <PublishLazy.current
      open={p.open}
      onclose={() => p.close()}
      onfolder={p.localPublishFolder}
      ondownload={p.download}
      onenterweb={p.openPublish}
      previewtree={p.previewTree}
      onexportselfcontained={(name) => p.exportSelfContained({ name })}
      ondeposit={() => p.depositBag()}
      probe={p.probe}
      probing={p.probing}
      videoTell={p.videoTell}
      onprobe={(onProgress) => p.probeLibrary(onProgress)}
      tier={p.tier}
      ontier={(t) => p.setTier(t)}
      unscaledSelectors={p.unscaledSelectors}
      exhibits={exportableExhibits}
      suggestedZipName={suggestedZipName}
      library={deployLibrary}
      deviceFlowAvailable={dp?.deviceFlowAvailable ?? false}
      intent={p.intent}
      initialSession={initialSession}
      signIn={dp?.signIn}
      persistSession={dp?.persistSession}
      signOut={dp?.signOut}
      deploy={dp?.deployToPages}
      checkRepoExists={dp?.checkRepoExists}
      listRepos={dp?.listRepos}
      recheckPages={dp?.recheckPages}
      onpublish={p.publish}
      brokenLinks={p.brokenLinks}
      incompleteCanvases={p.incompleteCanvases}
      corruptLogs={p.corruptLogs}
      missingAssets={p.missingAssets}
      missingOriginals={p.missingOriginals}
      placeDoubts={p.placeDoubts}
      tierFallbackReasons={p.tierFallbackReasons}
      preflight={p.preflight}
    />
  {/if}
  {#if previewSlug && PreviewDialogLazy.current}
    <PreviewDialogLazy.current slug={previewSlug} previewtree={currentPreviewTree} onclose={() => (previewSlug = null)} />
  {/if}
  {#if cmdkOpen && CmdKLazy.current}<CmdKLazy.current entries={cmdkEntries} onpick={insertCite} onclose={() => (cmdkOpen = false)} />{/if}
{/if}
{#if replacing}
  {@const { Dialog, question, from, sameFolder, answer } = replacing}
  <Dialog {question} sameFolder={sameFolder !== undefined && sameFolder === bnd.binding.handleKey} binding={bnd.binding} onsave={() => bnd.saveBefore(from)} onanswer={answer} />
{/if}
<!-- The Save dialog for zip-sink saves (file binding / no folder picker): name the file, pick the
     exhibits. Folder-bound saves and the automatic safety flushes bypass it entirely. -->
{#if saveZipOpen && SaveZipDialogLazy.current}
  <SaveZipDialogLazy.current
    exhibits={exportableExhibits}
    suggestedName={suggestedZipName}
    busy={bnd.busy}
    onsave={(opts) => { saveZipOpen = false; void bnd.saveProject(opts); }}
    oncancel={() => (saveZipOpen = false)} />
{/if}
<!-- GLOBAL: the scoped add-media chooser (Archie-56cf). ONE instance, opened in add-to-exhibit scope by
     BOTH the overview's Add media button (onaddobject) and the editor "+ Add media" button. Its paths route
     to the into-exhibit ingest flows: folder → addFiles (straight into this exhibit), IIIF →
     addManifestToExhibit, Map → addMapObject (the flow the retired AddMapModal used), Link → addObject
     (Archie-32e8 — restores the pre-Archie-56cf URL-add UI onto the ingest flow, which survived that cut
     ready-made but UI-less). Start-empty/oncreate never fire in this scope. Mounted only with a current
     exhibit so the scope's slug/title are real. -->
{#if vs.currentExhibit && addMediaOpen && CreateExhibitDialogLazy.current}
  <CreateExhibitDialogLazy.current
    scope={{ kind: "add-to-exhibit", slug: vs.currentSlug, title: vs.currentExhibit.title }}
    oncreate={() => {}}
    oncreatefromfolder={addFiles}
    oncreatefrommanifest={(url, _title, plan) => addMedia((flows) => flows.addManifestToExhibit(url, plan), "Couldn't finish adding from that IIIF link — the import stopped part-way. Anything already added is in the grid; try again.")}
    onaddmap={(m) => addMedia((flows) => flows.addMapObject(m), "Couldn't add that map — nothing was added. Try again.")}
    onaddlink={(source, label) => addMedia((flows) => flows.addObject(source, label), "Couldn't add that link — nothing was added. Check the address, and try again.")}
    onaddlinks={(links) => addMedia((flows) => flows.addUrlObjects(links), "Couldn't finish adding those linked images — the import stopped part-way. Anything already added is in the grid; try the rest again.")}
    onclose={() => (addMediaOpen = false)}
  />
{/if}
<!-- GLOBAL: the annotation CSV door's mapping step (Archie-96e6). Its picker is in the editor. Opens ONLY for a header that failed
     csvHeaderConforms (see pickNotesCsv); a conforming sheet never sees it. -->
{#if csvMappingSheet && vs.view !== "library" && AnnotationCsvImportLazy.current}
  <AnnotationCsvImportLazy.current
    open={true}
    file={csvMappingSheet.file}
    header={csvMappingSheet.header}
    sample={csvMappingSheet.sample}
    onimport={(f, mapping) => addNotes((flows) => flows.importNotesCsv(f, mapping))}
    onclose={() => (csvMappingSheet = null)}
  />
{/if}
<!-- GLOBAL: the ? shortcuts cheat-sheet (generated from the registry) — reachable from any view. -->
{#if helpOpen && ShortcutsHelpLazy.current}
  <ShortcutsHelpLazy.current onclose={() => (helpOpen = false)} />
{/if}
<!-- GLOBAL: About this app — the storage in use, and what the app decided at runtime. -->
{#if aboutOpen && AboutAppLazy.current}
  <AboutAppLazy.current onclose={() => (aboutOpen = false)} diagnostics={appDiagnostics} />
{/if}
<!-- GLOBAL: the lazy identity prompt (Archie-2bf1) — opened by maybePromptIdentity, never at boot. -->
{#if identityPromptOpen && IdentityPromptLazy.current}
  <IdentityPromptLazy.current open={true} onsave={onIdentitySave} onskip={onIdentitySkip} />
{/if}
<!-- GLOBAL: MergeReview (Archie-90f1) — opened by the status strip's "Review", source-agnostic over
     however sess.session got its plural heads (a merged zip today; live sync later). -->
{#if mergeReviewOpen && MergeReviewLazy.current}
  <MergeReviewLazy.current open={true} onclose={() => (mergeReviewOpen = false)} session={undoWire} conflicts={model.noteConflicts} onchange={resync} />
{/if}
<!-- GLOBAL: the onboarding tutorial (embeds docs/learn decks from public/learn). -->
{#if tutorialOpen && TutorialModalLazy.current}
  <TutorialModalLazy.current onclose={() => (tutorialOpen = false)} />
{/if}
</div>
{/if}

<style>
  /* Soft Static: the header + canvas float on the warm gradient ground; the notes sidebar is a
     warm-paper notebook; signal-orange is rationed to the one publish action. */
  .app { display: flex; flex-direction: column; height: 100vh; background: var(--surface-canvas); }

  /* Header — a soft warm-paper band, separated by tone + a whisper-soft border (no hard frame) */
  header {
    display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2) var(--space-3);
    padding: var(--space-3) var(--space-5);
    background: var(--surface-canvas-raised);
    border-bottom: 1px solid var(--border-canvas);
  }
  /* Exhibit and object share the room that the controls leave. When that is less than the basis, the row wraps. */
  .place { flex: 1 1 14rem; min-width: 0; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
  .place h1 { display: inline; }
  .hdr-actions { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2) var(--space-3); }
  /* Wordmark / title → Fraunces, low weight, sentence case (no uppercase, no text-shadow) */
  .wordmark { font-family: var(--font-display); font-size: 1.5rem; font-weight: 400; color: var(--ink-canvas-primary); letter-spacing: 0; margin: 0; }
  /* Fixed: the author may have scrolled far down to the card that opens. */
  .opening { position: fixed; left: 50%; bottom: var(--space-4); translate: -50% 0; z-index: 5; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-primary); }
  .opening > span { display: inline-flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-4); background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-md); animation: opening-late 0.2s 0.3s both; } /* most exhibits open sooner, with no flash of this */
  @keyframes opening-late { from { opacity: 0; } }
  h1.wordmark { font-weight: 300; color: var(--ink-canvas-primary); text-shadow: var(--shadow-text-haze); }
  .sub { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 400; letter-spacing: 0.2em; text-transform: uppercase; color: var(--ink-canvas-muted); }
  .overview-stage { flex: none; min-height: 100vh; display: flex; background: var(--surface-canvas); }
  .exhibit-back { white-space: nowrap; background: none; border: none; cursor: pointer; padding: var(--space-2) var(--space-2) var(--space-2) 0; /* 24px+ hit box (Fitts) */ font-family: var(--font-ui); font-size: var(--text-ui-md); font-weight: 400; letter-spacing: 0.12em; text-transform: uppercase; color: var(--ink-canvas-secondary); align-self: center; transition: color 160ms ease; }
  .exhibit-back:hover { color: var(--accent-2); }
  .no-objects { font-family: var(--font-ui); font-size: 0.78rem; color: var(--ink-canvas-secondary); align-self: center; }
  .no-canvas { display: flex; align-items: center; justify-content: center; height: 100%; padding: var(--space-8); text-align: center; font-family: var(--font-body); font-size: 1.125rem; line-height: 1.6; color: var(--ink-canvas-secondary); }
  /* Header buttons → quiet .soft-btn idiom (warm paper, soft border, ink text). The ONE signal
     (publish) is promoted separately below — every other header action stays quiet. */
  header > button, .publish-entry > button {
    font-family: var(--font-ui); font-size: var(--text-ui-sm); letter-spacing: 0.06em;
    padding: var(--space-1) var(--space-3);
    background: var(--surface-canvas-raised); color: var(--ink-canvas-primary);
    border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); cursor: pointer;
    transition: color 160ms ease, background 160ms ease;
  }
  header > button:hover { color: var(--ink-canvas-primary); background: var(--surface-canvas-overlay); }
  /* The ONE rationed signal on the editor surface: Publish & Share. */
  .publish-entry { display: flex; align-items: stretch; gap: var(--space-2); }
  .publish-entry > button.publish-signal { background: var(--accent); color: var(--ink-on-accent); border: none; box-shadow: var(--shadow-signal-glow); }
  .publish-entry > button.publish-signal:hover { background: var(--accent-hover); color: var(--ink-on-accent); box-shadow: var(--shadow-signal-glow); }
  /* Secondary by design: exporting a file is the rarer verb, and it must not compete with publishing. */
  .publish-entry > button.publish-more { background: transparent; border: 1px solid currentColor; font-size: 0.85em; }

  /* Playground banner — honest ephemerality. Warm clay-tinted card; the keep action stays a
     quiet .soft-btn (signal-orange is rationed to Publish, not spent here). */
  .playground-banner { display: flex; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-5); margin: var(--space-3) var(--space-5) 0; background: var(--accent-3-muted); border: none; border-radius: var(--radius-md); }

  /* Both stay in view: the author can be far down a scrolled library. Below the modals (40). */
  .missing-part, .status-strip.elsewhere { position: sticky; top: 0; z-index: 30; }
  .missing-part { top: var(--space-3); background: linear-gradient(var(--accent-3-muted), var(--accent-3-muted)), var(--surface-canvas); }
  /* A long library runs past .app's 100vh, and sticky stops at the end of its parent. */
  .app:has(> .missing-part, > .elsewhere, > :global(.save-problem)):has(> :global(.library)) { height: auto; }

  /* ⑧ collaboration summary — warm transient card (the playground banner's tone, library scale). */
  .collab-note {
    display: flex; align-items: center; justify-content: space-between; gap: var(--space-4);
    margin: var(--space-4) var(--space-8) 0; padding: var(--space-3) var(--space-4);
    background: var(--accent-3-muted); border: none; border-radius: var(--radius-md);
  }
  .cn-msg { font-family: var(--font-body); font-size: var(--text-ui-sm); line-height: 1.6; color: var(--ink-canvas-primary); }
  .cn-x { background: none; border: none; cursor: pointer; padding: 6px var(--space-2); font-size: 1rem; color: var(--ink-canvas-secondary); }
  .cn-x:hover { color: var(--ink-canvas-primary); }
  .pg-tag { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 400; letter-spacing: 0.2em; text-transform: uppercase; color: var(--ink-canvas-muted); }
  .pg-msg { flex: 1; font-family: var(--font-body); font-size: 0.95rem; line-height: 1.6; color: var(--ink-canvas-secondary); }
  .pg-keep { cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 500; letter-spacing: 0.06em; padding: var(--space-2) var(--space-4); background: var(--surface-canvas-raised); color: var(--ink-canvas-primary); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); transition: background 160ms ease; }
  .pg-keep:hover { background: var(--surface-canvas-overlay); }
  .pg-keep:disabled { opacity: 0.6; cursor: default; box-shadow: none; }

  /* Breadcrumb crumb — the object level of "Exhibit › Object" (the spine is exhibit-level, notes object-level). */
  .crumb { font-family: var(--font-display); font-size: 1.2rem; font-weight: 300; color: var(--ink-canvas-secondary); margin-left: var(--space-1); }
  /* New-note tool strip (Archie-d48e / Archie-a9fc) — chrome on the canvas's TOP EDGE (its own row inside
     <main>, above .canvas-plate — never over the image). Canvas-toned so it belongs to the canvas region:
     the "New note" eyebrow, the Box/Outline/Whole tools, and a right-aligned "filing into <reading>" echo. */
  .tool-strip { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2) var(--space-3); padding: var(--space-2) var(--space-4); background: var(--surface-canvas-raised); border-bottom: 1px solid var(--border-canvas); }
  /* The group label carries a touch more weight — this strip's action group leads the eye (user note). Ink
     (not the 0.62 secondary) so a bold text-ui-sm eyebrow clears AA on the strip surface (≈10:1). */
  .tool-strip .ts-lead { font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; letter-spacing: 0.14em; text-transform: uppercase; color: var(--ink-canvas-primary); }
  /* New-note tools are the strip's PRIMARY action group — a stronger amber resting affordance (fill tint +
     amber border + weight, a comfortable hit area) than a plain ghost button, so they read as the thing to do
     here. Amber (secondary accent), NOT emerald: the emerald signal stays rationed to Publish. TEXT is ink,
     not amber (the amber lives in the border + tint fill) — the same ink-text-on-amber idiom the .layer chip
     uses to pass AA: ink-on-tint ≈10:1, vs amber-on-tint's 3.3:1 which fails at this size. */
  .tool-strip .ts-tool { display: inline-flex; align-items: center; gap: var(--space-1); font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; letter-spacing: 0.04em; padding: var(--space-2) var(--space-3); background: var(--accent-2-muted); color: var(--ink-canvas-primary); border: 1px solid var(--accent-2); border-radius: var(--radius-sm); cursor: pointer; transition: background 160ms ease, border-color 160ms ease; }
  .tool-strip .ts-tool:hover { border-color: var(--accent-2-hover); }
  .tool-strip .ts-tool:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; }
  /* Armed (Box/Outline mid-draw) — a filled amber state, clearly distinct from the outlined resting look, so
     "I'm drawing this shape" reads at a glance. The DARKER amber (--accent-2-paper-hover) carries the parchment
     text at AA (≈5:1; the base --accent-2 fill only reached 3.6:1). Reinforces the status strip's mode banner. */
  .tool-strip .ts-tool.armed { background: var(--accent-2-paper-hover); color: var(--ink-on-accent); border-color: var(--accent-2-paper-hover); }
  .tool-strip .ts-tool.armed:hover { border-color: var(--accent-2); }
  /* Filing-into echo (read-only) — the destination reading; the pen itself is in the Readings panel. It and the
     scale cue end the rows they fall on. Each part wraps whole, so a narrow strip never breaks a word. */
  .tool-strip .ts-into { margin-left: auto; }
  .ts-into { display: inline-flex; align-items: center; gap: var(--space-2); font-family: var(--font-ui); font-size: var(--text-ui-sm); letter-spacing: 0.04em; color: var(--ink-canvas-secondary); }
  .ts-rd { font-weight: 500; letter-spacing: 0; color: var(--ink-canvas-primary); background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas-emphasis); border-left-width: 3px; border-radius: var(--radius-sm); padding: 1px var(--space-2); }
  .ts-rd .ts-rd-num { font-family: var(--font-mono); color: var(--ink-canvas-secondary); }
  /* Scale cue (Archie-93fd) — quiet: small mono figure, muted ink (not the strip's ink-primary text),
     no border/fill/shadow. Deliberately the LEAST visually weighted thing on the strip — it answers a
     question ("how far in?") nobody has to ask most of the time. */
  .tool-strip .ts-zoom { margin-left: auto; font-family: var(--font-mono); font-size: var(--text-ui-xs); letter-spacing: 0.02em; color: var(--ink-canvas-muted); white-space: nowrap; }
  .tool-strip .ts-zoom-label { font-family: var(--font-ui); letter-spacing: 0.14em; text-transform: uppercase; }

  /* Navigator accordion row (Archie-d48e) — a collapsed panel header that toggles open: the ▸ caret, the
     panel title, and the count/status. Full-width quiet button; the caret rotates when open. */
  .nav-row { display: flex; align-items: baseline; gap: var(--space-2); width: 100%; margin: var(--space-4) 0 var(--space-2); padding: 0; background: none; border: none; cursor: pointer; text-align: left; }
  .nav-row:first-child { margin-top: 0; }
  .nav-row .nav-row-chev { align-self: center; font-size: 0.7rem; color: var(--ink-paper-muted); transition: transform 0.16s ease; }
  .nav-row[aria-expanded="true"] .nav-row-chev { transform: rotate(90deg); }
  .nav-row:hover .panel-title { color: var(--accent-2); }

  /* Status strip (Archie-5e96 / Archie-b671) — ABSENT when idle. The ONE slim bar between the rail and the
     canvas where the rail's non-nav cargo went: mode banners (framing / drawing) + import toasts. Canvas-toned
     (it belongs to the canvas region), a soft accent left-rule marks it live. */
  .status-strip { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2) var(--space-3); padding: var(--space-2) var(--space-5); background: var(--surface-canvas-raised); border-bottom: 1px solid var(--border-canvas); box-shadow: inset 3px 0 0 var(--accent); font-family: var(--font-body); font-size: 0.85rem; line-height: 1.5; color: var(--ink-canvas-secondary); }
  .status-strip.problem { box-shadow: inset 3px 0 0 var(--semantic-warning); }
  .status-strip .ss-tag { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 400; letter-spacing: 0.2em; text-transform: uppercase; color: var(--accent); }
  .status-strip .ss-msg { color: var(--ink-canvas-primary); }
  .status-strip .ss-into { display: inline-flex; align-items: center; gap: var(--space-2); font-family: var(--font-ui); font-size: var(--text-ui-sm); letter-spacing: 0.04em; color: var(--ink-canvas-secondary); }
  .status-strip .ss-rd { font-weight: 500; letter-spacing: 0; color: var(--ink-canvas-primary); background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); padding: 1px var(--space-2); }
  .status-strip .ss-rd .ss-rd-num { font-family: var(--font-mono); color: var(--ink-canvas-secondary); }
  .status-strip .ss-cancel { cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 500; letter-spacing: 0.04em; padding: var(--space-1) var(--space-3); background: var(--surface-canvas-raised); color: var(--ink-canvas-primary); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); display: inline-flex; align-items: center; gap: var(--space-2); transition: background 160ms ease; }
  .status-strip .ss-cancel:hover { background: var(--surface-canvas-overlay); }
  .status-strip .ss-cancel kbd { font-family: var(--font-mono); font-size: 0.62rem; color: var(--ink-canvas-muted); border: 1px solid var(--border-canvas); border-radius: var(--radius-sm); padding: 0 var(--space-1); }
  .status-strip .ss-import { display: inline-flex; align-items: center; gap: var(--space-2); overflow-wrap: anywhere; }
  .status-strip .ss-merge { display: inline-flex; align-items: center; gap: var(--space-2); margin-left: auto; }

  /* Two labeled SCOPE zones (Archie-5e96): "Exhibit" over "This object", each with a sticky header that
     holds the boundary while the object zone scrolls. Full-bleed bands (negative margin cancels the aside
     gutter). */
  .zone { margin: 0 calc(-1 * var(--space-5)); }
  .zone-object { border-top: 3px solid var(--surface-canvas); }
  .zone-header { position: sticky; top: 0; z-index: 3; display: flex; align-items: baseline; flex-wrap: wrap; gap: var(--space-1) var(--space-3); padding: var(--space-3) var(--space-5); background: var(--surface-paper); border-bottom: 1px solid var(--border-paper); }
  .zone-object .zone-header { background: var(--surface-paper-hover); }
  .zone-kicker { flex-basis: 100%; font-family: var(--font-ui); font-size: var(--text-ui-xs, 0.7rem); font-weight: 500; letter-spacing: 0.16em; text-transform: uppercase; color: var(--ink-paper-muted); }
  .zone-object .zone-kicker { color: var(--accent-2); }
  .zone-name { font-family: var(--font-display); font-size: 1.15rem; font-weight: 400; line-height: 1.2; color: var(--ink-paper-primary); overflow-wrap: anywhere; }
  .zone-name-edit { flex: 1 1 auto; min-width: 0; margin: 0; font-family: var(--font-display); font-size: 1.15rem; font-weight: 400; line-height: 1.2; color: var(--ink-paper-primary); background: transparent; border: 1px solid transparent; border-radius: var(--radius-sm); padding: 0 var(--space-1); text-overflow: ellipsis; transition: background 160ms ease, box-shadow 160ms ease; }
  .zone-name-edit:hover { background: var(--surface-paper-hover); }
  .zone-name-edit:focus { outline: none; background: var(--surface-paper-card); box-shadow: 0 0 0 2px var(--accent); }
  .zone-name-pen { align-self: center; font-size: 0.8rem; color: var(--ink-paper-muted); opacity: 0.55; transition: color 120ms ease, opacity 120ms ease; }
  .zone-header:hover .zone-name-pen, .zone-header:focus-within .zone-name-pen { color: var(--accent-2); opacity: 1; }
  .zone-body { padding: var(--space-3) var(--space-5) var(--space-4); }
  /* The + Add media button, in the exhibit-zone header (adding media is an exhibit action). */
  .obj-add { margin-left: auto; display: flex; gap: var(--space-2); }
  /* Section title inside a zone body — a quiet eyebrow with an optional count/note on the right. */
  .panel-title-row { display: flex; align-items: baseline; gap: var(--space-3); margin: var(--space-4) 0 var(--space-2); }
  .panel-title-row:first-child { margin-top: 0; }
  .panel-title { margin: 0; font-family: var(--font-display); font-weight: 400; font-size: 1.1rem; line-height: 1; color: var(--ink-paper-primary); }
  .panel-note { margin-left: auto; font-family: var(--font-ui); font-size: var(--text-ui-xs, 0.7rem); letter-spacing: 0.04em; color: var(--ink-paper-muted); }
  .panel-create { position: sticky; bottom: 0; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin: var(--space-2) calc(-1 * var(--space-5)) 0; padding: var(--space-2) var(--space-5); background: var(--surface-paper); border-top: 1px solid var(--border-paper); }
  .panel-create .create-add { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; box-shadow: none; }

  /* Readings panel — a quiet legend in the object zone: visibility checkbox + swatch + name +
     count + the new-notes radio; retired the floating canvas rail. Rows are compact so it reads as SECONDARY. */
  .readings-panel { margin-bottom: var(--space-3); }
  .readings-rows { display: flex; flex-direction: column; gap: 1px; }
  .reading-row { display: flex; align-items: center; gap: var(--space-2); padding: 2px var(--space-1); border-radius: var(--radius-sm); transition: background 0.16s ease; }
  .reading-row:hover { background: var(--surface-paper-hover); }
  .reading-row.active-reading { background: var(--surface-paper-card); box-shadow: inset 2px 0 0 var(--accent); }
  .reading-row .rd-vis { margin: 0; accent-color: var(--accent-2); cursor: pointer; }
  .reading-dot { width: 10px; height: 10px; border-radius: 50%; border: 1px solid var(--border-paper); flex: none; }
  /* Colour-independent reading number (Archie-f260 §3) — a small mono circled digit beside the swatch. */
  .reading-num { flex: none; font-family: var(--font-mono); font-size: 0.8rem; line-height: 1; color: var(--ink-paper-secondary); }
  .reading-name { flex: 1; min-width: 0; cursor: pointer; font-size: var(--text-ui-sm); color: var(--ink-paper-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .reading-count { font-family: var(--font-mono); font-size: var(--text-ui-xs); color: var(--ink-paper-muted); }
  .reading-row .rd-into { flex: none; width: 16px; height: 16px; margin: 4px; accent-color: var(--accent-2); cursor: pointer; }
  .readings-manage { margin-top: var(--space-1); cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-xs); letter-spacing: 0.12em; text-transform: uppercase; padding: var(--space-1) var(--space-2); background: none; color: var(--ink-paper-secondary); border: 1px solid var(--border-paper); border-radius: var(--radius-sm); transition: color 0.16s ease, border-color 0.16s ease; }
  .readings-manage:hover { color: var(--accent-2); border-color: var(--accent-2); }

  /* "To place" — a folded collapsible group inside Notes (Archie-b671), native <details>. The same
     summary dress covers .import-notes (the folded bulk on-ramps, usability pass 2026-07-18). */
  .to-place { margin: 0 0 var(--space-3); }
  .import-notes { margin: 0; }
  .import-notes .csv-import, .to-place .csv-import { display: block; padding: 4px 0 4px 1.05rem; } /* indent under the ▸ caret */
  .to-place > summary, .import-notes > summary { display: flex; align-items: center; gap: var(--space-2); cursor: pointer; list-style: none; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 500; letter-spacing: 0.1em; text-transform: uppercase; color: var(--ink-paper-secondary); padding: var(--space-1) 0; }
  .to-place > summary::-webkit-details-marker, .import-notes > summary::-webkit-details-marker { display: none; }
  .to-place > summary::before, .import-notes > summary::before { content: "▸"; font-size: 0.7rem; color: var(--ink-paper-muted); transition: transform 0.16s ease; }
  .to-place[open] > summary::before, .import-notes[open] > summary::before { content: "▾"; }
  .to-place .count-badge { display: inline-flex; align-items: center; justify-content: center; min-width: 1.4rem; padding: 1px var(--space-2); font-family: var(--font-ui); font-size: 0.72rem; font-weight: 600; color: var(--ink-paper-primary); background: var(--surface-paper-card); border: 1px solid var(--border-paper-emphasis); border-radius: 999px; }
  /* Primary CTA — the ONE rationed signal here: signal-orange fill, warm body text, soft glow. */
  .create-add { align-self: flex-start; cursor: pointer; font-family: var(--font-body); font-size: 0.8125rem; font-weight: 600; letter-spacing: 0.01em; padding: var(--space-2) var(--space-3); background: var(--accent); color: var(--ink-on-accent); border: none; border-radius: var(--radius-sm); box-shadow: var(--shadow-signal-glow); transition: background 140ms ease; }
  .create-add:hover:not(:disabled) { background: var(--accent-hover); }
  .create-add:disabled { background: var(--accent-muted); color: var(--ink-paper-muted); box-shadow: none; cursor: default; }
  /* "+ from a note…" — a quiet secondary select beside the Add CTA (seed a section from an existing note). */
  .from-note { flex: 0 1 auto; min-width: 0; font-family: var(--font-ui); font-size: 0.72rem; letter-spacing: 0.1em; text-transform: uppercase; padding: var(--space-2); cursor: pointer; background: var(--surface-canvas-raised); color: var(--ink-paper-secondary); border: 1px solid var(--border-canvas); border-radius: var(--radius-sm); transition: color 120ms ease, border-color 120ms ease; }
  .from-note:hover { border-color: var(--accent-2); color: var(--accent-2); }

  /* KEYSTONE matched-pair cue — a quiet teaching note on warm paper, attached above the spine card. Forest
     green reads here (paper, not grey), used only on the accent left-rule; the body stays ink. Non-blocking,
     never a modal. (Sidebar is the paper surface — paper tokens throughout.) */
  .narrative-cue { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); margin: 0 0 var(--space-3); padding: var(--space-3); background: var(--surface-paper-card); border-left: 3px solid var(--accent); border-radius: var(--radius-md); }
  .narrative-cue .nc-msg { margin: 0; font-family: var(--font-body); font-size: 0.9rem; line-height: 1.6; color: var(--ink-paper-primary); }
  .narrative-cue .nc-actions { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
  .narrative-cue button { cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 500; letter-spacing: 0.04em; padding: var(--space-1) var(--space-3); border-radius: var(--radius-sm); transition: color 120ms ease, border-color 120ms ease, background 120ms ease; }
  .nc-preview { background: var(--surface-paper); color: var(--ink-paper-secondary); border: 1px solid var(--border-paper-emphasis); }
  .nc-preview:hover { color: var(--ink-paper-primary); border-color: var(--ink-paper-secondary); }
  .nc-dismiss { background: var(--surface-paper); color: var(--accent); border: 1px solid var(--border-paper-emphasis); }
  .nc-dismiss:hover { border-color: var(--accent); }

  /* Filmstrip rail region (Archie-5e96) — the nav-only band: a collapse control + the scrolling object
     strip. Collapsing (viewPrefs.railCollapsed) shrinks the tiles to slim ticks so the canvas gets the room. */
  .rail-region { display: flex; align-items: stretch; gap: var(--space-2); padding: var(--space-2) var(--space-5); background: var(--surface-canvas-raised); border-bottom: 1px solid var(--border-canvas); }
  .rail-collapse { flex: none; display: flex; align-items: center; justify-content: center; width: 26px; cursor: pointer; background: var(--surface-canvas-raised); color: var(--ink-canvas-secondary); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); transition: color 160ms ease; }
  .rail-collapse:hover { color: var(--ink-canvas-primary); }
  .rail-collapse .chev { display: inline-block; transition: transform 160ms ease; }
  .rail-region.collapsed .rail-collapse .chev { transform: rotate(180deg); }
  /* Object rail — the exhibit's works laid along the table edge; the active one marked by a quiet
     accent tint + soft lift (not a loud emerald fill — the signal is rationed to Publish). */
  .objects {
    display: flex; gap: var(--space-2); align-items: stretch; flex: 1; min-width: 0;
    overflow-x: auto; /* many objects scroll the rail, not the page (12 plates pushed the page to ~2900px) */
  }
  /* Collapsed = a slim strip: the thumbnail + counter shrink to ticks, labels hide (image-first). */
  .rail-region.collapsed .objects { gap: var(--space-1); }
  .rail-region.collapsed .obj { max-width: none; padding: var(--space-1); }
  .rail-region.collapsed .obj-thumb { width: 16px; height: 26px; }
  .rail-region.collapsed .obj-meta { display: none; }
  /* Slim strip: the sticky "n / N" counter shrinks to match the ticks, so it doesn't loom oversized. */
  .rail-region.collapsed .rail-pos { font-size: 0.55rem; padding: 0 var(--space-1); }
  /* Object tab — a thumbnail + label so you choose visually (P2-6), not by name alone. */
  .obj {
    display: flex; align-items: center; gap: var(--space-2); cursor: pointer; text-align: left; max-width: 13rem;
    /* Never shrink below content: the rail SCROLLS at scale (overflow-x above). Without this, 20+
       siblings crush each tile to its one-character min-content (overflow-wrap:anywhere) — the
       ransom-note rail. Label is clamped to 2 lines below; title= carries the full text. */
    flex-shrink: 0;
    /* 100+ objects: skip layout/paint for off-screen tiles (the Viewer-grid pattern; estimate ≈ tile box). */
    content-visibility: auto; contain-intrinsic-size: auto 9rem auto 3.75rem;
    padding: var(--space-2);
    background: var(--surface-canvas-raised); color: var(--ink-canvas-secondary);
    border: none; border-radius: var(--radius-sm);
    transition: color 160ms ease, background 160ms ease;
  }
  .obj:hover { color: var(--ink-canvas-primary); background: var(--surface-canvas-overlay); }
  /* Keyboard focus ring for the roving rail (Archie-f260 §2) — arrows move focus between tiles; make it visible. */
  .obj:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; }
  .obj.on { background: var(--accent-muted); color: var(--ink-canvas-primary); }
  /* The IMAGE is the tile's identity (you choose visually, P2-6): thumb leads, caption recedes. */
  .obj-thumb { flex-shrink: 0; width: 72px; height: 54px; border-radius: var(--radius-sm); background-color: var(--surface-canvas); background-size: cover; background-position: center; box-shadow: var(--shadow-inset-fog); }
  .obj-meta { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; }
  .obj-label {
    font-family: var(--font-ui); font-size: 0.75rem; font-weight: 400; line-height: 1.2; overflow-wrap: anywhere;
    color: var(--ink-canvas-muted);
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden;
    max-width: 8rem; /* long filenames get 2 quiet lines + clip; full title in the tooltip */
  }
  .obj.on .obj-label, .obj:hover .obj-label { color: var(--ink-canvas-secondary); }
  .obj-count { font-family: var(--font-mono); font-size: 0.6rem; text-transform: uppercase; letter-spacing: 0.1em; color: var(--ink-canvas-muted); white-space: nowrap; }
  /* Sticky position chip — orientation while scrolling a long rail. */
  .rail-pos {
    position: sticky; left: 0; z-index: 1; align-self: center; flex-shrink: 0;
    padding: var(--space-1) var(--space-2); margin-right: var(--space-1);
    /* overlay + border so the chip reads as floating ABOVE tiles it scrolls over (raised-on-raised vanished) */
    background: var(--surface-canvas-overlay); border: 1px solid var(--border-canvas);
    border-radius: var(--radius-sm); box-shadow: var(--shadow-lift-low);
    font-family: var(--font-mono); font-size: 0.65rem; letter-spacing: 0.08em; color: var(--ink-canvas-muted);
    white-space: nowrap;
  }
  .obj.on .obj-count { color: var(--accent); }

  /* The "+ Add media" affordance in the Exhibit zone header (opens the scoped chooser, Archie-56cf). */
  .add-obj-toggle {
    align-self: center; cursor: pointer; padding: var(--space-2) var(--space-3);
    background: none; color: var(--ink-canvas-secondary);
    border: 1px dashed var(--border-canvas-emphasis); border-radius: var(--radius-sm);
    font-family: var(--font-ui); font-size: var(--text-ui-sm); letter-spacing: 0.04em; transition: color 160ms ease, border-color 160ms ease, background 160ms ease;
  }
  .add-obj-toggle:hover { color: var(--accent-2); border-color: var(--accent-2); background: var(--surface-canvas-overlay); }
  /* (The status strip's "Adding…" ring is the shared <Spinner> primitive — see Spinner.svelte.) */

  .body { display: flex; flex: 1; min-height: 0; }
  /* The canvas column is a flex COLUMN now (Archie-d48e): the new-note tool strip is its own chrome row on
     the top edge, and .canvas-plate takes the rest — so nothing floats over the artefact (Archie-a9fc). */
  main { flex: 1; min-width: 0; background: var(--surface-canvas); display: flex; flex-direction: column; }
  /* The image plate — the positioning context for the OSD canvas, its overlays, and the map attribution.
     min-height:0 lets the canvas fill the space left by the tool strip in the column flex. */
  .canvas-plate { flex: 1; min-height: 0; position: relative; }
  /* Geo-annotation: basemap attribution credit (REQUIRED by the tile provider — DESIGN.md D6). Bottom-left
     so it clears the bottom-right OSD locator mini-map. Warm charcoal scrim keeps it legible over map tiles. */
  .map-attribution {
    position: absolute; left: var(--space-2); bottom: var(--space-2); z-index: 25; pointer-events: none;
    font-family: var(--font-ui, system-ui), sans-serif; font-size: 0.7rem; letter-spacing: 0.02em; color: var(--paper);
    background: rgba(59, 49, 56, 0.55); padding: 3px var(--space-2); border-radius: var(--radius-sm);
  }
  /* The armed canvas wears its mode — soft inset accent ring + crosshair, gone on disarm (scoped to the
     plate so the ring frames the image, never the tool strip above it). */
  main.drawing .canvas-plate { cursor: crosshair; }
  main.drawing .canvas-plate::after { content: ""; position: absolute; inset: 0; pointer-events: none; z-index: 30; border-radius: var(--radius-md); box-shadow: inset 0 0 0 2px var(--accent), var(--shadow-inset-fog); }
  /* Drag-and-drop import feedback over the canvas */
  main.drag-over .canvas-plate { outline: 2px dashed var(--accent-2); outline-offset: -8px; border-radius: var(--radius-md); }

  /* Inspector panel (Archie-d48e) — "what is selected", a STABLE right-edge element (layout, not a floater):
     the notes list with the selected card expanding IN PLACE into the WADM form. Replaces the Archie-b671
     dock. Width is a persisted view preference (--studio-inspector-w, set by the ResizeDivider). */
  .inspector {
    width: var(--studio-inspector-w, clamp(280px, 22vw, 420px)); flex-shrink: 0; overflow: auto; box-sizing: border-box;
    padding: 0 var(--space-5); scroll-padding: 6rem 0 4rem; /* clear of the head, and of the form's row with Done */
    background: var(--surface-paper); color: var(--ink-paper-primary);
    border-left: 1px solid var(--border-canvas);
  }
  /* The count, the order and the filter stay while the list scrolls. The head brings the panel's top padding, to cover it. */
  .inspector-head { position: sticky; top: 0; z-index: 1; padding: var(--space-4) 0 var(--space-2); background: var(--surface-paper); }
  .inspector-head .panel-title-row { margin-bottom: 0; }
  .note-filter { display: block; box-sizing: border-box; width: 100%; margin-top: var(--space-2); min-height: 32px; padding: 0 var(--space-3); font-family: var(--font-ui); font-size: var(--text-ui-md); color: var(--ink-paper-primary); background: var(--surface-paper-card); border: 1px solid var(--border-paper-emphasis); border-radius: var(--radius-sm); }
  /* The edit form / review gate revealed below the expanded note button (Archie-d48e disclosure): a quiet
     paper card tucked under its header, tied to it by the same accent left-edge, so header + form read as one
     open unit. The WADM form sheds its own top margin/border (the region IS the frame). */
  .note-editor-region { margin: 0; padding: var(--space-3) var(--space-4); background: var(--surface-paper-card); border-left: 2px solid var(--accent); border-radius: 0 0 var(--radius-md) var(--radius-md); }
  .note-editor-region :global(.wadm) { margin-top: 0; border-top: none; padding-top: 0; }
  /* Per-note edit gate card (Archie-90f1) — the conflicted selected note expands to a review prompt, not a form. */
  .note-editor-region.conflict { color: var(--ink-paper-muted); }
  .note-editor-region .de-lead { margin: 0; font-family: var(--font-body); font-size: 0.95rem; line-height: 1.6; color: var(--ink-paper-secondary); }
  .note-editor-region .de-sub { margin: var(--space-2) 0 0; font-family: var(--font-body); font-size: var(--text-ui-sm); line-height: 1.5; }
  .note-editor-region .de-review {
    margin-top: var(--space-4); cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 500; letter-spacing: 0.04em;
    padding: var(--space-2) var(--space-4); background: var(--surface-canvas-raised); color: var(--ink-canvas-primary);
    border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); transition: background 160ms ease;
  }
  .note-editor-region .de-review:hover { background: var(--surface-canvas-overlay); }

  /* Sidebar — the two-zone notebook (warm paper) */
  .sidebar {
    /* Width = a token so it's responsive by default (clamp) AND drag-resizable (Phase 2 sets --studio-aside-w inline). */
    width: var(--studio-aside-w, clamp(320px, 26vw, 520px)); flex-shrink: 0; overflow: auto; box-sizing: border-box;
    padding: 0 var(--space-5); /* none above or below: a held row stops at it, and the list would show in the gap */
    background: var(--surface-paper); color: var(--ink-paper-primary);
    border-left: 1px solid var(--border-canvas);
    scroll-padding: 9rem 0 7rem; /* a field that takes the focus, or the line being typed, clears the held header and Add row, which takes two lines when there are notes */
    position: relative; /* holds the hidden reading radios; without it they make the page taller than the window */
  }
  /* Collapsed = give the canvas the whole width (image-first). The divider stays (anti-trap: always expandable). */
  .sidebar.collapsed { width: 0; min-width: 0; padding: 0; border-left: 0; overflow: hidden; }
  /* The two panels take about 620px. Below 900px the picture between them would be the narrowest of the three,
     so the parts stack: picture, notes, exhibit. The page scrolls. */
  @media (max-width: 899.98px) {
    .app:has(> .body) { height: auto; min-height: 100vh; }
    .body { flex-direction: column; }
    .body > :global(:is(.resize-divider, .marginalia-rail)) { display: none; }
    main { flex: none; height: max(24rem, 60vh); }
    .inspector, .sidebar, .sidebar.collapsed { width: auto; padding: var(--space-4) var(--space-5); border-left: 0; border-top: 1px solid var(--border-canvas); overflow: visible; }
    .sidebar { order: 1; }
    :global(html:has(.inspector-head)) { scroll-padding: 6rem 0 7rem; } /* the page scrolls here, so it does the job of both panels' scroll-padding */
    .inspector { padding-top: 0; } /* its held head brings it */
  }
  ul { list-style: none; margin: 0; padding: 0; }
  /* The notes list lives in the inspector now (Archie-d48e), which scrolls as one column — so the list is
     natural height (no nested 45vh scroll) and the expanded in-place editor is never boxed into a sub-pane. */
  .notes-list { padding-bottom: var(--space-4); }
  /* Each note is a disclosure item (Archie-d48e): the button header + (when open) its editor region. The li
     carries the inter-item spacing so the header and its region stay flush. */
  .note-item { margin-bottom: var(--space-2); }

  /* Annotation note card — warm paper, soft rounded, separated by tone + shadow (no hard border). The card IS
     the disclosure BUTTON now (Archie-d48e): a native <button aria-expanded> that selects + expands the note,
     so the card styles live on .note-opt (the button itself). */
  .note-opt {
    display: block; width: 100%; text-align: left; cursor: pointer;
    padding: var(--space-3) var(--space-4); margin: 0;
    background: var(--surface-paper-card); color: var(--ink-paper-primary);
    border: none; border-left: 2px solid transparent;
    border-radius: var(--radius-md);
    transition: background 160ms ease;
  }
  .note-opt:hover { background: var(--surface-paper-hover); }
  /* The disclosure button's focus ring (native button focus — a real tab stop). */
  .note-opt:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; }
  /* Selected = a quiet signal: a soft accent left-edge + faint tint, never a loud fill. When expanded, the
     header's bottom corners square so it joins flush to the editor region tucked directly beneath it. */
  .note-opt.sel { border-left-color: var(--accent); background: var(--accent-muted); }
  .note-opt.sel[aria-expanded="true"] { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
  .comment { font-family: var(--font-body); font-size: var(--text-note); line-height: 1.6; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; }
  .note-opt[aria-expanded="true"] .comment { font-family: var(--font-ui); font-size: var(--text-ui-md); color: var(--ink-paper-secondary); }
  .meta { margin-top: var(--space-2); display: flex; gap: var(--space-2); flex-wrap: wrap; align-items: center; }
  .tag { font-family: var(--font-mono); font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--accent-2); }
  /* Where the note sits: longitude and latitude on a map, the time on a recording. */
  .place { font-family: var(--font-mono); font-size: 0.7rem; letter-spacing: 0.02em; color: var(--ink-paper-secondary); }
  .layer { font-family: var(--font-ui); font-size: 0.65rem; font-weight: 400; letter-spacing: 0.1em; text-transform: uppercase; color: var(--ink-paper-secondary); background: var(--surface-paper-hover); border: 1px solid var(--border-paper); padding: 2px var(--space-2); border-radius: var(--radius-sm); }
  /* Reading number leading the layer chip (Archie-f260 §3) — mono, slightly brighter than the uppercase name. */
  .layer .layer-num { font-family: var(--font-mono); letter-spacing: 0; color: var(--ink-paper-primary); }
  /* Attribution chip (Archie-90f1) — "Meera · 2d ago", quiet, sits among the other meta chips. */
  .attribution { font-family: var(--font-ui); font-size: 0.65rem; letter-spacing: 0.04em; color: var(--ink-paper-muted); }
  /* Per-note conflict badge — same quiet weight as a tag, semantic-error tint so it reads as "needs attention". */
  .conflict-badge { font-family: var(--font-ui); font-size: 0.65rem; font-weight: 500; letter-spacing: 0.08em; text-transform: uppercase; color: var(--semantic-error); }
  /* Filter-by-editor lens (Archie-90f1) — DetailsEditor's field idiom, one row, sits under Readings. */
  .editor-filter { display: flex; align-items: center; gap: var(--space-2); margin: var(--space-2) 0; }
  .editor-filter select {
    font-family: var(--font-body); font-size: 0.85rem; color: var(--ink-paper-primary);
    background: var(--surface-paper-card); border: 1px solid var(--border-paper); border-radius: var(--radius-sm);
    padding: var(--space-1) var(--space-2);
  }
  /* Chrome comes from .text-link (atmosphere.css); only the layout + UI font are local. */
  .csv-import { align-self: flex-start; padding: 6px 0; font-family: var(--font-ui); font-size: var(--text-ui-md); } /* 24px+ hit box */
  /* A note that waits for a place looks like a note, but its text is never cut: it is read while drawing. */
  .np-row { margin-bottom: var(--space-2); padding: var(--space-3) var(--space-4); border-left: 2px solid transparent; background: var(--surface-paper-card); border-radius: var(--radius-md); }
  .np-row.placing { box-shadow: 0 0 0 1px var(--accent-2); }
  .np-cmt { margin: 0; overflow-wrap: anywhere; font-family: var(--font-body); font-size: var(--text-note); line-height: 1.6; }
  .np-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-top: var(--space-2); font-family: var(--font-ui); font-size: var(--text-ui-md); }
  .np-drawing { color: var(--accent-2); overflow-wrap: anywhere; }
  .np-set { background: none; border: 1px solid var(--accent-2); border-radius: var(--radius-md); cursor: pointer; padding: 3px 10px; font: inherit; color: var(--accent-2); transition: filter 160ms ease; }
  .np-set:hover { filter: brightness(1.2); }
  /* Chrome comes from .text-link; keep only the hit-box padding. */
  .np-del { padding: 3px 6px; }
  .empty { font-family: var(--font-body); font-size: 1rem; line-height: 1.6; color: var(--ink-paper-secondary); padding: var(--space-4); border: 1px dashed var(--border-paper-emphasis); border-radius: var(--radius-md); }
</style>
