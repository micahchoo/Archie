<script lang="ts">
  import { UNNAMED_LIBRARY } from "./library-name.js";
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface root
 * @composes all
 * @variants library, exhibit
 * @constraint root mount — owns global keydown, modality escalation, and session lifecycle
 */
  // Studio editor (Phase-2 UI, browser-verified later). Real annotate loop over the headless-
  // tested @render/core AnnotationSession: draw on the canvas → create note → edit body/tags/
  // layers in the WADM form → publish to .archie.zip. Logic lives in core; this is the thin shell.
  import { flushSync, onMount, tick, untrack } from "svelte";
  import { forgetLostLibrary, lostLibrary, noteLibrary, type LostLibrary } from "./had-library.js";
  import { lazyComponent, lazyPart } from "./lazy.svelte.js";
  import { missingPart, partOrNotice, reloadSafely, whyNoReload } from "./missing-part.svelte.js";
  import SafetyState from "./SafetyState.svelte";
  // Canvas is lazy-loaded (see CanvasLazy below) — it pulls OpenSeadragon + Annotorious, the studio's
  // largest dependency, and Studio boots into the library view that never mounts it. Keeping it out of
  // the static graph drops that weight from the startup bundle.
  // Publish (the merged chooser + wizard surface, Archie-1921) is lazy-loaded with the publish flows
  // (ensurePub) — see PublishLazy below.
  import LibraryHome from "./LibraryHome.svelte";
  import type { Imported } from "./stopped-imports.js";
  import { rememberImport, stayMessage, undoImport } from "./undo-import.js";
  // CmdK is lazy-loaded on first open.
  // AvEditor (AV objects) is lazy-loaded — see AvEditorLazy below (kept out of the startup bundle).
  import type { CmdEntry } from "./cmdk-entry.js";
  import { copyOfExample, storeCopy } from "./keep-copy.js"; // not later: without it, the work in an example is lost at the reload
  import LibraryActions from "./LibraryActions.svelte";
  import type { MenuAct } from "./Menu.svelte";
  import ExhibitHeader from "./ExhibitHeader.svelte";
  import HeaderActions from "./HeaderActions.svelte";
  // For About this app: how many pictures took the slow way in.
  import { bakeFallbackCount } from "./bake-fallbacks.js";
  import { inWord, matches, typingInField, watchWords } from "./shortcuts.js";
  import { typing } from "./typing-draft.svelte.js";
  import { askBeforeClose, restart } from "./ask-before-close.js";
  import { createTypedText } from "./typed-text.js";
  // The shared modality gate (Archie-5968): App owns the single global keydown, so the Esc dismissal
  // ladder (topmost floater → the one scrimmed surface) routes through `modality.handleEsc()` here.
  import { createBackSteps } from "./back-step.js";
  import { layers, modality } from "./modality.svelte";
  import { applyClick, inOrderOf, selectAll as selectAllIds, type ClickMods } from "./overview-selection.js";
  import type { Lack } from "./item-lacks.js";
  import type { OverviewSortMode } from "./reorder-state.js";
  import { teardownAndRemoveExhibits } from "./exhibit-teardown.js";
  import { atCommas } from "./commas.js";
  import { liveNoteIdsOnCanvas, conflictsBlockingRemoval as blockingRemovalConflicts } from "./conflict-gate.js";
  import { loadAllLogs } from "./all-logs.js";
  import type { CorruptLogFinding } from "./publish-warnings.js";
  import type { Filesystem } from "@render/core";
  import {
    asClientId, shownPart, stripMarkdown, onEpochChange, LIVE_CHANNEL,
    timeFragmentValue, mediaFragmentValue, fragmentSelector, mediaFragmentOfAnnotation, smallPicture, thumbnailUrl,
    tagsOf, commentAs, commentTextOf, isBundledExample, workingToLibrary,
    shownKeys, sameWriting,
    type LogicalId, type Library, type W3CAnnotation, type W3CBody, type AnnotationRecord, type AnnotationLog, type Box, type TimeRange, type Section, type Reading, type RightsFields, type Emphasis, type TileSourceDescriptor,
  } from "@render/core";
  import type { DrawTool } from "@render/mount";
  import { openExhibitAnnotationsDir, openExhibitStructureDir, readAssetUrl, residentAssetUrl, readThumbUrl, clearExhibitAnnotations, clearExhibitStructure, keepExhibitLogs, isAsset, ASSET_PREFIX, loadPendingNotes, savePendingNotes, WORKING_STORE_ID, type ExhibitMeta, type ObjectMeta, type PendingNote } from "./store.js";
  import { createLibraryStore, NotStoredError, signalLibraryChanged } from "./library-meta.svelte.js";
  import { ReadOnlyTabError, assertMayPersist, enqueueSave, forgetFailedSaves, holdSaves, retryFailedSaves, saveStatus, setWriterGate, setWriterOtherName } from "./save-queue.svelte.js";
  import SaveProblem from "./SaveProblem.svelte";
  import { createWriterLock } from "./writer-lock.svelte.js";
  import { zipNameFor, triggerBlobDownload } from "./binding.js";
  import { safeGet, safeSet, safeRemove, persistedFlag } from "./persisted.js";
  import { bootLibrary, isFull, NO_SPACE, type StoppedJoin } from "./library-boot.js";
  import { isForVisitors } from "./mirror-stamp.js";
  import { TURN_STUCK, turnsOnDemand } from "./turns-on-demand.js";
  import type { DamagedList } from "./damaged-list.js";
  import { addressesInStore, isInUse } from "./exhibit-addresses.js";
  import { createMoves, tellFolder, type MovesDeps } from "./moves.svelte.js";
  import type { EndedMove } from "./stopped-move.js";
  import { findStore } from "./resident-store.js";
  import { libraryIsGone, removeOldLibraries } from "./library-swap.js";
  import { hasParkedNotes, restoreParkedNotes } from "./parked-notes.js";
  import { addressOfTitle } from "./slug.js";
  import type { CaptionFormat } from "./caption-export.js";
  import { rightsOf } from "./rights-of.js";
  import { createBindingStore, type LoadedLibrary } from "./binding-store.svelte.js";
  // The view-state store (worklist 0.3 cut 3): the canonical editor cursor — view triple + selection +
  // the derivations riding them. See view-state.svelte.ts for the deferred-from-the-DOMINO-cut rationale.
  import { createViewState } from "./view-state.svelte.js";
  // createPublishFlows is imported DYNAMICALLY (ensurePub below) so its fflate + dompurify + GitHub-publish
  // deps stay OUT of the startup bundle — publishing is a deliberate action, never needed at boot.
  import { createReadingState } from "./reading-state.svelte.js";
  import { loadImportFreshness, freshnessBadgeText } from "./import-freshness.js";
  // The editor view-model (Archie P8): the notes/annotations derivation cluster + the
  // numbered marks — ONE factory over App's reactive primitives (constructed below, after
  // commentOf). The pure helpers it owns and App still calls directly are imported from the same module.
  import { createEditorModel, oneTarget, selHasSelector } from "./editor-model.svelte.js";
  // Note undo/redo (Archie-9da0): the ONE mutation seam — every sess.session note mutation routes
  // through the wire so that it can be undone, plus the ⌘Z/⇧⌘Z window binding
  // (registry rows in shortcuts.ts) and the tool-strip affordance (UndoControls).
  import { createUndoWire, installUndoKeyboard, type NotesChange } from "./undo-wire.js";
  import type { NoteActsDeps } from "./note-acts.js";
  import type { NotesLook } from "./note-rows.js";
  import { bindingLocationLabel, type LibraryPlace } from "./library-home.js";
  import { hasRealWorkIn } from "./safety-state.svelte.js";
  // Persisted view preferences (Archie-c7ef): the width of the editor's panel. Same module the overview Grid/List + library lens live in.
  import { viewPrefs } from "./view-prefs.svelte.js";
  import { deletedExhibitsMessage, putBack, quoted, removedItemsMessage, sectionsLosing, type ItemPlace } from "./removal.js";
  import UndoNote from "./UndoNote.svelte";
  import { addedItems } from "./added-items.js";
  import { readingAct } from "./reading-act.js";
  import { createExhibitLine, createUndoLine, undone, type Act, type More } from "./undo-line.svelte.js";
  import { HIDE_TOO, hiddenAct, hiddenFileNames, hidePatches, namedAfterHidden } from "./hidden-items.js";
  import { exhibitNames } from "./exhibit-names.js";
  import type { ShownToo } from "./same-picture.js";
  import { itemKey, libraryItemDetails, together } from "./library-items.js";
  import { createDetailsEdits, type DetailsOf, type DetailsPatch } from "./details-edits.js";
  // Seed / default-exhibit data lives in seed-data.ts (the DOMINO cut): the way to the examples, the per-slug
  // session factories (seededFor), and the shared region/time selector constructors + BASE.
  import { EXAMPLES, seededFor, BASE } from "./seed-data.js";
  // Light module by design — reading the remembered deploy URL must not pull the lazy deploy bundle
  // into the startup graph (see deploy/remembered.ts's header).
  import { openLibrarySiteId, publishBaseFor } from "./deploy/remembered.js";
  // Geo-note selector math (pure, taking the tileSource explicitly) — the geo half of the DOMINO cut.
  import { geoForTarget, placeLabel, selectorValue } from "./geo-notes.js";
  // The ingest flows (object-add, exhibit-create, bulk-note import, library-replace) — the DOMINO cut.
  import { onDemand } from "./on-demand.js";
  import type { IngestContext } from "./ingest-flows.js";
  import { tabIsOpen } from "./open-tabs.js";
  import type { LibrarySpace, UnusedMedia } from "./unused-media.js";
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
  import type { SectionEditsDeps } from "./section-edits.js";
  import type { NarrativeNote } from "./narrative-note.js";
  import { createStructureSession } from "./structure-session.svelte.js";
  import { sameSections } from "./structure-reconcile.js";
  import { reviewLine } from "./review-line.js";
  import { structureRevlogEnabled } from "./feature-flags.js";
  import { createAssetUrls } from "./asset-urls.svelte.js";
  // Place-addressable navigation (ADR-0024): the pure place model (parse/serialize/resolve) + Tauri detection.
  import { followAddress, parsePlace, serializePlace, resolvePlace, librarySnapshot, wordsForPlace, type Place, type Missing } from "./place.js";
  import { isTauri, fetchRemoteAsBlobUrl, fetchRemoteJson } from "./tauri-fs.js";

  // The library is Studio's entry surface. Keep overview-only UI and closed dialogs out of its
  // critical path; each loader starts once, at the first render that can actually show the component.
  const ExhibitOverviewLazy = lazyComponent(() => import("./ExhibitOverview.svelte"));
  const ItemDetailsLazy = lazyComponent(() => import("./ItemDetails.svelte"));
  const DetailsEditorLazy = lazyComponent(() => import("./DetailsEditor.svelte"));
  $effect(() => { if (vs.view === "overview") ItemDetailsLazy.preload(); });
  const MetadataImportLazy = lazyComponent(() => import("./MetadataImport.svelte"));
  const AnnotationCsvImportLazy = lazyComponent(() => import("./AnnotationCsvImport.svelte"));
  const ReadingsModalLazy = lazyComponent(() => import("./ReadingsModal.svelte"));
  const AboutAppLazy = lazyComponent(() => import("./AboutApp.svelte"));
  const UnusedMediaLazy = lazyComponent(() => import("./UnusedMedia.svelte"));
  const FreeSpaceDialogLazy = lazyComponent(() => import("./FreeSpaceDialog.svelte"));
  const SaveZipDialogLazy = lazyComponent(() => import("./SaveZipDialog.svelte"));
  const CreateExhibitDialogLazy = lazyComponent(() => import("./CreateExhibitDialog.svelte"));
  const MoveItemsDialogLazy = lazyComponent(() => import("./MoveItemsDialog.svelte"));
  const DeleteExhibitsDialogLazy = lazyComponent(() => import("./DeleteExhibitsDialog.svelte"));
  const ShortcutsHelpLazy = lazyComponent(() => import("./ShortcutsHelp.svelte"));
  const IdentityPromptLazy = lazyComponent(() => import("./IdentityPrompt.svelte"));
  const ReviewParts = lazyPart(() => import("./review-parts.js"));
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

  const author = $derived(asClientId(identity || "anonymous"));

  // Asked at the first note, new or changed, in a library that was opened with notes in it, never at boot, and always skippable.
  // After a skip only the next such library asks again. A working copy that goes the other way has the same
  // question as an optional field, in the dialog that makes it (Publish.svelte).
  let identityPromptOpen = $state(false);
  // The library that was opened with notes in it, until its first note here. It outlives the page: the note can come
  // the next day.
  const ASK_NAME_KEY = "archie.askName.v1";
  let unnamedNote: LogicalId | null = null; // the note that made Archie ask
  /** A library was opened. Without a name here, a colleague who has none either looks the same as this person. */
  function expectOwnNotes({ logs }: LoadedLibrary) {
    if (identity === null && Object.values(logs).some((log) => log.length > 0)) safeSet(ASK_NAME_KEY, openLibrarySiteId());
    else safeRemove(ASK_NAME_KEY);
  }
  function askNameFor(note: LogicalId) {
    if (identity !== null || safeGet(ASK_NAME_KEY) !== openLibrarySiteId()) return;
    unnamedNote = note;
    identityPromptOpen = true;
  }
  /** The note that was changed in the form that is open. The question waits for its end, and does not take the cursor
   *  out of a sentence. */
  let changedNote: LogicalId | null = null;
  let asOpened: AnnotationRecord | undefined; // who only tags the words of another person does not sign them
  $effect(() => {
    const open = vs.editing;
    untrack(() => {
      const noteOf = (id: string) => undoWire.notes().find((n) => n.logicalId === id);
      if (changedNote !== null && changedNote !== open) {
        const now = noteOf(changedNote), was = asOpened;
        changedNote = null;
        if (now && !(was?.logicalId === now.logicalId && sameWriting(now, was))) askNameFor(now.logicalId);
      }
      if (asOpened?.logicalId !== open) asOpened = open ? noteOf(open) : undefined;
    });
  });
  function onIdentitySave(name: string) {
    setIdentity(name);
    // A new version of the note, by the same words, so its name is right also when nothing more is written (ADR-0003:
    // a version is never changed). It comes after a change that was made here, so it starts no conflict of its own.
    if (unnamedNote && undoWire.notes().some((n) => n.logicalId === unnamedNote)) undoWire.changeNotes([unnamedNote], () => ({ signs: true }));
    onIdentityAsked();
  }
  function onIdentityAsked() {
    safeRemove(ASK_NAME_KEY);
    identityPromptOpen = false;
    unnamedNote = null;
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
  const lib = createLibraryStore({ exhibits: [] }, {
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

  const typed = createTypedText(window, { exhibit: () => (isTemplate(vs.currentSlug) ? null : vs.currentExhibit), library: () => lib.meta, stored: () => !lib.unsaved && !(sess.storeReady && sess.dirty) }); // the text of the field in use, for whoever moves the cursor or stores the library
  // --- The canonical VIEW STATE (worklist 0.3 cut 3 — view-state.svelte.ts): the view triple
  // (view / currentSlug / currentObjectId), the selection cursor (selected / editing / creating +
  // hoverNote), and the derivations riding them (currentExhibit / OBJECTS / current / canvasId /
  // currentObjectIndex / currentPlace). switchObject resets the App-owned transient an object switch
  // also drops (placingPendingId), declared below — the closure is only CALLED at
  // runtime, never during init, so its TDZ is not a concern. ---
  const vs = createViewState({
    exhibits: () => lib.meta.exhibits,
    baseUrl: BASE,
    initialSlug: EXAMPLES.marks[0]!.slug,
    onObjectSwitch: () => { placingPendingId = null; rdg.itemChanged(); },
    onLeave: (part) => {
      typed.commit();
      if (part !== "selected") dropEmptyNote(); // an edit empties `selected` for a moment, and the form stays
    },
  });

  // --- Place-addressable navigation (ADR-0024). A *place* — library | overview(slug) | narrative(slug,section?) | editor(slug,objId)
  // — is mirrored to the URL as a hash route (docs/research/routing-mechanism.md). Every place change pushes
  // a history entry (#3), and back/forward + a pasted bookmark drive the view through resolvePlace, which
  // degrades an unresolvable place to its nearest surviving ancestor (#4). Modals/drawers are NOT places
  // (currentPlace reads only the view cursor), so they never enter history (#6). ---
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
  // In a browser a bare address is the library (#5), which then offers the way back to that place, until the author
  // goes somewhere.
  let lastPlace = $state.raw<Place | null>(null);
  const goOnLabel = $derived(lastPlace && wordsForPlace(lastPlace, lib.meta.exhibits));

  // --- Transient screen state mirrors (ADR-0024 #6). Bound into the child screens; App remembers them
  // across the child's remount within the session. The overview's GRID scroll offset is per-slug (an
  // App-instance Map keyed by exhibit slug — replaces the retired canvas's per-slug pan-zoom); the library
  // search is one place, so App-instance state is its session memory (resets on reload). (The overview's
  // Grid/List mode + grid density are PERSISTED prefs owned in view-prefs, not transients.) ---
  const overviewScrollTops = new Map<string, number>();
  let ovScrollInitial = $state(0); // the offset handed DOWN to restore on enter (set only by restoreOverviewScroll)
  let ovScrollSlug = ""; // the exhibit the CURRENT overview grid belongs to — the map key for its scroll writes
  let gallerySearch = $state("");
  let libraryLack = $state<Lack | "all">("all");
  let imported = $state.raw<Imported | null>(null);
  let libraryPlace = $state.raw<LibraryPlace>(); // where the library page was left, and by which exhibit
  // The overview's search, sort and filter last from the overview to an item and back, no longer: a filter that the
  // author has forgotten makes media look lost. Opening an exhibit and adding media both show all of it.
  let overviewSearch = $state("");
  let overviewSort = $state<OverviewSortMode>("reading");
  let overviewLack = $state<Lack | "all">("all");
  let itemLeft = $state<string>(); // the item in the editor, when Back leads to the overview
  // The same for the page of all notes, for as long as the exhibit is open.
  const newNotesLook = (): NotesLook => ({ search: "", reading: "", itemId: "", order: "newest", top: 0, opened: null });
  let notesLook = $state(newNotesLook());
  let itemFrom = $state<"Items" | "Notes" | "Exhibits">("Items"); // the page that led to the item in the editor
  function showAllMedia() { overviewSearch = ""; overviewSort = "reading"; overviewLack = "all"; }
  // Lazy deep-zoom canvas (OpenSeadragon + Annotorious — the largest dep). Loaded the moment the user
  // enters an exhibit (overview or editor), so it's warm by the time an object opens, while staying OUT
  // of the startup bundle (the library landing parses less JS). The editor's existing "Loading…" branch
  // covers the brief first-open gap. Loaded once, then cached.
  const CanvasLazy = lazyComponent(() => import("./editor-canvas.js"));
  // What only the editor draws. Fetched when an exhibit opens, and after the start, so that an item does not wait.
  const EditorParts = lazyPart(() => import("./editor-parts.js"));
  $effect(() => { if (vs.view !== "library") { CanvasLazy.preload(); EditorParts.preload(); } });
  // Lazy heavy editors, loaded only on the (rare) paths that use them — out of the startup bundle.
  const AvEditorLazy = lazyComponent(() => import("./AvEditor.svelte"));
  const NarrativePageLazy = lazyComponent(() => import("./NarrativePage.svelte"));
  const NotesPageLazy = lazyComponent(() => import("./NotesPage.svelte"));
  const AboutPageLazy = lazyComponent(() => import("./AboutPage.svelte"));
  // The Publish surface loads alongside the publish flows (ensurePub) — it only renders under {#if pub}.
  // ONE component now (Archie-1921 — PublishDialog + the Publish wizard merged into one scrimmed surface).
  /** How a publish or an export ended after its window was closed. */
  let publishEnded = $state<{ message: string; ok: boolean } | null>(null);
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
  // byte-identically to the pre-revlog build. A section with
  // plural heads cannot be edited (NarrativePage conflictedIds) until the Review window settles it (review-cases.ts).
  const STRUCTURE_REVLOG = structureRevlogEnabled();
  const structure = createStructureSession({
    author: () => author,
    openStructDir: openExhibitStructureDir,
    enqueue: enqueueSave,
    isTemplate,
  });
  const flushAuthoring = createAuthoringFlush(save, (slug) => structure.flush(slug), () => vs.currentSlug, async () => (!lib.unsaved && saveStatus.unstored === null) || lib.persist()); // each store of it calls the bound copy behind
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
    if (!STRUCTURE_REVLOG || vs.view === "library" || moves.running || joinRuns) return; // during a move the log can still have the old links
    const ex = vs.currentExhibit;
    if (!ex) return;
    void structure.ensureLoaded(ex.slug, ex.id, ex.sections ?? [], { from: ex.sectionsFrom }).then((isEdit) => settleSections(ex.slug, ex.sections ?? [], isEdit));
  });
  /** The history is there. When the browser died before library.json had the last edit, the page shows that edit now. `seen`:
   *  the sections that the history was compared with; an edit since then is newer than both. `isEdit`: the history got words that a saved copy can lack. */
  function settleSections(slug: string, seen: Section[], isEdit: boolean) {
    const ex = lib.meta.exhibits.find((e) => e.slug === slug), snapshot = structure.snapshot(slug);
    if (!ex || !snapshot || tabReadOnly || moves.running || joinRuns || String(ex.sectionsFrom) === String(snapshot.sectionsFrom) || !sameSections(ex.sections ?? [], seen)) return;
    if (sameSections(seen, snapshot.sections)) lib.markSections(slug, snapshot.sectionsFrom, isEdit);
    else if (ex.sectionsFrom) lib.patchExhibit(slug, snapshot);
  }
  // Flag-ON commit hook (called from setSections/confirmClear AFTER today's patch): reconcile the
  // array into the log; when the log's projection disagrees with the array (a gated conflict kept a
  // row, an un-delete restored content), re-snapshot the PROJECTION into library.json — the log is
  // the source when the flag is on, library.json its snapshot.
  function applyStructure(slug: string, sections: Section[]) {
    const ex = lib.meta.exhibits.find((e) => e.slug === slug);
    if (!ex) return;
    const ws = structure.apply(slug, ex.id, sections);
    const snapshot = ws && structure.snapshot(slug); // both in one step, or the mark is not true
    if (snapshot) lib.patchExhibit(slug, snapshot);
    else if (ws && JSON.stringify(ws.sections) !== JSON.stringify(sections)) lib.patchExhibit(slug, { sections: ws.sections });
  }

  // --- Library binding (invention #3, CONTEXT three-configs persistence): WHERE this Library's canonical
  // bytes live. unbound = OPFS-only (this browser); folder = Chromium FSA autosave-in-place; file = a
  // .archie.zip on disk (Save downloads it). Capability picks folder-vs-file; the user sees only "where". ---
  // Binding state machine lives in the binding store now (worklist 0.3 cut 1 — binding-store.svelte.ts);
  // `bnd` is created below the publish primitives it depends on. The App keeps only zip-open chrome.
  let collabNote = $state<string | null>(null); // what the file has that was just opened
  // Cross-tab single-writer (Issue 22 / ledgers/TABS.md): the first tab to open this working library holds
  // the Web Lock and may save; a second tab is read-only (the save-queue gate refuses its writes) until it
  // takes over. claimed + wired to the queue gate in onMount.
  const writerLock = createWriterLock(WORKING_STORE_ID, {
    onPromoted: () => void restartIfIdle(),
    onDemoted: () => {
      typed.commit();
      vs.creating = placingPendingId = null; // the tool leaves the hand, and what would still write closes
      cmdkOpen = readingsOpen = false; reviewing = null;
      sess.parkUnstored(); // notes from the last moments of writing; the next start stores them
      lib.parkUnsaved(); // and sections, names and the like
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
  let importThere = $state<string | null>(null); // the import that a take-over would stop: said first, so the second click does it
  const seeImports = async () => { importThere = await import("./stopped-imports.js").then((m) => m.importElsewhere()).catch(() => null); };
  $effect(() => { if (importThere) { const looks = setInterval(seeImports, 2000); return () => clearInterval(looks); } });
  async function takeOverEditing() {
    if (!importThere && !writerLock.promoted) { await seeImports(); if (importThere) return; }
    await reloadAfter(async () => { prepareToWrite("asked"); return null; });
  }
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
    if (problem === null) { prepareToWrite("promoted"); restart(); }
  }
  // The gate comes first: until the role is settled, and in a reader tab, the store refuses every write.
  setWriterGate(() => writerLock.canWrite);
  setWriterOtherName(() => writerLock.otherName); // Archie-198c: names the writer in the refusal message
  let takeOver: string | null = null;
  try { takeOver = sessionStorage.getItem(TAKE_OVER_KEY); sessionStorage.removeItem(TAKE_OVER_KEY); } catch { /* storage denied */ }
  tabIsOpen();
  const roleSettled = findStore().then((here) => { storesHere = here; return writerLock.claim({ steal: takeOver !== null, alone: !here }); }); // asked now, answered while the page mounts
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
  let wantsToWrite = $state(false); // here, in a tab that can only read
  /** Every act of the item page that writes asks this first. In a tab that can only read the answer is no, and the band
   *  at the top then says how to write here. `typing`: the act was a key. The focus stays, because the next key, a
   *  space, would press the button. */
  function mayWrite(typing = false): boolean {
    if (canWriteNow) return true;
    wantsToWrite = true;
    if (!typing) focusOn("[data-take-over]");
    return false;
  }
  /** Run an act that a read-only tab refuses. Its controls are disabled there, but another tab can take over
   *  while a dialog is open: then say why nothing happened. */
  function unlessReadOnly(act: Promise<unknown>): void {
    void act.catch((e: unknown) => {
      if (!(e instanceof ReadOnlyTabError)) throw e;
      messages.say(LIBRARY, { message: e.message, ok: false });
    });
  }
  let takeZip: (file: File) => Promise<unknown> = openZipFile; // what the picker below is open for
  let zipInputEl = $state<HTMLInputElement | null>(null); // hidden picker for "Open a library file…"

  // Until the start is done, the startup screen stays in place of the app. The library in memory is still the
  // built-in one, and the start chooses the first screen last, so whatever a person did before then would be lost.
  let started = $state(false);
  // Why the library was not opened. The start then ends here, and the startup screen says so: a "New exhibit"
  // pressed in the app would store the built-in library over the one that was refused.
  let startupFailure = $state.raw<string | DamagedList | StoppedJoin | null>(null);
  const StoppedJoinLazy = lazyComponent(() => import("./StoppedJoin.svelte"));
  const StartupFailureLazy = lazyComponent(() => import("./StartupFailure.svelte"));
  // Some private windows have no storage at all. Archie works there, in memory, and keeps nothing.
  let storesHere = $state(true);
  let lost = $state.raw(null as LostLibrary | null); // the store that had it is empty now
  const LostLibraryLazy = lazyComponent(() => import("./LostLibrary.svelte"));
  $effect(() => {
    if (!started || !writerLock.canWrite) return;
    const hasOwn = exportableExhibits.length > 0;
    noteLibrary(hasOwn);
    if (hasOwn) lost = null;
  });
  // Only the desktop app needs a list of what the library let go (dropped-media.ts).
  let itemsNoted = $state.raw<typeof import("./unused-media.js") | null>(null);
  $effect(() => { if (started && isTauri() && writerLock.canWrite) void import("./unused-media.js").then((m) => { itemsNoted = m; }).catch((e: unknown) => console.warn("[store] no unused media are offered in this visit", e)); });
  $effect(() => { const { meta } = lib, m = itemsNoted; untrack(() => m?.noteItems(meta)); });
  const NothingKeptLazy = lazyComponent(() => import("./NothingKept.svelte"));
  /** The page may be closing: park what is not stored. A closing page does not take the focus from a field, so
   *  ask for its text first. */
  function parkPending() {
    if (!writerLock.canWrite) return;
    typed.commit();
    sess.parkPending();
    lib.parkUnsaved();
  }
  /** View > Viewer in the desktop app (src-tauri/src/lib.rs). That page reads the store once, so what is typed is stored
   *  first, and not only parked. A disk that does not answer keeps nobody here: what is not stored is parked. */
  async function openViewer(address: string) {
    await storeNow();
    location.replace(address);
  }
  async function storeNow() {
    parkPending(); // for a disk that does not answer
    await Promise.race([storeForCopy().catch(() => {}), new Promise((done) => setTimeout(done, 3000))]);
  }
  /** The window of the desktop app is about to close. Its web view sends no event of its own then, so the app does, and
   *  waits for the answer (src-tauri/src/lib.rs). */
  async function closeWindow() {
    await storeNow();
    await (await import("@tauri-apps/api/core")).invoke("close_now");
  }
  /** Once the first page is idle, fetch what was left out of it, so that it is here if the connection goes. */
  function fetchAhead() {
    const fetch = () => { CanvasLazy.preload(); EditorParts.preload(); void import("./library-tree.js").catch(() => {}); void import("./cmdk-entry.js").catch(() => {}); void import("./last-list.js").then((m) => m.keepLastList()).catch(() => {}); };
    if ("requestIdleCallback" in window) requestIdleCallback(fetch, { timeout: 5000 });
    else setTimeout(fetch, 1000);
  }
  /** What a start leaves for later, so that the first screen does not wait for it or fail with it. */
  function tendStoredLibrary() {
    if (writerLock.canWrite) void import("./storing.js").then((m) => Promise.all([m.clearStopped(() => lib.meta), isTauri() && m.removeHalfCopies()])).catch((e: unknown) => console.warn("[store] the files of an act that stopped stay for the next start", e));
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
    const stoppedActs: EndedMove[] = [];
    startupFailure = await bootLibrary({
      moved: (end) => { stoppedActs.push(end); },
      examples: EXAMPLES,
      install: (meta) => lib.setMeta(meta), // set-only: persist stays conditional
      persist: () => lib.persist(),
    }).catch((e: unknown) => {
      console.error("[store] the library could not be opened", e);
      return isFull(e) ? NO_SPACE : "Archie couldn't open your library. Reload to try again.";
    });
    if (startupFailure !== null) {
      writerLock.release(); // no session, and no role: nothing writes over a store that could not be read
      return;
    }
    if (writerLock.canWrite) lost = lostLibrary();
    // Restore recents + the active-binding DESCRIPTOR so the chip shows continuity ("bound to X");
    // the folder handle's permission re-grants lazily on the next write (binding store boot).
    bnd.boot();
    for (const end of stoppedActs) tellFolder(bnd, end);
    if (stoppedActs.length > 0) signalLibraryChanged();
    // Park first: a tab without the lock parks nothing. A hidden page can be discarded with no further
    // event, so hiding parks too. Leaving the window parks for a tab in another window: it can take over and
    // read the store before this tab hears of it.
    window.addEventListener("beforeunload", parkPending);
    window.addEventListener("blur", parkPending);
    window.addEventListener("archie:viewer", (e) => { e.preventDefault(); void openViewer((e as CustomEvent<string>).detail); });
    window.addEventListener("archie:close", (e) => { e.preventDefault(); void closeWindow(); });
    document.addEventListener("visibilitychange", () => { if (document.hidden) parkPending(); void restartIfIdle(); });
    // Give the role up only when the page really goes. A page that the browser kept and shows again has an
    // old copy and no role, so it starts again.
    // Park here too, before the role goes: Safari on a phone has no `beforeunload` (MDN).
    window.addEventListener("pagehide", () => { parkPending(); writerLock.release(); });
    window.addEventListener("pageshow", (e) => { if (e.persisted) restart(); });
    // Notes the last page parked while it closed go back into the store before anything reads it. Only the
    // writer tab may do that; a reader leaves them parked.
    if (writerLock.canWrite) for (const { slug, objects } of lib.meta.exhibits) {
      if (isTemplate(slug) || !hasParkedNotes(slug)) continue;
      await enqueueSave(`ann:${slug}`, "Notes", async () => {
        const dir = await openExhibitAnnotationsDir(slug);
        if (dir) await restoreParkedNotes(slug, dir, () => author, BASE, objects);
      });
      bnd.markExhibitDirty(slug); // a bound folder does not have them either
    }
    // After the notes above, and after a stopped move: a turn needs every note, at its address of now.
    if (writerLock.canWrite) {
      const { changed, stuck } = await turns.finish();
      for (const slug of changed) bnd.markExhibitDirty(slug);
      if (stuck) { startupFailure = TURN_STUCK; writerLock.release(); return; }
    }
    // Only a file waits for the person: a linked folder follows by itself, and a library without either never had more than
    // this browser. Only for a change of this visit: who left with the older ones has answered already. And not for one that is
    // in a copy of the whole library: who sends those has the work twice, and learns to press Leave without reading.
    const edits = bnd.edits;
    if (!isTauri()) askBeforeClose(() => writerLock.canWrite && bnd.binding.kind === "file" && (typing.words !== null || lib.unsaved || (sess.dirty && !isTemplate(vs.currentSlug)) || (bnd.dirty && bnd.edits > Math.max(edits, bnd.copied))));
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
    window.addEventListener("popstate", () => { if (!steps.arrived()) onLocationChange(); });
    window.addEventListener("hashchange", onLocationChange);
    navReady = true;
    const addressed = parsePlace(location.hash);
    if (!isTauri() && addressed.kind === "library" && savedLastPlace.kind !== "library" && !isTemplate(savedLastPlace.slug)) lastPlace = savedLastPlace;
    try { await applyPlace(isTauri() ? savedLastPlace : addressed, "replace"); }
    finally { started = true; tendStoredLibrary(); }
    if (writerLock.canWrite) void import("./stopped-imports.js").then(async (m) => {
      const { exhibits } = lib.meta; // as they were stored
      const stopped = await m.tellStoppedImports(exhibits, (slug, message) => messages.say(slug, { message, ok: false }), takeOver === "asked");
      if (!stopped || imported) return;
      rememberImport(exhibits, stopped.slugs);
      imported = vs.view !== "library" ? { ...stopped, slugs: [] } : stopped; // no Undo for exhibits that are open to write in
    }).catch((e: unknown) => console.warn("[store] nobody was told of an import that stopped", e));
    fetchAhead();
    if (takeOver === "promoted" && writerLock.canWrite) fallbackNotice ??= PROMOTED_NOTICE;
    void bnd.autosaveToFolder(); // edits that the last page stored and did not mirror
  });

  // The exhibit that will replace the library screen, or an item, when its files are read. Until then the library can still
  // be seen, but not used: a dialog opened there would vanish, half filled in, when the exhibit arrives.
  let opening = $state<{ slug: string; title: string } | null>(null);
  // Open an exhibit: load its per-exhibit annotation log (seed the sample if empty) and land on its
  // Overview. Wrapped in suspend/resume so this multi-step async transition pushes ONE history entry — the
  // settled landing place — not the intermediate cursor mutations (see syncUrl).
  // `land` = which of its pages opens. In here, so that no other page is drawn first: that one would take the
  // focus from an author who is typing already.
  // False: the author went elsewhere while the exhibit was read, so it does not land.
  async function openExhibit(slug: string, land = () => enterOverview(slug)): Promise<boolean> {
    suspendSync();
    try {
    const prevSlug = vs.currentSlug;
    const ex = lib.meta.exhibits.find((e) => e.slug === slug);
    // From an item too: until the notes are here, the editor would show the first picture of this exhibit and no notes.
    if (vs.view === "library" || (vs.view === "editor" && prevSlug !== slug)) opening = { slug, title: ex?.title ?? slug };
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
    notesLook = newNotesLook();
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
    exhibitActs.clear();
    vs.sectionId = null;
    // The SESSION swap is now one ATOMIC transition (fix #3): exhibit-session.open flushes the OUTGOING
    // exhibit, resolves THIS exhibit's thumbs, then loads/seeds + installs session/annDir/storeReady in a
    // single synchronous batch — no subscriber ever sees a half-opened exhibit (the old inline version
    // interleaved 7 mutations across 2 awaits). Thumb resolution stays App-owned (the `assets` store),
    // injected into the transition so it lands inside the same atomic open. The current object's MASTER is
    // minted separately, on `current` change (the $effect below) — masters-on-demand, Phase 1.2.
    const from = vs.view, address = committedUrl; // both: while an exhibit opens from the library, Back changes only the address
    const opened = await sess.open(prevSlug, {
      slug,
      objects: ex?.objects ?? [],
      resolveAssets: () => assets.resolveThumbs(slug, ex?.objects ?? []), // OPFS /assets → thumb blob: URLs
    });
    if (!opened || vs.view !== from || committedUrl !== address) return false;
    // ADR-0024 #2: Overview is MANDATORY. Every exhibit — one object, many, or empty — lands on its
    // Overview; the old single-object skip (→ editor) is removed, so the same click always reaches the
    // same screen and the editor is always one explicit step deeper. Single-object exhibits still need
    // the overview's narrative strip, details, and add-media surface — the skip stranded those.
    if (vs.view === "library") libraryPlace = { top: window.scrollY, slug };
    land();
    return true;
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
    itemLeft = vs.view === "editor" && vs.currentSlug === slug ? vs.currentObjectId : undefined;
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
  function openObject(objId: string) { editingObjectId = null; itemFrom = "Items"; vs.switchObject(objId); vs.view = "editor"; }
  function openNarrative(sectionId: string | null = null) { editingObjectId = null; clearSel(); vs.sectionId = sectionId; vs.view = "narrative"; }
  // The view moves first: that is what hands over the text that is being typed (view-state's onLeave).
  function openNotes() { editingObjectId = null; clearSel(); vs.view = "notes"; closeNote(); }
  function openAbout() { editingObjectId = null; clearSel(); vs.view = "about"; closeNote(); }
  /** From the page of all notes to one of them, on its item. What hides it there gives way. */
  function openNote(id: string) {
    const note = model.exhibitNotes.find((r) => r.logicalId === id);
    const item = note && vs.OBJECTS.find((o) => vs.canvasIdOf(o.id) === srcOf(note.target));
    if (!item) return;
    openObject(item.id);
    itemFrom = "Notes";
    showNote(note);
  }
  function showNote(note: AnnotationRecord) {
    unhide(note);
    void writeNote(note.logicalId);
  }
  function unhide(note: AnnotationRecord) {
    if (!rdg.noteVisible(note)) rdg.toggle(note.reading ?? "base");
    model.editorFilter = "all";
  }
  // Library-Gallery wall click-through (Phase 3.2): open an object in ITS exhibit's editor. ALWAYS
  // openExhibit first — `currentSlug` is a cursor, NOT a "this exhibit is loaded" flag: after
  // backToLibrary (assets.revokeAll emptied the thumbs) or at boot/post-replace, currentSlug can name a
  // slug whose SESSION isn't installed, so a same-slug shortcut would open an editor with blank rails.
  // The card path already re-opens same-slug via openExhibit — pay the same (cheap) cost.
  async function openObjectInExhibit(slug: string, objId: string, noteId?: string) {
    const opened = await openExhibit(slug, () => { // straight to the item: Back takes one step to the wall
      if (libraryPlace) libraryPlace = { ...libraryPlace, objectId: objId };
      openObject(objId);
      itemFrom = "Exhibits";
      const note = noteId && model.exhibitNotes.find((r) => r.logicalId === noteId);
      if (note) showNote(note);
    });
    if (opened && noteId && vs.selected === noteId) void writeNote(noteId); // its form comes when the exhibit is open, and gets the keyboard
  }
  async function backToOverview() { editingObjectId = null; await save(); enterOverview(vs.currentSlug); }
  /** From an item to the page that led to it. */
  async function leaveItem() {
    if (itemFrom === "Exhibits") return backToLibrary();
    if (itemFrom === "Items") return backToOverview();
    await save();
    openNotes();
  }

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

  /** What was removed or changed since this exhibit opened. Later edits do not cancel an act: `putBack` finds its
   *  place among what is there now. Cleared when an exhibit opens. */
  function offerUndo(act: Act, later?: Promise<void>) {
    if (later) void later.then(goOn);
    else goOn(); // an older success is not about this act
    libraryActs.passed(later);
    exhibitActs.offer(act, later);
  }
  /** An act that is seen where it is done. */
  function offerSilently(act: Act) {
    const later = details.pressEnd();
    libraryActs.passed(later);
    exhibitActs.offerSilently(act, later);
  }
  function offerInLibrary(act: Act, later?: Promise<void>) {
    exhibitActs.passed(later);
    libraryActs.offer(act, later);
  }
  /** The author did something that has no line of its own, so a line about an older act ends. */
  function acted() {
    const later = details.pressEnd();
    exhibitActs.passed(later);
    libraryActs.passed(later);
  }
  /** For acts of the exhibit that is open now. One can come late: the text of a field is stored on the way out, when
   *  the next exhibit has taken over already, and that one must not offer it. */
  function offerUndoHere(): (act: Act, later?: Promise<void>) => void {
    const slug = vs.currentSlug, turn = libraryTurn;
    return (act, later) => { if (vs.currentSlug === slug && libraryTurn === turn) offerUndo(act, later); };
  }
  function undoAct() {
    const id = exhibitActs.deletedNote;
    if (!id) return void exhibitActs.undo().then(followHistory);
    undoNewest();
    if (vs.view !== "editor") return;
    vs.selected = id;
    focusOn(noteRow(id));
  }
  /** Move the keyboard, once the screen shows the change: to the first of these that can be seen. */
  function focusOn(selector: string) {
    void tick().then(() => [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.checkVisibility())?.focus());
  }
  /** The button that removed the thing is often gone with it. Here, and not where the line is drawn: the next
   *  view draws the line again, and must not take the keyboard. */
  const focusUndo = () => focusOn("[data-undo]");
  /** The page that is here now starts again, as after a way to another page (page-heading.ts). */
  const focusHeading = () => focusOn("h1[tabindex]");

  /** Take items out with their notes, as one stored change. `back` puts all of it back. */
  function takeOut(ids: ReadonlySet<string>) {
    const slug = vs.currentSlug, before = vs.OBJECTS, gone = before.filter((o) => ids.has(o.id)), notes = gone.flatMap((o) => liveNoteIdsOn(o.id));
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
    const back = () => {
      void lib.setObjects(slug, putBack(vs.OBJECTS, before, ids));
      restoreNotes();
    };
    return { gone, notes: notes.length, stored, back };
  }
  /** Remove items with their notes: one stored change, and one Undo for all of it. False = refused. */
  async function removeItems(ids: ReadonlySet<string>, refusalSubject: string): Promise<boolean> {
    if (!vs.OBJECTS.some((o) => ids.has(o.id))) return true;
    const blocking = conflictsBlockingRemoval([...ids]);
    if (blocking.length > 0) { refuseForConflicts(blocking, refusalSubject); return false; }
    const { gone, notes, stored, back } = takeOut(ids);
    offerUndo({
      message: () => removedItemsMessage(gone.map((o) => o.label), notes),
      undo: () => {
        back();
        const first = gone[0]!.id;
        if (vs.view === "editor") vs.switchObject(first);
        focusOn(`[data-plate-id="${CSS.escape(first)}"], [data-obj-id="${CSS.escape(first)}"]`);
      },
    });
    focusUndo();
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
  async function removeExhibitsById(slugs: string[]) {
    let listStored = false;
    const putLogsBack = await teardownAndRemoveExhibits(
      {
        keepLogs: async (slug) => {
          if (slug === sess.openSlug) { await sess.save(slug); sess.parkUnstored(); } // a save that failed leaves notes
          await structure.flush(slug).catch(() => {}); // the exhibit's own `sections` hold what could not be stored
          const waiting = (await holdSaves(["pending-notes"], loadPendingNotes))[slug] ?? [];
          const putLogsBack = await keepExhibitLogs(slug);
          return async () => {
            await putLogsBack();
            if (waiting.length > 0 && !(await persistPending(slug, waiting))) throw new Error("The notes that wait for a place are not stored");
          };
        },
        currentSlug: sess.openSlug ?? vs.currentSlug,
        forgetCurrentSession: () => sess.forgetCurrent(),
        forgetStructure: (slug) => { structure.forget(slug); forgetFailedSaves(slug); },
        clearStructure: clearExhibitStructure,
        clearAnnotations: async (slug) => { await clearExhibitAnnotations(slug); await persistPending(slug, []); },
        removeMeta: async (ss) => { listStored = await lib.removeExhibits(ss); },
        revokeAssets: () => assets.revokeAll(),
      },
      slugs,
    );
    for (const slug of slugs) messages.forget(slug); // or a new exhibit of the same name inherits them
    return { putLogsBack, listStored };
  }

  let deletingSlugs = $state<string[]>([]); // the exhibits that the open question is about
  const nameOf = $derived(exhibitNames(lib.meta.exhibits));
  const deleting = $derived(lib.meta.exhibits.filter((e) => deletingSlugs.includes(e.slug)));
  /** What was deleted or changed in the library since it was opened. Only in memory, so a reload ends it. */
  const libraryActs = createUndoLine(() => canWriteNow);
  $effect(() => { if (vs.view !== "library" && libraryActs.tells) libraryActs.dismiss(); }); // what an Undo did is no news when the author comes back
  async function takeImportBack(slugs: string[]) {
    const stay = await undoImport(slugs, {
      exhibits: () => lib.meta.exhibits,
      openExhibit: () => sess.openSlug ?? null,
      remove: async (gone) => (await removeExhibitsById(gone)).listStored,
    });
    if (stay.length > 0) messages.say(LIBRARY, { message: stayMessage(stay), ok: false });
  }
  /** What the import made is what an Undo may take. */
  async function remembered<T extends { createdSlugs: string[] }>(run: Promise<T>): Promise<T> {
    const outcome = await run;
    acted();
    rememberImport(lib.meta.exhibits, outcome.createdSlugs);
    return outcome;
  }
  async function deleteExhibits(slugs: string[]) {
    const before = lib.meta.exhibits;
    const { putLogsBack } = await removeExhibitsById(slugs);
    vs.view = "library";
    const gone = before.filter((e) => putLogsBack.has(e.slug));
    // An exhibit made since then can have the address of a deleted one. That one has no way back any more.
    const undoable = () => gone.filter((e) => !lib.meta.exhibits.some((now) => now.slug === e.slug));
    offerInLibrary({
      message: () => (undoable().length > 0 ? deletedExhibitsMessage(undoable()) : null),
      undo: async () => {
        const back = undoable();
        // The logs first. A page that closes in between leaves logs without an exhibit, never the reverse.
        const stored = await enqueueSave("undo-delete", "The deleted exhibits", async () => {
          await Promise.all(back.map(({ slug }) => putLogsBack.get(slug)!()));
        }, { told: true });
        if (!stored) {
          messages.say(LIBRARY, { message: "Couldn't bring that back, because it couldn't be stored. Free some space on this device, then choose Undo again.", ok: false });
          return false;
        }
        void lib.restoreExhibits(putBack(lib.meta.exhibits, before, new Set(back.map((e) => e.id))), back.map((e) => e.slug));
        focusOn(`[data-exhibit="${CSS.escape(back[0]!.slug)}"]`);
        return true;
      },
    });
    focusUndo();
  }
  // The leading published surface is a pure function of sections.length (ADR-0016): the first section makes the
  // exhibit open with the narrative, and without sections it opens with the grid. The empty narrative page says so
  // before the first one, and the last one says it in its removal message.
  let previewing = $state<{ slug: string | null } | null>(null); // what the Preview dialog opens at: an exhibit, or the library's front page
  /** A copy is made from stored data, so an edit still inside its save delay is stored first. A read-only tab
   *  stores nothing, and what the other tab stored is what it can preview and copy. */
  async function storeForCopy() {
    if (!tabReadOnly) await flushAuthoring();
  }
  async function currentPreviewTree(first: string | null) {
    await storeForCopy();
    return (await ensurePub()).previewTree(first);
  }
  // Persist the authored narrative spine (the narrative page) → ExhibitMeta.sections → publishes as
  // IIIF Ranges (buildFullLibrary → toRanges). Library STRUCTURE persists ungated (sections aren't notes).
  function setSections(sections: Section[]) {
    acted();
    lib.patchExhibit(vs.currentSlug, { sections });
    // Flag-ON (Archie-42f3): the committed array ALSO reconciles into the structure rev-log (the
    // appends are the source; the patch above is its snapshot). Inert when the flag is off.
    if (STRUCTURE_REVLOG) applyStructure(vs.currentSlug, sections);
  }
  let libraryTurn = $state(0); // one more each time another library takes the place of this one
  /** What the narrative page of one exhibit works on. An edit can come late: an Undo outlives the page, and a
   *  browser can still send events for a field that goes. By then the cursor can be on another exhibit with the same
   *  section ids (a copy), so an edit is for the exhibit and the library that it was made in, or for none. */
  const sectionStoreOf = (slug: string, turn: number): SectionEditsDeps => {
    const isOpen = () => vs.currentSlug === slug && libraryTurn === turn;
    return {
      sections: () => (isOpen() && vs.currentExhibit?.sections) || [],
      objects: () => (isOpen() ? vs.OBJECTS : []),
      write: (sections) => { if (isOpen()) setSections(sections); },
      offerUndo: (act, how) => {
        if (!isOpen()) return;
        if (how === "silent") offerSilently(act);
        else offerUndo(act, how && details.pressEnd());
        if (!how) focusUndo(); // the button that was pressed is often gone
      },
      show: (id) => { if (vs.view === "narrative") { vs.sectionId = null; void tick().then(() => { vs.sectionId = id; }); } },
    };
  };
  /** What the page of all notes works on. An Undo outlives the page, and then there is no row to show. */
  const noteStore: NoteActsDeps = {
    wire: { notes: () => undoWire.notes(), changeNotes: (ids, change) => undoWire.changeNotes(ids, change), removeNotes: (ids) => undoWire.removeNotes(ids) },
    offerUndo: (act) => offerUndo(act),
    show: (id) => { if (vs.view === "notes") void tick().then(() => (document.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(id)}"]`) ?? document.querySelector<HTMLElement>("[data-notes-rest]") ?? document.querySelector<HTMLElement>("main input[type=search]"))?.focus()); },
  };
  // The narrative shows one item at a time: the one of the section at work. Everything that serves the item in
  // view (its master image, its notes) follows the object cursor, so that is what moves.
  const narrativeObjectId = $derived.by(() => {
    if (vs.view !== "narrative") return undefined;
    const all = vs.currentExhibit?.sections ?? [];
    const id = (all.find((x) => x.id === vs.sectionId) ?? all[0])?.objectId ?? vs.OBJECTS[0]?.id;
    return vs.OBJECTS.some((o) => o.id === id) ? id : undefined; // a section can outlive its item
  });
  $effect(() => { const id = narrativeObjectId; if (id) untrack(() => vs.switchObject(id)); });

  /** All that is written to the history goes through here: Back closes a window first (back-step.ts). */
  const steps = createBackSteps({ history, address: () => location.hash, layers: layers.count, closeTop: layers.closeTop });
  layers.watch(steps.changed);
  // STATE → URL. Runs after any SETTLED place change and pushes a NEW history entry (ADR-0024 #3 — including
  // filmstrip object switches, which flow through currentObjectId). From section to section of one narrative it
  // REPLACES the entry, as the viewer does: an author who scrolls does not go anywhere, and Back leaves the page. Suspended during multi-step transitions
  // and history replay; a hash-only URL keeps the /studio/ pathname, so this is base-path/static-host safe.
  function syncUrl() {
    if (!navReady || navSyncSuspendCount > 0) return;
    const url = serializePlace(vs.currentPlace);
    if (url === committedUrl) return;
    const from = committedUrl === null ? null : parsePlace(committedUrl);
    committedUrl = url;
    rememberLastPlace(url);
    if (vs.view === "narrative" && from?.kind === "narrative" && from.slug === vs.currentSlug) {
      steps.commit(url, "replace");
      return;
    }
    steps.commit(url, "push");
    fallbackNotice = null; // any successful (push) navigation clears a stale degrade notice (N2)
  }
  $effect(() => { void vs.currentPlace; syncUrl(); });
  // The tab says which page is open, as the reader's does.
  $effect(() => {
    const page = { editor: opening ? "" : vs.current?.label, notes: "Notes", narrative: "Narrative", about: "About", overview: "", library: "" }[vs.view];
    document.title = [page, vs.view === "library" ? lib.meta.title || UNNAMED_LIBRARY : vs.currentExhibit?.title, "Archie Studio"].filter(Boolean).join(" — ");
  });
  // For the next start (ADR-0024 #5). The desktop app opens there. A browser offers it on the library page, so there
  // the library itself is no such place.
  function rememberLastPlace(url: string) {
    if (!isTauri() && parsePlace(url).kind === "library") return;
    lastPlace = null;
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
    const now = moves.placeNow(target), res = resolvePlace(now, librarySnapshot(lib.meta.exhibits));
    fallbackNotice = noticeFor(res.missing, res.place);
    // Commit the URL + guard SYNCHRONOUSLY, before the first await (B1). A single back/forward fires
    // popstate AND hashchange back-to-back; the second handler runs after this function's synchronous
    // prefix (JS is single-threaded, and gotoPlace's await is below). If committedUrl were only updated
    // after that await, the second event would see a stale guard and start a CONCURRENT applyPlace
    // (double backToLibrary/save/revoke, a second openExhibit flushing mid-open). Updating it here — and
    // doing the history op here — closes that window before we ever yield.
    const url = serializePlace(res.place);
    committedUrl = url;
    rememberLastPlace(url);
    const mode = history_ === "silent" && (res.degraded || now !== target) ? "replace" : history_;
    if (mode !== "silent") steps.commit(url, mode);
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
    const land = () => {
      if (place.kind === "overview") enterOverview(place.slug);
      else if (place.kind === "notes") openNotes();
      else if (place.kind === "about") openAbout();
      else if (place.kind === "narrative") openNarrative(place.sectionId ?? null);
      else if (place.kind === "editor") openObject(place.objectId); // switchObject + view = editor
      else place satisfies never;
    };
    if (vs.view === "library" || vs.currentSlug !== place.slug || sess.openSlug === null) await openExhibit(place.slug, land); // null: a move forgot it
    else land();
  }
  // The fallback strip copy (ADR-0024 #4): one plain sentence naming what wasn't found (WWWWH-first).
  function noticeFor(m: Missing | null, place: Place): string | null {
    if (!m) return null;
    if (m.kind === "exhibit") return `That exhibit (“${m.slug}”) isn’t in this library anymore, so this is your library.`;
    const title = lib.meta.exhibits.find((e) => e.slug === m.slug)?.title ?? m.slug;
    if (m.kind === "section") return `That section isn’t in “${title}” anymore, so this is ${place.kind === "narrative" ? "the narrative" : "the exhibit"}.`;
    return `That item isn’t in “${title}” anymore, so this is the exhibit.`;
  }
  // Back/forward AND a manually-typed hash both land here (popstate + hashchange). The committedUrl guard
  // dedupes the two events browsers fire together and ignores echoes of the place we already show.
  function onLocationChange() {
    const place = parsePlace(location.hash);
    if (serializePlace(place) === committedUrl || moves.running || joinRuns) return; // the end of a move reads the address
    goOn();
    previewing = null; pub?.close(); // they were opened over the screen that Back leaves
    void applyPlace(place, "silent");
  }

  // --- The panel at the right: what is written about the item in view (ItemPanel). A note opens in its own row there,
  // whether it is chosen in the list or at its mark. ---
  // Its width: a px OVERRIDE of the CSS default (null ⇒ default), persisted via view-prefs (Archie-c7ef). Local $state
  // mirrors the pref so ResizeDivider can bind it; oncommit writes back.
  let inspectorWidth = $state<number | null>(viewPrefs.inspectorWidth);
  /** The editor stays above an on-screen keyboard. Loaded with the editor's other parts. */
  function fitScreen(body: HTMLElement) {
    let fit: { destroy(): void } | undefined, gone = false;
    void EditorParts.ready().then(() => { if (!gone) fit = EditorParts.current?.aboveKeyboard(body.parentElement!); });
    return { destroy() { gone = true; fit?.destroy(); body.parentElement?.style.removeProperty("--seen-h"); } };
  }

  // "Done" on the note editor: deselect → the note's row folds again. The cursor
  // takes the typed text as it leaves (view-state's onLeave).
  function closeNote() {
    vs.selected = null;
    vs.editing = null;
  }
  // Reorder the current exhibit's objects to a new id sequence (the overview's drag-reorder). Object array
  // ORDER is the canonical reading order (Grid display order / Narrative sequence; ADR model.ts) — the
  // published projection derives from it, so this is real structure, settable nowhere else in the app.
  function reorderObjects(orderedIds: string[], moved: { id: string; message: string }) {
    const ex = vs.currentExhibit;
    if (!ex) return;
    const byId = new Map(ex.objects.map((o) => [o.id, o]));
    const next: ObjectMeta[] = [];
    for (const id of orderedIds) { const o = byId.get(id); if (o) next.push(o); }
    for (const o of ex.objects) if (!orderedIds.includes(o.id)) next.push(o); // safety: keep any unlisted
    const before = ex.objects, slug = ex.slug;
    lib.patchExhibit(slug, { objects: next });
    offerUndo({
      message: () => (inOrderOf(vs.OBJECTS, before).every((o, i) => o.id === vs.OBJECTS[i]!.id) ? null : moved.message),
      undo: () => {
        lib.patchExhibit(slug, { objects: inOrderOf(vs.OBJECTS, before) });
        focusOn(`[data-plate-id="${CSS.escape(moved.id)}"]`);
      },
    });
  }

  /** The same for the exhibits of the library: their order is what visitors get. */
  function reorderExhibits(ids: string[], moved: { slug: string; message: string }) {
    const before = lib.meta.exhibits.map((e) => ({ id: e.id }));
    lib.orderExhibits(ids);
    const isBack = () => { const now = lib.meta.exhibits; return inOrderOf(now, before).every((e, i) => e === now[i]); };
    if (isBack()) return;
    offerInLibrary({
      message: () => (isBack() ? null : moved.message),
      undo: () => {
        lib.orderExhibits(before.map((e) => e.id));
        focusOn(`[data-exhibit="${CSS.escape(moved.slug)}"]`);
      },
    });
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
    // The copy is taken now and stored after it. What is typed in between would be in the example only, so the page
    // takes nothing until the copy is open.
    typed.commit();
    (document.activeElement as HTMLElement | null)?.blur();
    keeping = document.body.inert = true;
    try {
      const copy = copyOfExample(ex, undoWire.notes(), await takenAddresses(`${ex.slug}-copy`));
      const address = committedUrl, stored = await storeCopy(copy, () => author, lib.addExhibit);
      acted();
      if (stored && committedUrl !== address) return; // Back was pressed: the copy waits in the library
      const from = vs.view;
      suspendSync(); // one step in the history, wherever it ends
      try {
        // Not a template → persists. Back can take the author elsewhere meanwhile: the copy is whole without this.
        await openExhibit(copy.exhibit.slug, { narrative: () => openNarrative(), notes: openNotes, about: openAbout }[from as string]);
      } finally { resumeSync(); syncUrl(); }
      if (!stored && sess.openSlug === copy.exhibit.slug) undoWire.startWith(copy.notes);
    } catch (e) {
      if (!(e instanceof NotStoredError)) throw e;
      window.alert(e.message);
    } finally {
      keeping = document.body.inert = false;
    }
  }
  /** Which addresses like `base` are in use. All places are asked first, so the pick and lib.addExhibit are one step,
   *  and an exhibit that is made at the same moment gets another address. */
  async function takenAddresses(base: string): Promise<(slug: string) => boolean> {
    const [isStored, isInFolder] = await Promise.all([addressesInStore(base), bnd.namesInFolder()]);
    return (slug) => isStored(slug) || isInFolder(slug) || isInUse(lib.meta.exhibits, slug);
  }
  // Create an exhibit in the library and return its slug — WITHOUT navigating into it. The shared core of
  // newExhibit (which then opens it) and the collection-import batch (which must NOT open each of N exhibits:
  // opening 520 editors would thrash sess.open/thumb resolution AND unmount the create dialog that hosts the
  // import's progress/summary, since LibraryHome only renders at `view === "library"`). Archie-cbf6.
  async function createExhibitInLibrary(title: string, content: Partial<ExhibitMeta> = {}, before?: (slug: string) => unknown): Promise<string> {
    const base = addressOfTitle(title), isTaken = await takenAddresses(base);
    // "sample" is RESERVED (Issue 19e): openExhibitAnnotationsDir special-cases that slug to the LEGACY
    // top-level {project}/annotations/ dir (the pre-multi-exhibit SAMPLE_SLUG path), so a user exhibit
    // slugged "sample" would silently alias any legacy data there. Skip it like a taken slug → "sample-2".
    let slug = base, n = 2;
    while (slug === "sample" || isTaken(slug)) slug = `${base}-${n++}`;
    // No `layout` written (ADR-0016): the leading surface is DERIVED from content by resolveLayout
    // (sections → narrative, >1 object → grid, else single). The field is deprecated; Studio never writes it.
    await before?.(slug);
    await lib.addExhibit({ objects: [], ...content, id: `ex-${slug}`, slug, title: title.trim() || "Untitled exhibit" });
    return slug;
  }
  async function newExhibit(title: string) {
    acted();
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
  // `title` (Archie-46bf) is the create dialog's optional editable-title override, forwarded as-is.
  async function newExhibitFromFolder(files: File[], title?: string) {
    goOn();
    await ingest(null, (flows) => flows.newExhibitFromFolder(files, title),
      "Couldn't finish adding that folder. What is already in your library stays there; try the rest again.");
  }
  /** The open that waits for an answer: may that library take the place of this one? */
  let replacing = $state.raw<{ Dialog: typeof import("./ReplaceLibraryDialog.svelte").default; question: ReplaceQuestion; from: { name: string; key?: string }; sameFolder: string | undefined; answer: (replace: boolean) => void; onjoin: (() => void) | undefined } | null>(null);
  async function confirmReplace(incoming: LoadedLibrary, from: { name: string; key?: string; fs: Filesystem }): Promise<boolean> {
    if (!safetyHasRealWork) return true; // only the examples are here, and they come with Archie
    if (incoming.library.exhibits.length === 0) return true; // it is refused next, so there is nothing to ask
    // Only an open needs these. When they do not come, the open fails and says so.
    const [{ default: Dialog }, { replaceQuestion }] = await Promise.all([import("./ReplaceLibraryDialog.svelte"), import("./replace-question.js")]);
    const logs = await loadLogs();
    const exhibits = lib.meta.exhibits.filter((e) => !isTemplate(e.slug)).map((e) => ({ ...e, log: logs[e.id] ?? [] }));
    const question = replaceQuestion({ title: lib.meta.title, exhibits }, incoming, from.name, author);
    const here = bnd.binding.handleKey; // Save first can link another folder while the question is open
    const sameFolder = (await isSameFolder(here, from.key)) ? here : undefined;
    const forVisitors = await isForVisitors(from.fs);
    try {
      return await new Promise<boolean>((answer) => { replacing = { Dialog, question, from, sameFolder, answer, onjoin: forVisitors ? undefined : () => { answer(false); void askJoin(incoming, from); } }; });
    } finally {
      replacing = null;
    }
  }
  let askingTurned = $state.raw<{ Dialog: typeof import("./TurnedPicturesDialog.svelte").default; labels: readonly string[]; notes: number; replaced: boolean; answer: (add: boolean) => void } | null>(null);
  async function confirmTurned(labels: readonly string[], notes: number, replaced: boolean): Promise<boolean> {
    const { default: Dialog } = await import("./TurnedPicturesDialog.svelte");
    try { return await new Promise<boolean>((answer) => { askingTurned = { Dialog, labels, notes, replaced, answer }; }); }
    finally { askingTurned = null; }
  }
  let askingHalf = $state.raw<{ Dialog: typeof import("./HalfFolderDialog.svelte").default; name: string; onanswer: (open: boolean) => void } | null>(null);
  async function confirmHalf(name: string): Promise<boolean> {
    const { default: Dialog } = await import("./HalfFolderDialog.svelte");
    try { return await new Promise<boolean>((onanswer) => { askingHalf = { Dialog, name, onanswer }; }); }
    finally { askingHalf = null; }
  }
  /** The question what changes when that library is added to this one (ADR-0032). */
  let joining = $state.raw<{ Dialog: typeof import("./JoinDialog.svelte").default; join: ReturnType<typeof import("./join-library.svelte.js").createJoin>; incoming: { loaded: LoadedLibrary; fs: Filesystem }; name: string } | null>(null);
  let joinRuns = false;
  async function askJoin(loaded: LoadedLibrary, { name, fs }: { name: string; fs: Filesystem }) {
    const parts = await Promise.all([import("./JoinDialog.svelte"), import("./join-library.svelte.js")]).catch(() => null); // by now the open that asked has ended
    if (!parts) { messages.say(LIBRARY, { message: "A part of Archie did not load. Reload the page, then try again.", ok: false }); return; }
    const join = parts[1].createJoin({
      ...actDeps,
      pause: () => { joinRuns = true; const resume = actDeps.pause(); return () => { joinRuns = false; resume(); }; },
      offer: (act, again) => actDeps.offer({ ...act, undo: async () => { const done = (await act.undo()) !== false; if (done) focusHeading(); return done; } }, again),
      tellUntilClosed: (message) => messages.say(LIBRARY, { message, ok: true, stays: true }),
      saveCopy: async () => { await actDeps.store(); return (await ensurePub()).saveCopy(`${zipNameFor(lib.meta.title || UNNAMED_LIBRARY).replace(/\.archie\.zip$/, "")}-before`); },
    });
    joining = { Dialog: parts[0].default, join, incoming: { loaded, fs }, name };
  }
  // Open a .archie.zip then bind to it (the zip is now this Library's canonical file) — App keeps the
  // binding-chip update on its side (the flow stays binding-agnostic).
  async function openZipFile(file: File) {
    const r = await libraryFlows.openZip(file).catch((e: unknown) => { bnd.replaceFailed(file.name, e); return null; });
    if (r) {
      if (r.missing.length > 0) bnd.openedWithGaps(file.name, r.missing.length);
      else bnd.bindToFile(file.name);
      expectOwnNotes(r.loaded);
    }
  }

  /** Add a colleague's library file to this one. It never asks to replace anything. */
  async function addCopy(file: File) {
    const read = await libraryFlows.readZip(file).catch((e: unknown) => { bnd.replaceFailed(file.name, e); return null; });
    if (!read) return;
    if (await isForVisitors(read.fs)) messages.say(LIBRARY, { message: `“${file.name}” is a copy for visitors, so Archie can't add it: it lacks what your colleague worked with. Ask for a working copy. They make it with Export, “Work on it together”.`, ok: false });
    else await askJoin(read.loaded, { name: file.name, fs: read.fs });
  }

  /** Files that came as media, by a drop or from a dialog. True = they were a library, which is opened, or the page
   *  says what to do. */
  async function takeLibrary(files: File[]): Promise<boolean> {
    const among = await import("./library-file.js").then((m) => m.libraryAmong(files, bnd.canFolder), () => null);
    if (among === null) return false;
    messages.dismiss(LIBRARY);
    if (typeof among === "string") messages.say(LIBRARY, { message: among, ok: false });
    else unlessReadOnly(openZipFile(among));
    return true;
  }
  const takeFiles = (files: File[]) => void takeLibrary(files).then((taken) => { if (!taken) void addFiles(files); });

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
  async function ingest<T>(slug: string | null, start: (flows: typeof libraryFlows) => Promise<T>, failMessage: string, step?: ReturnType<typeof addedItems>): Promise<T | undefined> {
    acted();
    let run: ExhibitRun | null = slug === null ? null : messages.begin(slug);
    const { calls: flows } = ingestFlows({
      ...ingestContext,
      ...(step ? { onAdded: step.add, isStopped: () => step.isStopped } : {}),
      setImportStatus: (s) => { if (s) run?.tick(s); }, // its end is the end of the run, below
      setImportNote: (message, tone, item) => { if (message && !step?.isStopped) run?.say({ message, ok: tone === undefined || tone === "ok", full: tone === "full", ...(item ? { item } : {}) }); },
      newExhibit: async (title) => {
        const made = await createExhibitInLibrary(title);
        run?.end();
        run = messages.begin(made);
        await openExhibit(made);
      },
    });
    let started = false; // after this, a part can be stored already
    try {
      // The window that asks can be open while another tab takes over. Notes would come on the screen here and be
      // called added, and a file that was refused would be blamed on a full device.
      assertMayPersist();
      started = true;
      return await start(flows);
    } catch (e) {
      if (!started && e instanceof ReadOnlyTabError) failMessage = `Nothing was added. ${e.message}`;
      else console.error("Import failed", e);
      const message = e instanceof NotStoredError || (started && e instanceof ReadOnlyTabError) ? e.message : failMessage;
      if (run) { if (!step?.isStopped) run.say({ message, ok: false }); } else window.alert(message);
      return undefined;
    } finally {
      run?.end();
    }
  }
  /** Add media to the exhibit that is open. */
  function addMedia(start: (flows: typeof libraryFlows) => Promise<unknown>, failMessage: string): void {
    showAllMedia(); // once, at the start: a search typed while a long import runs is the author's own
    const slug = vs.currentSlug, turn = libraryTurn, isOpen = () => vs.currentSlug === slug && libraryTurn === turn;
    const step = addedItems({
      names: (ids) => (isOpen() ? vs.OBJECTS.flatMap((o) => (ids.has(o.id) ? [o.label] : [])) : []),
      takeOut: (ids) => {
        const blocking = conflictsBlockingRemoval([...ids]);
        if (blocking.length > 0) { refuseForConflicts(blocking, "What you added"); return null; }
        messages.dismiss(slug); // "Added 12 files" is not true any more
        const { back } = takeOut(ids);
        if (vs.OBJECTS.length === 0 && vs.view === "editor") void backToOverview();
        void tick().then(() => { if (document.activeElement === document.body) focusHeading(); }); // the button that was pressed is gone
        return back;
      },
    });
    const isAdding = ingest(slug, start, failMessage, step); // it ends the older line
    // The step has its place from now on: what the author does while the files come in is newer.
    exhibitActs.offerSilently(step.act);
    void isAdding.then(() => {
      step.end();
      if (step.isStopped || !isOpen()) return;
      if (!undoWire.others().includes(step.act)) undoWire.offer(step.act); // the author left the exhibit meanwhile, and came back
      lastAdded = step.act;
      exhibitActs.ended(step.act);
    });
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
    if (mayWrite()) takeFiles([...(e.dataTransfer?.files ?? [])]);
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
  // Every sess.session create/edit/delete/resolve of NOTES routes through `undoWire`, which remembers what it
  // changed. Undo and Redo append versions to the log, so they move session.revision and are saved, published and
  // exported like an edit. notify = resync: some calls change only what can be undone. What can be undone is
  // remembered for this visit to the exhibit (Archie-69a6): the wire mints a FRESH manager per session instance.
  const undoWire = createUndoWire(() => sess.session, resync, () => currentReadings, () => { acted(); if (vs.editing) changedNote = vs.editing as LogicalId; });
  /** The words of a field are also kept apart from the store (typing-keep.ts). Without this, words that were taken back
   *  come back at the next start. */
  const followHistory = () => typed.follow((field) => {
    const [kind, id, part] = field.split(" ");
    if (kind === "item") return vs.OBJECTS.find((o) => o.id === id)?.label ?? null;
    if (kind === "section" || kind === "reading") {
      const it: { [part: string]: unknown } | undefined = (kind === "section" ? vs.currentExhibit?.sections ?? [] : currentReadings).find((x) => x.id === id) as never;
      return it ? String(it[part!] ?? "") : null;
    }
    if (kind !== "note") return undefined;
    const note = undoWire.notes().find((n) => n.logicalId === id);
    return note ? (part === "tags" ? tagsOf(note).join(", ") : commentOf(note)) : null;
  });
  const exhibitActs = createExhibitLine(undoWire, () => canWriteNow, () => void epochTick);
  let lastAdded = $state.raw<Act | null>(null);
  /** The message of the import has the Undo, as long as it is there. Then the line has it: one place at a time. */
  const undoAdded = $derived(ingestActivity?.kind === "done" && lastAdded && exhibitActs.names(lastAdded) ? undoAct : undefined);
  /** The item that these notes are on, when the author does not see it now. */
  const awayItemOf = (ids: readonly string[]) => {
    const at = new Set(ids.map((id) => srcOf(undoWire.conflictHeads(id as LogicalId)[0]?.target)));
    const items = vs.view === "editor" ? vs.OBJECTS.filter((o) => at.has(vs.canvasIdOf(o.id))) : [];
    return items.some((o) => o.id === vs.currentObjectId) ? undefined : items[0];
  };
  /** Undo and Redo of a note on another item go there: a change that nobody sees looks like a button that failed. */
  async function takeHistory(verb: "Undo" | "Redo", ids: readonly string[], act: () => void | Promise<void>) {
    const item = awayItemOf(ids);
    await act();
    followPlaced(verb, ids);
    followHistory();
    if (!item) return;
    goToObject(item.id);
    const note = undoWire.notes().find((n) => ids.includes(n.logicalId) && srcOf(n.target) === vs.canvasIdOf(item.id));
    if (note) { unhide(note); vs.selected = note.logicalId; }
    else confirmDone(`${verb} removed a note from “${item.label}”.`);
  }
  const turnActs = new WeakSet<Act>(); // a move opens the exhibit again, and these can be taken back also after that
  const turns = turnsOnDemand({ baseUrl: BASE, author: () => author, lib, structure, session: sess, wire: undoWire, offerUndo: (act) => { turnActs.add(act); offerUndo(act); }, tell: (message) => refuse(message), setPlate: (id, url) => assets.setPlate(id, url), fileGone: (gone) => bnd.markRemoved(gone) });
  const undoNewest = () => void (mayWrite(true) && takeHistory("Undo", undoWire.undoes, exhibitActs.undoNewest));
  const redoNotes = () => void (mayWrite(true) && takeHistory("Redo", undoWire.redoes, exhibitActs.redo));
  // ⌘Z / ⇧⌘Z (registry rows in shortcuts.ts). A note change is taken back in the editor view only: the other pages
  // do not show it. There ⌘Z then does nothing, because the act before it is not the newest. Inside a text field the
  // browser has it for the words typed there since it got the focus (installUndoKeyboard). The effect returns the installer's detach as its cleanup.
  $effect(() => installUndoKeyboard({
    undo: () => { if (vs.view === "library") void libraryActs.undo(); else undoNewest(); },
    redo: redoNotes,
    enabled: (act) => vs.view === "editor" || (!modality.hasScrim && (act === "redo" ? vs.view !== "library" && typeof undoWire.newestUndone === "object" && undoWire.newestUndone !== null : vs.view === "library" ? libraryActs.canUndo : (typeof undoWire.newest === "object" && undoWire.newest !== null) || exhibitActs.deletedNote !== null)),
  }));
  // Reactive gates for the affordance: the epoch tick makes the manager's plain-array state visible
  // to the template; reading sess.session tracks the exhibit switch (fresh manager ⇒ both false).
  const newestAct = $derived.by(() => { void epochTick; return undoWire.newest; });
  const undoneAct = $derived.by(() => { void epochTick; return undoWire.newestUndone; });
  const undoAt = $derived.by(() => { void epochTick; return awayItemOf(undoWire.undoes)?.label ?? ""; });
  const redoAt = $derived.by(() => { void epochTick; return awayItemOf(undoWire.redoes)?.label ?? ""; });
  // `editing` drives the WADM form. It FOLLOWS `selected` on real selections but NOT on the null
  // deselect Annotorious fires when setAnnotations replaces the set (which happens on every edit) —
  // otherwise the form would close after every change (P2-5). Cleared explicitly on delete/switch.
  // Per-note edit gate (Archie-90f1, merge contract C4: appendEdit/appendDelete refuse a plural-head
  // note). Selecting a conflicted note still highlights it on the canvas (`selected`), but `editing`
  // stays null so the note's inspector card expands to the "needs review" gate (below) instead of a form
  // that would throw on its first write — resolve in MergeReview first, then it opens normally.
  $effect(() => { if (vs.selected !== null) vs.editing = model.conflictedNoteIds.has(vs.selected) ? null : vs.selected; });
  // ADR-0011, as amended: without a tool, a press on the picture chooses a note. A tool that is taken (`creating`) stays
  // in the hand over notes and items, until Esc, a second press, the other tool, or another page.
  // Scale cue (Archie-93fd): current zoom / home zoom, streamed live from the canvas (Canvas.svelte's
  // onzoom, itself MountSurface.getZoomRatio — the ratio zoomBand bands). Defaults to 1 (home/fit) so
  // the tool strip reads "1×" before the canvas has mounted, matching the eventual at-rest value.
  let zoomRatio = $state(1);
  // The note that the next draw changes. A note that is deleted or undone meanwhile is not here, and the draw makes a new one.
  const redrawn = $derived.by(() => { void epochTick; return vs.redrawing === null ? undefined : undoWire.notes().find((r) => r.logicalId === vs.redrawing); });
  const shortName = (text: string) => (text.length > 48 ? `${text.slice(0, 47).trimEnd()}…` : text);
  const nameOfNote = (note: AnnotationRecord | undefined) => shortName(note ? stripMarkdown(commentOf(note)).trim() : "") || "Untitled note";
  const redrawnName = $derived(nameOfNote(redrawn));
  // Coordinate-free CSV imports (Archie-79c0 sub-cycle B): notes whose TEXT arrived without a region,
  // staged exhibit-scoped (persisted via the pending-notes sidecar) until the author draws each box.
  // `placingPendingId` arms that draw — geometry comes from onCreate.
  let pendingNotes = $state<PendingNote[]>([]);
  let pendingNotesLoadGeneration = 0;
  let placingPendingId = $state<string | null>(null);
  // AV objects (sound/video) get the temporal AvEditor instead of the OSD Canvas (draw tools too).
  const isAvCurrent = $derived(vs.current?.mediaType === "sound" || vs.current?.mediaType === "video");
  const inHand = $derived(isAvCurrent && !vs.redrawing ? null : vs.creating); // a recording has a use for it only to draw a box again: else it waits for the next picture
  const drawArmed = $derived(inHand !== null || placingPendingId !== null); // canvas in draw mode while any gesture is live
  let canvasWaiting = $state(false); // for the picture: nothing can be drawn on it yet
  const drawShape = $derived<DrawTool>(vs.creating ?? "rectangle"); // a placement always draws a box
  // P-2 (archie-ux Q-2): reading DISPLAY state — visible SET + active pen, never conflated.
  // ItemPanel shows the first and changes it; the second is at the tools, because it is about the next note.
  const rdg = createReadingState();
  $effect(() => { rdg.reconcile(currentReadings); });
  // The unified Readings modal: name+colour+description in ONE place, the concept explained in its
  // header. Replaces the ADR-0007 first-add gate (ReadingHelp + localStorage flag) — the teaching
  // copy lives permanently in the modal, so there's nothing to remember or re-nag about.
  let readingsOpen = $state(false);
  // The overview pencil's edit target (pencil-CRUD, Archie-79be) — a transient cursor independent of
  // currentObjectId, so editing a plate's details opens a drawer WITHOUT navigating into the object.
  let editingObjectId = $state<string | null>(null);
  let editingIds = $state.raw<string[]>([]); // what the overview showed when the drawer opened: its next and previous
  const editingObject = $derived(vs.currentExhibit?.objects.find((o) => o.id === editingObjectId) ?? null);
  $effect(() => { if (vs.view === "editor" && isAvCurrent) AvEditorLazy.preload(); });
  // Map objects (geo-annotation): a tileSource descriptor mounts a slippy-map basemap on the same OSD
  // Canvas. The pin tool + lng/lat readout are gated on this.
  const currentTileSource = $derived(vs.current?.tileSource);
  const isMapCurrent = $derived(!!vs.current?.tileSource);
  const medium = $derived(isAvCurrent ? "recording" as const : isMapCurrent ? "map" as const : "image" as const);
  const xyzSource = $derived(currentTileSource?.kind === "xyz" ? currentTileSource : undefined);
  const geoOf = (a: W3CAnnotation) => geoForTarget(oneTarget(a.target), xyzSource);
  // The image URL the Canvas mounts: imported (/assets) objects resolve to their on-demand master blob;
  // non-asset (IIIF/remote) objects use their source directly (the `assets` store owns the distinction).
  const currentSource = $derived(assets.canvasSource(vs.currentSlug, vs.current));
  // Mint the CURRENT object's master ON DEMAND (Phase 1.2). Thumbs are resolved eagerly for the whole
  // exhibit at open; the full-res master (canvas/OSD source) is read only for the object in view, and
  // re-read on object/exhibit switch. ensureMaster id-guards so a rapid switch commits only the last mint.
  // Only the editor and the narrative show it, so no other view reads it.
  $effect(() => { if ((vs.view === "editor" && !opening) || narrativeObjectId) void assets.ensureMaster(vs.currentSlug, vs.current); });
  // Resolved image URL for an object's rail thumbnail (asset → baked-thumb blob, or a master fallback for
  // a legacy no-thumb import; else a RENDERABLE derivative — a bare IIIF service base isn't an image, so
  // thumbnailUrl derives a sized JPEG; plain files pass through).
  const thumbSrc = (o: { id: string; source: string; tileSource?: TileSourceDescriptor }): string => (
    o.tileSource ? thumbnailUrl(o.tileSource, 240) // a Map → its z0 world tile (thumbnailUrl handles the descriptor)
    : isAsset(o.source) ? assets.thumbFor(o.id) : thumbnailUrl(o.source, 240)
  );
  // On the Items page a film shows the picture that was made of it, as in the filmstrip. A sound has none, and a film
  // on another site has only its own address, which is no picture: both keep their sign (MediaSign).
  const itemThumb = (o: { id: string; source: string; mediaType?: string; tileSource?: TileSourceDescriptor }): string =>
    !o.mediaType || o.mediaType === "image" || (o.mediaType === "video" && isAsset(o.source)) ? thumbSrc(o) : "";
  // What the canvas shows until the picture is here: the thumbnail that the columns have, and no other size.
  const currentSmall = $derived.by(() => {
    const o = vs.current, thumbnail = o && assets.bakedThumbFor(o.id);
    return !o || isAvCurrent || (isAsset(o.source) && !thumbnail) ? undefined : smallPicture({ ...o, thumbnail }, 240);
  });
  // --- pending notes (coordinate-free imports → "Place on image"; Archie-79c0 sub-cycle B) ---
  const newPendingId = () => `p-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`;
  // Persist the current exhibit's pending list into the slug-keyed sidecar (whole-map I/O; single writer).
  // Routed through the save queue (SILENCE row 1, tend Issue 4): a direct OPFS write here had no catch
  // anywhere in its call chain, so a quota/permission failure was an unhandled rejection — invisible.
  function persistPending(slug: string, notes: PendingNote[]): Promise<boolean> {
    return persistPendingNotes({ load: loadPendingNotes, save: savePendingNotes, enqueue: enqueueSave }, slug, notes);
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
  function setPending(notes: PendingNote[]) {
    pendingNotes = notes;
    void persistPending(vs.currentSlug, [...notes]);
  }
  /** Take a waiting note off the list. Returns the act that puts it back where it was. */
  function takePending(id: string): () => void {
    const before = [...pendingNotes];
    setPending(pendingNotes.filter((p) => p.id !== id));
    return () => setPending(putBack(pendingNotes, before, new Set([id])));
  }
  function removePending(p: PendingNote) {
    const back = takePending(p.id), words = shortName(p.comment);
    offerUndo({
      message: () => (pendingNotes.some((n) => n.id === p.id) ? null : `Removed the note “${words}”, which had no place yet.`),
      undo: () => {
        back();
        if (vs.view === "editor" && vs.OBJECTS.some((o) => o.id === p.objectId)) vs.switchObject(p.objectId);
        focusOn(`[data-pending-id="${CSS.escape(p.id)}"] button`);
      },
    });
    focusUndo();
  }
  // Waiting notes that got their place in this visit, by the note that came of them. When Undo takes that note away, the
  // words wait again. A note that the author deletes does not come back here.
  const placed = new Map<string, { id: string; back: () => void }>();
  function followPlaced(verb: "Undo" | "Redo", ids: readonly string[]) {
    for (const id of ids) {
      const p = placed.get(id), there = undoWire.notes().some((n) => n.logicalId === id);
      if (!p || (verb === "Undo") === there) continue;
      const waits = pendingNotes.some((n) => n.id === p.id);
      if (verb === "Undo" && !waits) p.back();
      if (verb === "Redo" && waits) p.back = takePending(p.id);
    }
  }
  // "Place on image": arm the draw; onCreate consumes the next box.
  function startPlacing(id: string) {
    vs.creating = null;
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
    const rows = csv?.parseCsv(await (await import("./table-source.js")).readText(f));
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
    const n = updates.length;
    return details.many(mediaDetails(offerUndoInBoth()), new Map(updates.map((u) => [u.objectId, u.patch])), `Updated ${n} item${n === 1 ? "" : "s"} from your spreadsheet.`);
  }
  function goToObject(objId: string) {
    if (objId !== vs.currentObjectId) goOn();
    vs.switchObject(objId);
  }
  // Step to the previous/next item ([ / ] and the panel).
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
    editObject(objId, { label: l });
  }

  const currentReadings = $derived<Reading[]>(vs.currentExhibit?.readings ?? []);
  /** The cursor names an exhibit before its notes are read. */
  const notesAreHere = $derived.by(() => { void sess.session; return sess.openSlug === vs.currentSlug; });
  const noteCount = $derived(vs.OBJECTS.reduce((n, o) => n + model.noteCountOf(o.id), 0));
  // The current exhibit's notes, shaped for the narrative's "from a note"
  // (ADR-0005 mitigation): objectId from the target canvas, start = the selector fragment.
  // `prose` is the comment as written, because a section's prose is markdown too; an empty note has none.
  const narrativeNotes = $derived.by((): NarrativeNote[] => {
    void epochTick; // re-derive when the log changes (the epoch tick bridges the signals atom)
    return undoWire.notes().filter((r) => !r.deleted).map((r) => {
      const objectId = (srcOf(r.target) ?? "").split("/canvas/")[1] ?? "";
      const start = shownPart(selectorValue(r));
      const prose = commentOf(r);
      return { id: r.logicalId, objectId, ...(start ? { start } : {}), ...(prose.trim() ? { prose } : {}) };
    }).filter((n) => vs.OBJECTS.some((o) => o.id === n.objectId));
  });
  // --- Readings (ADR-0007): the exhibit's curated interpretive passes. Persisted on ExhibitMeta,
  // published as a registry + per-reading AnnotationPages. A note belongs to ONE reading or none (base). ---
  function setReadings(readings: Reading[]) {
    acted();
    lib.patchExhibit(vs.currentSlug, { readings });
  }
  /** A new reading, or a new name, colour or text of one. Seen in its window, so it has no line. */
  function changeReadings(readings: Reading[]) {
    const act = readingAct({ now: () => currentReadings, write: setReadings }, currentReadings, readings);
    setReadings(readings);
    if (act) offerSilently(act);
  }
  /** The last reading that was removed here, with the notes that moved to general notes: what Undo puts back. */
  let removedReading = $state.raw<{ slug: string; reading: Reading; at: number; notes: NotesChange; act: Act } | null>(null);
  function removeReading(reading: Reading) {
    const notes = undoWire.clearReading(reading.id);
    const slug = vs.currentSlug, at = currentReadings.findIndex((r) => r.id === reading.id), chosen = rdg.active === reading.id;
    setReadings(currentReadings.filter((r) => r.id !== reading.id));
    const act: Act = {
      message: () => (currentReadings.some((r) => r.id === reading.id) ? null : `Removed the reading “${reading.name}”.`),
      undo: () => {
        setReadings([...currentReadings.slice(0, at), reading, ...currentReadings.slice(at)]);
        notes.undo();
        if (chosen) rdg.setActive(reading.id); // new notes went there
      },
    };
    offerUndo(act);
    removedReading = { slug, reading, at, notes, act };
  }
  // A new reading of the same name takes the same id, and then there is no place to put the old one back.
  const removedHere = $derived(removedReading?.slug === vs.currentSlug && !currentReadings.some((r) => r.id === removedReading?.reading.id) ? removedReading : null);
  function undoRemoveReading() {
    if (!removedHere) return;
    void undoWire.undoOther(removedHere.act);
    followHistory();
    removedReading = null;
  }
  let readingsOpenFor: string | null = null; // the note whose author asked for a new reading: it goes there
  function newReadingFor(noteId: string) {
    readingsOpenFor = noteId;
    readingsOpen = true;
  }
  function onNewReading(id: string) {
    rdg.setActive(id);
    if (readingsOpenFor === null) return;
    undoWire.editNote(readingsOpenFor as LogicalId, { reading: id });
    closeReadings();
  }
  function closeReadings() {
    readingsOpen = false;
    readingsOpenFor = null;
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

  // --- Details: title, description, credit, license and metadata, for the media, the exhibits and the library.
  // Each change is a KEYED patch, so it never takes along a field that it is not about (Archie-5a9b), and each has
  // an Undo: in the library's own line, or in the line of the open exhibit. ---
  const details = createDetailsEdits(window);
  function mediaDetails(offer = offerUndoHere()): DetailsOf {
    const { id } = vs.currentExhibit!, exhibit = () => lib.meta.exhibits.find((e) => e.id === id); // its address can change before an Undo
    return {
      many: "items",
      now: () => new Map(exhibit()?.objects.map((o) => [o.id, o])),
      put: (patches) => { acted(); const at = exhibit(); if (at) lib.patchObjects(at.slug, patches); },
      offer,
      show: (ids) => {
        if (vs.view === "editor" && !ids.includes(vs.currentObjectId)) vs.switchObject(ids[0]!);
        focusOn(vs.view === "library" ? `[data-exhibit="${CSS.escape(exhibit()?.slug ?? "")}"]`
          // The heading over what an item holds: a narrow window has no column of items.
          : [...ids.map((id) => `[data-plate-id="${CSS.escape(id)}"], [data-obj-id="${CSS.escape(id)}"]`), "#about-item"].join());
      },
    };
  }
  /** The library offers the act too, also after the author went back there, because opening an exhibit ends its own line.
   *  It is one act in two lines: taken back in one, it has nothing left to say in the other. */
  function offerUndoInBoth(): (act: Act, later?: Promise<void>) => void {
    const turn = libraryTurn, here = vs.view === "library" ? undefined : offerUndoHere();
    return (act, later) => { if (libraryTurn === turn) { if (here) here(act, later); else exhibitActs.passed(later); libraryActs.offer(act, later); } };
  }
  function exhibitDetails(): DetailsOf {
    return {
      many: "exhibits",
      now: () => new Map(lib.meta.exhibits.map((e) => [e.id, e])), // by its id, which stays when the address changes
      put: (patches) => { acted(); lib.patchExhibits(new Map(lib.meta.exhibits.flatMap((e) => (patches.has(e.id) ? [[e.slug, patches.get(e.id)!]] : [])))); },
      offer: offerUndoInBoth(),
      show: (ids) => focusOn(vs.view === "library" ? lib.meta.exhibits.filter((e) => ids.includes(e.id)).map((e) => `[data-exhibit="${CSS.escape(e.slug)}"]`).join() : "[data-own-details]"),
    };
  }
  const allItems = libraryItemDetails({
    exhibits: () => lib.meta.exhibits.filter((e) => !isTemplate(e.slug)),
    patchItems: (patches) => { acted(); lib.patchItems(patches); },
    offer: offerInLibrary,
    show: (keys) => focusOn(keys.map((key) => { const at = key.indexOf("/"); return `.tile[data-exhibit="${CSS.escape(key.slice(0, at))}"][data-object="${CSS.escape(key.slice(at + 1))}"]`; }).join()),
  });
  /** The last hide, by its message. What visitors still get comes after that message: the words of a section about one of
   *  its items, and the same picture somewhere else. */
  let lastHide = $state.raw<{ said: string; is: (slug: string, id: string) => boolean; same: readonly ShownToo[]; sameText: string | null } | null>(null);
  let hiddenTexts = $state.raw<typeof import("./hidden-texts.js")>();
  function moreOfHide(message: string): More[] {
    if (!lastHide || lastHide.said !== message || !canWriteNow) return [];
    const { is, same, sameText } = lastHide;
    const sections = hiddenTexts?.sectionsAboutHidden(ownExhibits(), is) ?? [], [first] = sections;
    return [
      ...(first ? [{ text: hiddenTexts!.sectionsStayText({ sections })!, label: sections.length === 1 ? "Open the section" : "Open the first one", href: serializePlace({ kind: "narrative", slug: first.exhibitSlug, sectionId: first.sectionId }) }] : []),
      ...(sameText ? [{ text: sameText, label: HIDE_TOO, run: () => hideThereToo(same) }] : []),
    ];
  }
  const ownExhibits = () => lib.meta.exhibits.filter((e) => !isTemplate(e.slug));
  function hidNow(said: string, is: (slug: string, id: string) => boolean) {
    lastHide = { said, is, same: [], sameText: null };
    void import("./hidden-texts.js").then((texts) => { hiddenTexts = texts; }).catch((e: unknown) => console.warn("[hide] the sections about it could not be named", e));
  }
  function hideItems(ids: readonly string[], hide: boolean) {
    const slug = vs.currentSlug, exhibit = vs.currentExhibit!, said = hiddenAct(exhibit.objects.filter((o) => ids.includes(o.id)).map((o) => o.label), hide, hide ? namedAfterHidden(exhibit, hiddenFileNames(lib.meta.exhibits, ids)) : null);
    lastHide = null;
    if (!details.many(mediaDetails(), hidePatches(ids, hide), said) || !hide) return;
    const isOne = (at: string, id: string) => at === slug && ids.includes(id);
    hidNow(said, isOne);
    void import("./same-picture.js").then(async ({ shownToo, sameShownText }) => {
      const same = await shownToo(ownExhibits(), isOne);
      if (lastHide?.is === isOne) lastHide = { ...lastHide, same, sameText: sameShownText(same) };
    }).catch((e: unknown) => console.warn("[hide] the same picture could not be looked for", e));
  }
  function hideThereToo(same: readonly ShownToo[]) {
    lastHide = null;
    const keys = new Set(same.map((s) => itemKey(s.slug, s.objectId))), said = hiddenAct([...new Map(same.map((s) => [itemKey(s.slug, s.objectId), s.label])).values()], true);
    if (details.many({ ...allItems, offer: offerUndoInBoth() }, hidePatches([...keys], true), said)) hidNow(said, (slug, id) => keys.has(itemKey(slug, id)));
  }
  function useAsCover(id: string) {
    const exhibit = vs.currentExhibit!, name = quoted([exhibit.objects.find((o) => o.id === id)!.label || "This item"]);
    details.many({ ...exhibitDetails(), show: () => mediaDetails().show([id]) }, new Map([[exhibit.id, { coverItem: id }]]), `${name} is the cover of ${quoted([exhibit.title])} now. Visitors see it after your next publish.`);
  }
  const libraryDetails: DetailsOf = {
    now: () => new Map([["", lib.meta]]),
    put: (patches) => { acted(); for (const patch of patches.values()) lib.patchLibrary(patch); },
    offer: offerInLibrary,
    show: () => focusOn("[data-own-details]"),
  };
  const editObject = (id: string, patch: DetailsPatch) => details.one(mediaDetails(), id, patch);
  /** For the page of one exhibit in one library: a field can still speak when another has taken its place. */
  const exhibitEditorOf = (id: string, turn: number) => (patch: DetailsPatch) => { if (libraryTurn === turn) details.one(exhibitDetails(), id, patch); };
  const editLibrary = (patch: DetailsPatch) => details.one(libraryDetails, "", patch);
  const creditAndLicense = (next: RightsFields) => ({ rights: next.rights, requiredStatement: next.requiredStatement });

  let reviewing = $state<string | null>(null); // the Review window is open, and starts at this note or section ("" = at the first)
  const toReview = $derived.by(() => {
    void epochTick;
    const parts = reviewing === null ? null : ReviewParts.current;
    return parts && vs.currentExhibit ? parts.reviewCases({ you: () => author, wire: undoWire, readings: () => currentReadings, structure, slug: () => vs.currentSlug, sections: () => sectionStoreOf(vs.currentSlug, libraryTurn), itemName: (id) => vs.OBJECTS.find((o) => o.id === id)?.label,
      offerUndo: (act) => offerUndo({ ...act, undo: () => { const done = act.undo(); if (reviewing === null) focusOn("[data-review]"); return done; } }) }) : []; // while more is left, the window has the keyboard
  });
  // A note made with one press (whole item, or this moment) that nobody wrote in leaves with its form. A drawn
  // region stays: the outline is work too, and its text can come later.
  let onePressNote: { id: string; place: string } | null = null;
  function dropEmptyNote() {
    const made = onePressNote;
    if (!canWriteNow || !made || made.id !== vs.editing) return;
    onePressNote = null;
    const r = undoWire.notes().find((n) => n.logicalId === made.id);
    if (r && !commentOf(r).trim() && tagsOf(r).length === 0 && selectorValue(r) === made.place) undoWire.deleteNote(r.logicalId);
  }
  // It comes in one part with the tools and the item panel, so nothing can be drawn before it is here.
  let firstLetters: ReturnType<typeof import("./first-letters.js").catchFirstLetters> | undefined;
  const editorParts = $derived(vs.view === "library" ? null : EditorParts.current);
  $effect(() => { const caught = firstLetters = editorParts?.catchFirstLetters(window, () => drawArmed); return () => caught?.stop(); });
  $effect(() => editorParts?.keepMiddlePressOut(window));
  $effect(() => watchWords(window));
  /** Open a note to write in it. The cursor goes into its text, or the letters would be shortcuts. With a finger that
   *  raises a keyboard, which would cover an image; a recording has nothing to cover. */
  async function writeNote(id: string, finger = false) {
    vs.selected = id;
    if (vs.redrawing !== null) vs.creating = null; // that was for one note. A tool for new notes stays in the hand (ADR-0011)
    if (EditorParts.current) flushSync(); // a phone shows its keyboard only during the press
    else {
      await EditorParts.ready(); // the form to focus is in it
      await tick();
    }
    if (canWriteNow && (finger || window.matchMedia("(pointer: fine)").matches) && commentEl) {
      commentEl.focus({ preventScroll: true }); // the card scrolls itself into view
      firstLetters?.give(commentEl);
    }
  }
  const noteRow = (id: string) => `[data-note-id="${CSS.escape(id)}"]`;
  /** Close the note, and give the keyboard its row: the form that had the focus is gone. */
  function leaveNote() {
    const id = vs.editing ?? vs.selected;
    const beside = id && rowBeside(id);
    closeNote();
    if (id) void tick().then(() => focusOn(document.querySelector(noteRow(id)) ? noteRow(id) : beside || UNDO_BUTTON)); // an empty note leaves with its form
  }
  /** The row that takes the place of this one when it goes. */
  function rowBeside(id: string): string {
    const rows = [...document.querySelectorAll<HTMLElement>(".notes-list [data-note-id]")], at = rows.findIndex((r) => r.dataset["noteId"] === id);
    const next = rows[at + 1] ?? rows[at - 1];
    return at >= 0 && next ? noteRow(next.dataset["noteId"]!) : "";
  }
  const UNDO_BUTTON = ".undo-controls button:not(:disabled)"; // what is left to press after the last note
  /** What is chosen on the image. After an edit the image reports the open note again: the cursor stays where it is then. */
  function chooseNote(id: string | null) {
    if (id === null || id === vs.selected || id === vs.editing) vs.selected = id;
    else void writeNote(id);
  }
  function takeTool(tool: DrawTool | null, typing = false) {
    if (!mayWrite(typing)) return;
    if (placingPendingId) cancelPlacing(); // one thing at a time
    vs.creating = tool;
  }
  /** The outline of the open note can be moved when no tool is in the hand. */
  function reshape() {
    takeTool(null);
    focusOn(".archie-outline-handle"); // the button that was pressed is gone
  }
  // Who has no mouse gets a place in the middle of the view, and the arrow keys move it and its corners. As in Hypothesis,
  // whose shortcut puts a small box on the page for the arrow keys, and Figma, where Enter puts text in the middle.
  let placedByKey = $state("");
  function placeByKey() {
    if (!canvas?.placeInMiddle("rectangle")) focusOn(".canvas-plate .openseadragon-canvas"); // it is still loading: Enter there, later
  }
  /** Give the new place to the hands, and not yet the cursor to the words. */
  async function holdPlace(id: LogicalId) {
    placedByKey = "";
    vs.selected = id;
    vs.creating = null; // with a tool in the hand an outline has no corners
    await tick();
    placedByKey = `The place is in the middle of the ${isMapCurrent ? "map" : "image"}. The arrow keys move its corners.`;
    focusOn(".archie-outline-handle");
    await tick();
  }
  // --- canvas lifecycle ---
  function onCreate(a: W3CAnnotation, byKey = false) {
    const open = (id: LogicalId) => (byKey ? holdPlace(id) : writeNote(id));
    if (!mayWrite()) return resync();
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
        placed.set(id, { id: p.id, back: takePending(p.id) });
        goOn(); // the message of the import counts it as waiting
        placingPendingId = null;
        void open(id).then(() => askNameFor(id));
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
      void open(redrawn.logicalId);
      return;
    }
    // On a Map, capture the region's geo-truth (lng/lat) alongside the pixel selector (Q4/ADR-0015).
    const geo = geoOf(a);
    const id = undoWire.createNote({ target: oneTarget(a.target), ...(geo ? { geo } : {}), ...(rdg.newNoteReading() !== undefined ? { reading: rdg.newNoteReading()! } : {}) }); // the PEN, never visibility (Q1)
    if (byKey) onePressNote = { id, place: selectorValue({ target: oneTarget(a.target) }) };
    void open(id).then(() => askNameFor(id));
  }
  // Whole-object (Object-level) Note — a BARE canvas IRI target, no selector (ADR-0018). The toolbar toggle
  // CREATES one (there's no region to draw). CONVERTING an existing note is a separate, EXPLICIT affordance
  // in the note's own form (`setNoteScope`) — not an overload of this create button.
  function createWholeObjectNote() {
    if (!mayWrite()) return;
    closeNote();
    const id = undoWire.createNote({ target: vs.canvasId, ...(rdg.newNoteReading() !== undefined ? { reading: rdg.newNoteReading()! } : {}) });
    onePressNote = { id, place: "" };
    void writeNote(id, isAvCurrent).then(() => askNameFor(id));
  }
  // Change the OPEN note's scope (ADR-0018) — the explicit conversion affordance, surfaced in the note form
  // beside the note it acts on. "whole" drops the selector → bare IRI (clearing any geo); "region" arms a box
  // so the next draw gives the note geometry (onCreate's whole→region branch performs the edit). Both are
  // versioned `target` edits, reversible.
  function setNoteScope(scope: "whole" | "region", byKey = false) {
    if (!vs.editing || !mayWrite()) return;
    if (scope === "whole") {
      if (!selHasSelector(model.sel)) return; // already whole-object — no-op
      undoWire.editNote(vs.editing as LogicalId, { target: srcOf(model.sel!.target) ?? vs.canvasId, ...(isMapCurrent ? { geo: null } : {}) });
      void writeNote(vs.editing); // the button that was pressed is gone
    } else if (onFilm) {
      if (byKey) { void avEditor?.toBox(); return; } // no key draws there, and the arrow keys move the box that it has
      vs.redraw(vs.editing);
      void avEditor?.toBox(false);
    } else if (isAvCurrent) {
      if (avEditor) applyTime(avEditor.moment());
    } else {
      // "Draw a place" (whole→region) OR "Draw it again" (replace a region): arm a draw that re-targets
      // THIS note. Default to a box; the toolbar can switch to Outline before drawing (the redraw persists).
      vs.redraw(vs.editing);
      if (byKey) placeByKey();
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
    const target = oneTarget(a.target), shown = undoWire.notes().find((r) => r.logicalId === a.id);
    if (!shown) return; // a move that was still on a key when its note was deleted
    // The canvas also reports a shape that was only opened and closed. That is no edit, and no step for ⌘Z.
    if (srcOf(shown.target) === srcOf(target) && selectorValue(shown) === selectorValue({ target })) return;
    typed.commit(); // the words came before the move, and are taken back after it
    undoWire.editNote(a.id as LogicalId, { target, ...(isMapCurrent ? { geo: geoOf(a) ?? null } : {}) });
    if (vs.editing !== a.id) askNameFor(a.id as LogicalId);
  };
  const ondelete = (id: string) => {
    if (!mayWrite(true)) return resync();
    // Same gate as onUpdate: deleteNote resolves the linear head and throws on plural heads.
    if (model.conflictedNoteIds.has(id)) {
      refuse("Two people edited this note at the same time. Open Review to settle it before deleting it — nothing has changed.", () => model.conflictedNoteIds.has(id));
      resync(); // no log write happened — force the re-read so the refused delete leaves the canvas as it is
      return;
    }
    const next = rowBeside(id) || UNDO_BUTTON;
    const said = `Deleted the note “${nameOfNote(undoWire.notes().find((n) => n.logicalId === id))}”.`;
    undoWire.deleteNote(id as LogicalId); if (vs.selected === id) vs.selected = null; if (vs.editing === id) vs.editing = null;
    exhibitActs.deleted(id, said);
    focusOn(next);
  };
  const recordingTarget = (value: string) => ({ type: "SpecificResource" as const, source: vs.canvasId, selector: fragmentSelector(value) });
  let canvas = $state<{ zoomIn: () => void; zoomOut: () => void; fitAll: () => void; placeInMiddle: (tool: DrawTool) => boolean } | null>(null);
  let avEditor = $state<{ moment: (at?: number) => { start: number; end: number }; length: () => number; toBox: (focus?: boolean) => Promise<void> } | null>(null);
  // Hand-annotate AV: AvEditor marked a [start,end] region → create a supplementing time note, then
  // select it so the WADM form opens to type the note (the temporal analogue of onCreate for OSD draws).
  // Without an `end` the author marked no range: the note is about this moment.
  function onCreateTime(start: number, end?: number, box?: { x: number; y: number; w: number; h: number }) {
    if (!mayWrite()) return;
    const time = end === undefined ? avEditor!.moment(start) : { start, end };
    // A video region note is SPATIOTEMPORAL — `t=…&xywh=percent:…` (ADR-0006); audio/whole-frame stay `t=`.
    if (redrawn && box) {
      const { logicalId } = redrawn;
      setBox(logicalId, box);
      void writeNote(logicalId, true).then(() => avEditor?.toBox(false));
      return;
    }
    const value = box ? mediaFragmentValue({ time, box, unit: "percent" }) : timeFragmentValue(time.start, time.end);
    closeNote();
    const reading = rdg.newNoteReading();
    const id = undoWire.createNote({ target: recordingTarget(value), body: [{ type: "TextualBody", value: "", purpose: "supplementing" }], motivation: "supplementing", ...(reading !== undefined ? { reading } : {}) });
    if (end === undefined && !box) onePressNote = { id, place: value };
    void writeNote(id, true).then(() => askNameFor(id));
  }
  /** A caption file for the recording in view: caption-import.ts says what comes in, and what does not. */
  function onImportTranscript(text: string) {
    if (!EditorParts.current) return refuse("Archie is not ready yet. Wait a moment, then try again.");
    const reading = rdg.newNoteReading();
    const { notes, said } = EditorParts.current.captionsToAdd(text, undoWire.notes(), vs.canvasId, reading === undefined ? "" : ` to “${model.activeReadingLabel}”`);
    if (said === null) return refuse("That file didn't have any usable captions — check it's a valid .vtt or .srt file.");
    if (notes.length > 0) undoWire.batch(() => { for (const n of notes) undoWire.createNote({ ...n, ...(reading !== undefined ? { reading } : {}) }); });
    confirmDone(said);
  }

  const canDownloadCaptions = $derived.by(() => { void epochTick; return isAvCurrent && !!EditorParts.current?.hasCaptions(undoWire.notes(), vs.canvasId); });
  function downloadCaptions(format: CaptionFormat) {
    const slug = vs.currentSlug, { saveCaptionFile, captionFile } = EditorParts.current!; // or there is no button
    saveCaptionFile(captionFile(undoWire.notes(), { source: vs.canvasId, title: vs.current?.label ?? "", format }))
      .catch((e) => {
        console.error("Caption download failed", e);
        messages.say(slug, { message: "Couldn't save the caption file. Try again, or choose a different folder.", ok: false });
      });
  }

  // --- WADM form helpers ---
  const commentOf = (r: AnnotationRecord) => commentTextOf(r) ?? "";
  // Constructed after commentOf, which the model takes as a dependency. UI-only state (notesListEl, reviewing) stays in App.
  const model = createEditorModel({
    session: () => undoWire, // its notes are the stored ones, each in a reading that exists
    vs,
    rdg,
    structure,
    rev: () => epochTick,
    currentReadings: () => currentReadings,
    isAvCurrent: () => isAvCurrent,
    zoomRatio: () => zoomRatio,
    srcOf,
    commentOf,
    open: (id) => void writeNote(id),
  });
  /** What the pages say while notes or sections with two versions wait for a choice. */
  const sectionConflicts = $derived(structure.conflictCount(vs.currentSlug));
  const needsLook = $derived(vs.currentExhibit && model.noteConflicts.length + sectionConflicts > 0 ? reviewLine(model.noteConflicts.length, sectionConflicts) : null);

  const placeLabelOf = (r: AnnotationRecord): string | null => placeLabel(r, vs.current);

  function applyForm(comment: string, tagsCsv: string) {
    if (!vs.editing) return;
    const body: W3CBody[] = [commentAs(model.sel ?? {}, comment)];
    for (const t of atCommas(tagsCsv)) body.push({ type: "TextualBody", value: t, purpose: "tagging" });
    undoWire.editNote(vs.editing as LogicalId, { body }); // reading carries forward; change it via setNoteReading
  }
  // AV note time range (for the WADM form's conditional time fieldset). Null for image (xywh) notes.
  const timeOf = (r: AnnotationRecord) => mediaFragmentOfAnnotation(r).time ?? null;
  // A note on a video can also have a box, which stays.
  /** The open note has a box on a film. */
  const onFilm = $derived(isAvCurrent && !!model.sel && !!mediaFragmentOfAnnotation(model.sel).box);
  function setBox(id: string, box: Box) {
    const note = undoWire.notes().find((r) => r.logicalId === id);
    if (note) undoWire.editNote(id as LogicalId, { target: recordingTarget(mediaFragmentValue({ ...mediaFragmentOfAnnotation(note), box, unit: "percent" })) });
  }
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
  const citable = () => buildFullLibrary({ includeTemplates: isTemplate(vs.currentSlug) });
  async function citeEntries(noteId: string | null = null): Promise<CmdEntry[] | null> {
    const [part, logsById] = await Promise.all([partOrNotice(Promise.all([import("./cmdk-entry.js"), import("./CmdK.svelte")])), loadLogs()]);
    if (!part) return null;
    const [{ buildCmdEntries }] = part;
    return buildCmdEntries(citable(), (id) => logsById[id] ?? [], { slug: vs.currentSlug, noteId });
  }
  /** The same for a few exhibits: a note names where its links go. */
  async function linkTargets(slugs: ReadonlySet<string>) {
    const library = citable(), named = { ...library, exhibits: library.exhibits.filter((e) => slugs.has(e.slug)) };
    const [part, logsById] = await Promise.all([partOrNotice(import("./cmdk-entry.js")), loadLogs(false, slugs)]);
    return part && { library: named, entries: part.buildCmdEntries(named, (id) => logsById[id] ?? [], { slug: vs.currentSlug }) };
  }
  // The cite palette (⌘K) is FIELD-AGNOSTIC: a requester supplies an `insert` closure that splices the
  // chosen `[label](ref)` into ITS OWN text field — a note's Comment, or a Section's prose (the spine→note
  // bridge, ADR-0005). One palette, many targets. (This abstraction survives Wave 2 — the note Comment moves
  // into the marker popover, but its insert closure comes with it.)
  let onCmdPick: (entry: CmdEntry) => void = () => {};
  let cmdkFor = $state<"cite" | "note">("cite");
  async function requestCite(insert: (md: string) => void) {
    onCmdPick = (entry) => {
      insert(`[${entry.label}](${entry.ref})`);
    };
    const entries = await citeEntries(vs.view === "editor" ? vs.editing : null);
    if (!entries) return;
    cmdkEntries = entries;
    cmdkFor = "cite";
    cmdkOpen = true;
  }
  /** The same palette, with the notes of this exhibit only: one of them starts a section. */
  async function requestNote(use: (note: NarrativeNote) => void) {
    const notes = new Map(narrativeNotes.map((n) => [`n:${vs.currentSlug}:${n.id}`, n]));
    onCmdPick = (entry) => use(notes.get(entry.id)!);
    const entries = await citeEntries();
    if (!entries) return;
    cmdkEntries = entries.filter((e) => notes.has(e.id));
    cmdkFor = "note";
    cmdkOpen = true;
  }
  // The note-Comment cite target: splice at the cursor, persist via applyForm, restore focus past the link.
  async function citeIntoComment(md: string) {
    const parts = EditorParts.current; // the field is one of them
    if (!parts || !model.sel || !mayWrite(true)) return;
    const full = commentEl?.value ?? commentOf(model.sel);
    const start = commentEl?.selectionStart ?? full.length;
    const end = commentEl?.selectionEnd ?? full.length;
    const { text, caret: pos } = parts.withLink(full, start, end, md);
    applyForm(text, tagsOf(model.sel).join(", "));
    await tick();
    commentEl?.focus();
    commentEl?.setSelectionRange(pos, pos);
  }
  let helpOpen = $state(false); // the `?` shortcuts cheat-sheet
  let tutorialOpen = $state(false); // the onboarding tutorial modal (embeds the learn decks)
  let aboutOpen = $state(false); // About this app (door: LibraryActions)
  let freeing = $state.raw<UnusedMedia | null>(null); // the unused media that the open question is about
  const librarySpace: LibrarySpace = {
    store: async () => { if (saveStatus.unstored === null) await flushAuthoring().catch(() => {}); }, // a failed save waits for the author's "Try again"
    onScreen: () => [lib.meta, sess.session.entries, pendingNotes],
    openExhibit: () => (sess.openSlug && sess.keptNotes(sess.openSlug) ? sess.openSlug : null),
    titleOf: (slug) => (sess.keptNotes(slug) && lib.meta.exhibits.find((e) => e.slug === slug)?.title) || null,
    state: () => ({ readOnly: !writerLock.canWrite, tookOver: takeOver === "asked", importing: messages.importing || runningFlows.calls > 0, copying: pub?.readsMedia ?? false, busy: bnd.busy }),
    endUndo: () => { libraryActs.clear(); exhibitActs.clear(); removedReading = null; },
  };
  let movingItems = $state.raw<ItemPlace[]>([]); // the items that the open question is about
  const actDeps: MovesDeps = {
    lib, author: () => author, state: librarySpace.state,
    folder: () => bnd,
    pause: () => { suspendSync(); return resumeSync; },
    store: async () => {
      closeNote(); // an empty one leaves with its form
      typed.commit();
      (document.activeElement as HTMLElement | null)?.blur();
      if (saveStatus.unstored !== null) return false; // a failed save waits for the author's "Try again", with the old address
      await turns.idle();
      await flushAuthoring();
      await Promise.all(lib.meta.exhibits.map((e) => structure.flush(e.slug)));
      return !lib.unsaved && !(sess.storeReady && sess.dirty);
    },
    forget: () => { sess.forgetCurrent(); structure.reset(); turns.forget(); removedReading = null; },
    follow: (renamed) => {
      const now = (slug: string) => renamed.get(slug) ?? slug;
      vs.currentSlug = now(vs.currentSlug);
      ovScrollSlug = now(ovScrollSlug);
      for (const [from, to] of renamed) {
        messages.move(from, to);
        overviewScrollTops.set(to, overviewScrollTops.get(from) ?? 0);
        overviewScrollTops.delete(from);
      }
      if (libraryPlace) libraryPlace = { ...libraryPlace, slug: now(libraryPlace.slug) };
      if (imported) imported = { ...imported, slugs: imported.slugs.map(now) };
      if (lastPlace) lastPlace = moves.placeNow(lastPlace);
      const last = safeGet(LAST_PLACE_KEY);
      if (last) safeSet(LAST_PLACE_KEY, serializePlace(moves.placeNow(parsePlace(last))));
    },
    reopen: async () => {
      const turned = undoWire.others().filter((act) => turnActs.has(act));
      // Back can be pressed while this reads, and `onLocationChange` leaves it to the move.
      await followAddress(() => location.hash, (place) => applyPlace(place, "replace"), () => committedUrl);
      for (const act of turned) if (!undoWire.others().includes(act)) undoWire.offer(act); // for ⌘Z; the line is for the move
    },
    offer: (act, again) => {
      if (vs.view !== "library") offerUndo(act);
      if (!again) libraryActs.offer(act);
      focusUndo();
    },
    show: (items) => focusOn(vs.view === "about" ? "[data-address]" : items.map((i) => `[data-plate-id="${CSS.escape(i.objectId)}"], [data-obj-id="${CSS.escape(i.objectId)}"]`).join() || "[data-own-details]"),
    tell: (message, ok) => { if (message === null) messages.dismiss(LIBRARY); else messages.say(LIBRARY, { message, ok }); },
    create: (title) => createExhibitInLibrary(title),
    remove: (slug) => removeExhibitsById([slug]),
  };
  const moves = createMoves(actDeps);
  // Runtime facts About this app READS (diagnostics, never knobs). Passed as a thunk so the
  // panel reads them when it opens rather than this component re-deriving them on every tick;
  // bakeFallbackCount in particular is a plain module counter, not reactive state.
  function appDiagnostics() {
    return {
      bakeFallbacks: bakeFallbackCount(),
    };
  }
  // Global + image-editor keyboard shortcuts (registry-driven; AV shortcuts live in AvEditor, palette in CmdK).
  function onGlobalKey(e: KeyboardEvent) {
    if (!started) return;
    // ? opens the shortcuts cheat-sheet when NOTHING is scrimmed (not while typing). When ShortcutsHelp IS
    // the open scrim, ? also closes it (the sheet's own toggle, handled in the gate); while any OTHER scrim
    // is open, ? is swallowed by the gate below like every shortcut — it never silently replaces that surface.
    if (matches(e, "?") && !typingInField(e) && !inWord(e) && !modality.hasScrim) { e.preventDefault(); helpOpen = true; return; }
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
    // ⌘K — cite into the note being edited (works inside the textarea too). With nothing selected, give a
    // hint instead of a silent no-op (shortcuts.ts advertises ⌘K; the dead-key was a dogfood gap).
    if (matches(e, "⌘K") && vs.view === "editor") {
      e.preventDefault();
      if (!mayWrite(true)) return;
      if (model.sel) void requestCite(citeIntoComment);
      else refuse(`Open a note first — then ${shownKeys("⌘K")} cites another note or exhibit into it.`, () => !model.sel);
      return;
    }
    // Overview organizing (Phase 2): select-all + bulk delete, only at the overview scale and not while
    // typing in the toolbar search. ⌘A must preventDefault or the browser selects the whole page's text.
    if (matches(e, "⌘A") && vs.view === "overview" && !typingInField(e)) { e.preventDefault(); selectAllObjects(); return; }
    if (matches(e, "⌫") && vs.view === "overview" && !typingInField(e) && selection.size > 0) { e.preventDefault(); if (!e.repeat) requestBulkDelete(); return; }
    // Esc page-level ladder (only reached with NO scrimmed surface open — the modality gate above returns
    // first): disarm a new-note gesture → pending placement → SELECTION → select-mode →
    // the page that led here → library.
    if (matches(e, "Esc")) {
      const writes = model.sel && !redrawn && typingInField(e); // from the text of a note, the note closes first
      if (inHand && !writes) { e.preventDefault(); vs.creating = null; return; }
      if (placingPendingId) { e.preventDefault(); cancelPlacing(); return; } // disarm a pending-note placement
      if (model.sel) { e.preventDefault(); leaveNote(); return; }
      // Phase 2 rungs — clear a selection first, then leave select-mode, BEFORE backing out of the overview.
      if (vs.view === "overview" && selection.size > 0) { e.preventDefault(); clearSel(); return; }
      if (vs.view === "overview" && selectMode) { e.preventDefault(); selectMode = false; return; }
      if (vs.view === "editor") { e.preventDefault(); goOn(); void leaveItem(); return; }
      if (vs.view === "overview") { e.preventDefault(); goOn(); void backToLibrary(); return; }
      return;
    }
    // Image-canvas shortcuts — bare letters, so skip while typing / on AV.
    if (typingInField(e) || inWord(e) || vs.view !== "editor" || isAvCurrent) return;
    for (const [key, tool] of [["B", "rectangle"], ["O", "polygon"]] as const) {
      if (matches(e, key) && !e.repeat) { e.preventDefault(); takeTool(tool, true); return; }
    }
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
      fallbackTitle: UNNAMED_LIBRARY,
      ...(opts.includeTemplates !== undefined ? { includeTemplates: opts.includeTemplates } : {}),
    });
  }
  // The damaged exhibits of the last load for an export, which publish-flows reads right after that load to
  // warn in its dialog (Archie-a690). Not $state: publish-flows has its own reactive copy.
  let publishAnnotationCorruption: CorruptLogFinding[] = [];
  async function loadLogs(forPublish = false, only?: ReadonlySet<string>): Promise<Record<string, AnnotationLog>> {
    const { byId, damaged } = await loadAllLogs({
      exhibits: only ? lib.meta.exhibits.filter((e) => only.has(e.slug)) : lib.meta.exhibits, author, openDir: openExhibitAnnotationsDir, forPublish,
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
      moves.forget();
      typed.forget(); // it was for the old library, and the new one can have an exhibit of the same address
      libraryTurn++;
      bnd.closeProject(); // the bound copy is of the old library; whoever opened the new one binds it
      sess.forgetCurrent();
      structure.reset();
      libraryActs.clear();
      forgetFailedSaves();
      libraryPlace = undefined;
      lastPlace = null; safeRemove(LAST_PLACE_KEY); // the new one can have an exhibit of the same address
      vs.currentSlug = lib.meta.exhibits[0]!.slug;
      vs.view = "library";
      pendingNotes = [];
      messages.forget(); publishEnded = null;
      void enqueueSave("pending-notes", "Pending notes", () => savePendingNotes({})); // a save of the old ones may have waited for the change-over
      signalLibraryChanged();
      focusHeading();
    },
    confirmReplace, confirmTurned,
    alert: (msg) => window.alert(msg),
    // Desktop only (Archie-fada): the dimension probe pulls remote image bytes through Tauri's native http
    // so a CORS-restricted / redirecting host still yields width/height. Absent on web → the plain <img> probe.
    ...(nativeFetch ? { fetchRemoteAsBlobUrl: nativeFetch.toBlobUrl } : {}),
  };
  // They load at the first import, or when the browser is idle, so that opening Studio does not wait for them.
  const runningFlows = { calls: 0 }; // `messages.importing` forgets an import whose exhibit was deleted, and an Undo lets it go on
  const ingestFlows = (context: IngestContext) => onDemand(() => import("./ingest-flows.js").then((m) => m.createIngestFlows(context)), runningFlows);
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
  // The Export and Publish windows measure the library when they open. What was still being added then is measured when it is there.
  let wasImporting = false;
  $effect(() => {
    const importing = messages.importing;
    if (wasImporting && !importing) untrack(() => { if (pub?.open) void pub.probeLibrary().catch((e) => console.error("Publish: archive probe failed", e)); });
    wasImporting = importing;
  });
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
    get title() { return lib.meta.title || UNNAMED_LIBRARY; },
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
      flushExhibit: storeForCopy,
      loadAllLogs: () => loadLogs(true),
      annotationCorruption: () => publishAnnotationCorruption, // findings from that same load → dialog advisory
      buildFullLibrary: () => buildFullLibrary(),
      storedExhibit: (slug) => lib.meta.exhibits.find((e) => e.slug === slug),
      author: () => author,
      canFolder: () => bnd.canFolder,
      isLinkedFolder: (key) => isSameFolder(bnd.binding.handleKey, key),
      currentZipName: () => suggestedZipName,
      tell: (message) => messages.say(LIBRARY, { message, ok: false }),
      copying: () => bnd.copying(),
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
    replaceProjectFrom: async (loaded, srcFs) => {
      const done = await libraryFlows.replaceProjectFrom(loaded, srcFs);
      expectOwnNotes(loaded);
      return done;
    },
    openFile: openZipFile,
    library: () => buildFullLibrary(),
    confirmReplace, confirmHalf,
    tell: (message, ok = false, stays = false, stands) => messages.say(LIBRARY, { message, ok, stays, ...(stands ? { stands } : {}) }),
    zipName: () => zipNameFor(lib.meta.title || UNNAMED_LIBRARY),
  });
  function stopSavingThere() {
    const { name } = bnd.binding, behind = bnd.dirty;
    bnd.closeProject();
    messages.say(LIBRARY, { ok: true, message: `Your changes are now kept only in ${bindingLocationLabel(bnd.binding, isTauri())}. “${name}” ${behind ? "does not have your last changes" : "stays as it is"}.` });
  }
  // Two acts, because no picker of a browser takes a file and a folder.
  function pickLibraryFile(then: (file: File) => Promise<unknown>) { messages.dismiss(LIBRARY); takeZip = then; zipInputEl?.click(); }
  const openLibraryFile = () => pickLibraryFile(openZipFile);
  /** The folder that the lost library was linked to, or the one that the person picks. */
  function openLostFolder() {
    const known = bnd.recents.find((r) => r.id === lost?.savedTo?.id);
    if (known) unlessReadOnly(bnd.openRecent(known, openLibraryFolder)); else openLibraryFolder();
  }
  function openLibraryFolder() { messages.dismiss(LIBRARY); unlessReadOnly(bnd.openProjectFolder()); }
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
  /** Save, from the copies to keep. A folder that is linked is saved all the time, so without a word the person sees
   *  nothing happen. A file has a window that says where it goes. */
  async function backUp() {
    while (bnd.busy) await new Promise((r) => setTimeout(r, 100)); // a save that runs would take the place of this one
    const wasLinked = bnd.binding.kind === "folder", saidNow = () => messages.elsewhere.find((m) => m.slug === LIBRARY)?.message;
    const before = saidNow();
    if (!(await requestSave()) || bnd.binding.kind !== "folder" || bnd.dirty || bnd.error !== null || bnd.stopped) return;
    const after = saidNow(), made = !wasLinked && after !== before ? after : undefined; // it says which new folder it made, and where
    messages.say(LIBRARY, { message: `${made ?? `Your library is saved in the folder “${bnd.binding.name}”.`} For a second copy, copy that folder to another disk.`, ok: true });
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
  const exportableExhibits = $derived(lib.meta.exhibits.filter((e) => !isTemplate(e.slug)).map((e) => ({ id: e.id, slug: e.slug, title: e.title, objects: e.objects })));
  const suggestedZipName = $derived(bnd.binding.kind === "file" && bnd.binding.name ? bnd.binding.name : zipNameFor(lib.meta.title || UNNAMED_LIBRARY));
  // A copy of a library that has no name of its own is named after its only exhibit. A Save is not: the
  // library can grow, and its file would keep the name of one exhibit.
  const exportName = $derived(bnd.binding.kind === "file" || (lib.meta.title || UNNAMED_LIBRARY) !== UNNAMED_LIBRARY || exportableExhibits.length !== 1 ? suggestedZipName : zipNameFor(exportableExhibits[0]!.slug));
</script>

<svelte:window onkeydown={onGlobalKey} />
{#if !started}
  <!-- Same look as the static startup screen; its styles are in index.html. Not a <main>: the editor's
       styles for that tag would apply. -->
  <div class="archie-boot-shell" role="main">
    <div>
      <h1 class="archie-boot-wordmark">Archie</h1>
      {#if startupFailure && typeof startupFailure !== "string" && "stoppedJoin" in startupFailure && StoppedJoinLazy.current}
        <StoppedJoinLazy.current message={startupFailure.message} />
      {:else if startupFailure && typeof startupFailure !== "string" && !("stoppedJoin" in startupFailure) && StartupFailureLazy.current}
        <StartupFailureLazy.current list={startupFailure} />
      {:else if startupFailure}
        <div role="alert">
          <p class="archie-boot-failure">{typeof startupFailure === "string" ? startupFailure : startupFailure.message}</p>
          <button type="button" class="archie-boot-reload" onclick={() => location.reload()}>Reload</button>
        </div>
      {:else}
        <p class="archie-boot-status">Opening the library…</p>
      {/if}
    </div>
  </div>
{:else}
<input bind:this={zipInputEl} type="file" accept=".zip,application/zip" style="display:none"
  onchange={(e) => { const el = e.currentTarget as HTMLInputElement; const f = el.files?.[0]; if (f) unlessReadOnly(takeZip(f)); el.value = ""; }} />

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
  <div class="playground-banner reads" role="status">
    {#if writerLock.promoted}
      <!-- The reload waits while the person types or has a dialog open (restartIfIdle). -->
      <span class="pg-msg">The other tab closed. This tab must reload before you can edit here.{reloadProblem ? ` ${reloadProblem}` : ""}</span>
      <button class="pg-keep" class:wanted={wantsToWrite} data-take-over data-one-press onclick={() => void takeOverEditing()}>Reload and edit</button>
    {:else}
      <span class="pg-msg">{importThere ?? (wantsToWrite ? "You can only read in this tab. Take over editing to write here; the other tab can then only read." : `${otherTabWho} in another tab. You can only read here.`)}{reloadProblem ? ` ${reloadProblem}` : ""}</span>
      <button class="pg-keep" class:wanted={wantsToWrite} data-take-over data-one-press onclick={() => void takeOverEditing()}>{importThere ? "Stop the import and take over" : "Take over editing"}</button>
    {/if}
  </div>
{/if}
{#if !tabReadOnly && (saveStatus.unstored ?? bnd.error ?? saveStatus.error)}
  <SaveProblem freeSpace={saveStatus.full && freeSpace} unstored={saveStatus.unstored} mirror={bnd.error ?? saveStatus.error ?? ""} stopped={bnd.stopped} bound={bnd.binding.kind !== "unbound"}
    busy={bnd.busy} onretry={requestSave} ondownload={() => void downloadCopy()}
    onrecover={() => { bnd.closeProject(); void bnd.saveProject(); }}
    ondismiss={saveStatus.error ? undefined : () => bnd.dismissError()} />
{/if}
{#if typed.Notice}<typed.Notice />{/if}
{#if !storesHere && NothingKeptLazy.current}<NothingKeptLazy.current unsaved={() => lib.unsaved || (sess.dirty && !isTemplate(vs.currentSlug)) || (bnd.binding.kind === "unbound" ? safetyHasRealWork : bnd.dirty)} />{/if}
{#snippet unusedMedia(row: boolean)}
  {#if storesHere && UnusedMediaLazy.current}<UnusedMediaLazy.current {row} space={librarySpace} changed={[lib.meta, freeing, sess.session]} onask={(offer) => (freeing = offer)} />{/if}
{/snippet}
{#snippet freeSpace()}{@render unusedMedia(false)}{/snippet}
{#snippet unusedMediaRow()}{@render unusedMedia(true)}{/snippet}
{#if freeing && FreeSpaceDialogLazy.current}<FreeSpaceDialogLazy.current offer={freeing} space={librarySpace} onclose={() => (freeing = null)} />{/if}
{#if publishEnded}
  <div class="status-strip elsewhere" class:problem={!publishEnded.ok} role="status">
    <ImportNote message={publishEnded.message} ok={publishEnded.ok} act="Show" onopen={() => pub?.reopen()} ondismiss={() => (publishEnded = null)} />
  </div>
{/if}
{#each messages.elsewhere as said (said.slug)}
  {@const exhibit = lib.meta.exhibits.find((e) => e.slug === said.slug)}
  <div class="status-strip elsewhere" class:problem={!said.ok} role="status">
    <ImportNote message={said.message} ok={said.ok} freeSpace={said.full && freeSpace} opens={exhibit?.title ?? ""} ondismiss={() => messages.dismiss(said.slug)}
      onopen={exhibit ? () => { goOn(); void openExhibit(said.slug); } : undefined} />
  </div>
{/each}
{#if fallbackNotice}
  <!-- ADR-0024 #4: the place in the URL no longer resolved, so we degraded to its nearest surviving
       ancestor. Name what wasn't found so this isn't a silent redirect. Dismissible; reuses the
       collab-note info strip. Modals/drawers never trigger this — only unresolvable PLACES do. -->
  <div class="collab-note" role="status">
    <span class="cn-msg">{fallbackNotice}</span>
    <button type="button" class="cn-x" onclick={() => (fallbackNotice = null)} aria-label="Dismiss"><Icon of={icon.close} /></button>
  </div>
{/if}
<div class="sr-only" role="status">{#key undone.turn}<span>{undone.said}</span>{/key}</div>
<!-- What was just done, and its Undo: in the band of the overview and the narrative, and in the editor's status strip. -->
{#snippet exhibitUndo()}
  {#if exhibitActs.message && !undoAdded}<UndoNote message={exhibitActs.message} onundo={exhibitActs.tells ? undefined : undoAct} ondismiss={exhibitActs.dismiss} more={moreOfHide(exhibitActs.message)} />{/if}
{/snippet}
{#snippet libraryUndo()}
  <!-- Made again at each Undo: two acts can have the same words, and a screen reader reads only what changes. -->
  {#key undone.turn}{#if libraryActs.message}<UndoNote message={libraryActs.message} onundo={libraryActs.tells ? undefined : () => void libraryActs.undo()} ondismiss={libraryActs.dismiss} more={moreOfHide(libraryActs.message)} />{/if}{/key}
{/snippet}
{#if movingItems.length > 0 && MoveItemsDialogLazy.current}
  <MoveItemsDialogLazy.current items={movingItems} exhibits={lib.meta.exhibits.filter((e) => !isTemplate(e.slug))} published={publishBaseFor(openLibrarySiteId()) !== ""}
    onmove={(to, going, wait) => moves.moveItems(going, to, wait)} onclose={() => (movingItems = [])} />
{/if}
{#if deleting.length > 0 && DeleteExhibitsDialogLazy.current}
  <DeleteExhibitsDialogLazy.current
    exhibits={deleting.map((e) => ({ ...e, title: nameOf(e) }))}
    all={lib.meta.exhibits.every((e) => isTemplate(e.slug) || deleting.includes(e))}
    folder={bnd.binding.kind === "folder" && bnd.stopped !== "changed" ? bnd.binding.name ?? null : null}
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
{#snippet exampleBanner()}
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
{/snippet}
<!-- For a page where an example can be read only. -->
{#snippet exampleToRead()}
  <div class="playground-banner" role="status">
    <span class="pg-tag">Example</span>
    <span class="pg-msg">This is a template. Keep a copy to make it your own.</span>
    <button class="pg-keep" onclick={() => void keepCopy()} disabled={keeping}>{keeping ? "Keeping…" : "Keep a copy"}</button>
  </div>
{/snippet}
{#snippet libraryActions(library?: readonly MenuAct[])}
  {@const slug = vs.view === "library" ? null : vs.currentSlug}
  <LibraryActions {library}
    onpreview={exportableExhibits.length > 0 && !(slug && isTemplate(slug)) ? () => (previewing = { slug }) : undefined}
    onpublish={exportableExhibits.length > 0 ? () => void ensurePub().then((p) => p.openMenu("publish", slug)) : undefined}
    onexport={() => void ensurePub().then((p) => p.openMenu("export", slug))}
    ontutorial={() => (tutorialOpen = true)} onshortcuts={() => (helpOpen = true)} onabout={() => (aboutOpen = true)} />
{/snippet}
{#snippet loading(part: { readonly failed: boolean })}
  <div class="no-canvas">{part.failed ? "This part of Archie didn't load. Reload to try again." : "Loading…"}</div>
{/snippet}
{#if vs.view === "library"}
  {#if lost && LostLibraryLazy.current}
    <LostLibraryLazy.current {lost} onopenfile={openLibraryFile} onopenfolder={bnd.canFolder ? openLostFolder : undefined} ondismiss={() => { lost = null; forgetLostLibrary(); }} />
  {/if}
  {#if collabNote}
    <!-- What the file has that was just opened. -->
    <div class="collab-note" role="status">
      <span class="cn-msg">{collabNote}</span>
      <button type="button" class="cn-x" onclick={() => (collabNote = null)} aria-label="Dismiss"><Icon of={icon.close} /></button>
    </div>
  {/if}
  <span class="opening" role="status">{#if opening}<span><Spinner size={12} /> Opening “{opening.title}”…</span>{/if}</span>
  <LibraryHome
    ontutorial={() => (tutorialOpen = true)}
    exhibits={lib.meta.exhibits}
    freshness={exhibitFreshness}
    onopen={(slug) => { goOn(); void openExhibit(slug); }}
    onopenobject={(slug, objId, noteId) => { goOn(); void openObjectInExhibit(slug, objId, noteId); }}
    onopensection={(slug, sectionId) => { goOn(); void openExhibit(slug, () => openNarrative(sectionId)); }}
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
      remembered(libraryFlows.newExhibitsFromCollection(selected, { signal: hooks.signal, onProgress: hooks.onProgress, planCache }))}
    oncreatefromfolders={(files, hooks) => remembered(libraryFlows.newExhibitsFromFolder(files, hooks))}
    bind:imported
    onundoimport={(slugs) => unlessReadOnly(takeImportBack(slugs))}
    {isTemplate}
    readOnly={tabReadOnly}
    binding={bnd.binding}
    bindingBusy={bnd.busy}
    safety={safetyState}
    actions={libraryActions}
    opening={opening !== null}
    recents={bnd.recents}
    onopenfile={openLibraryFile}
    onopenfolder={bnd.canFolder ? openLibraryFolder : undefined}
    onaddcopy={() => pickLibraryFile(addCopy)}
    takelibrary={takeLibrary}
    goOn={goOnLabel === null ? undefined : { label: goOnLabel, run: () => { goOn(); void applyPlace(lastPlace!, "push"); } }}
    onopenrecent={(r) => { messages.dismiss(LIBRARY); unlessReadOnly(bnd.openRecent(r, r.kind === "folder" && bnd.canFolder ? openLibraryFolder : openLibraryFile)); }}
    onforgetrecent={(r) => bnd.forgetRecent(r)}
    onclose={stopSavingThere}
    rights={rightsOf(lib.meta)}
    onrights={(next) => editLibrary(creditAndLicense(next))}
    onmetadata={(metadata) => editLibrary({ metadata })}
    libTitle={lib.meta.title}
    librarySummary={lib.meta.summary}
    ontitle={(title) => editLibrary({ title })}
    onsummary={(summary) => editLibrary({ summary })}
    onbulkrights={(slugs, patch, items) => {
      const patches = new Map(lib.meta.exhibits.filter((e) => slugs.includes(e.slug)).map((e) => [e.id, patch]));
      if (!items) return details.many(exhibitDetails(), patches);
      const act = together([exhibitDetails(), patches], [allItems, items.patches]);
      return details.many(act.of, act.patches, items.said);
    }}
    onmoveitems={(items) => (movingItems = items)}
    onlibrarydetails={(patches, said) => details.many(allItems, patches, said)}
    ondelete={(slugs) => (deletingSlugs = slugs)}
    onreorder={reorderExhibits}
    loadnotes={(slugs) => loadLogs(false, slugs)}
    undoNote={libraryActs.message ? libraryUndo : undefined}
    undoTells={libraryActs.tells}
    identity={identity ?? ""}
    onidentity={setIdentity}
    bind:gallerySearch
    bind:lack={libraryLack}
    cameFrom={libraryPlace}
  />
{:else if vs.view === "overview" && vs.currentExhibit}
  <div class="overview-stage">
    {#if ExhibitOverviewLazy.current}
    <ExhibitOverviewLazy.current
      safety={safetyState}
      actions={libraryActions}
      exhibitId={vs.currentExhibit.id}
      slug={vs.currentSlug}
      title={vs.currentExhibit.title}
      objects={vs.OBJECTS}
      {noteCount}
      noteCountOf={model.noteCountOf}
      thumbFor={itemThumb}
      pictureMissing={assets.isMissing}
      sections={vs.currentExhibit.sections ?? []}
      onopenobject={(objId) => { goOn(); openObject(objId); }}
      oneditobject={(objId) => { editingIds = visibleIds; editingObjectId = objId; }}
      onaddobject={() => (addMediaOpen = true)}
      onfiles={canWriteNow ? takeFiles : undefined}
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
      undoNote={exhibitActs.message && !undoAdded ? exhibitUndo : undefined}
      review={needsLook ? { line: needsLook, onopen: () => { if (mayWrite()) reviewing = ""; } } : undefined}
      banner={isTemplate(vs.currentSlug) ? exampleBanner : undefined}
      onbulkrights={(patch) => details.many(mediaDetails(), new Map([...selection].map((id) => [id, patch])))}
      onbulkdetails={(patches, said) => details.many(mediaDetails(), patches, said)}
      coverItem={vs.currentExhibit.coverItem}
      oncover={useAsCover}
      onhide={hideItems}
      onmoveitems={isTemplate(vs.currentSlug) ? undefined : () => (movingItems = [...selection].map((objectId) => ({ slug: vs.currentSlug, objectId })))}
      onvisible={(ids) => (visibleIds = ids)}
      bind:search={overviewSearch}
      bind:sortMode={overviewSort}
      bind:lack={overviewLack}
      cameFrom={itemLeft}
      scrollTop={ovScrollInitial}
      onscrolled={rememberOverviewScroll}
      onscrollflush={flushOverviewScroll}
      canWrite={canWriteNow}
      ingest={ingestActivity} onimportundo={undoAdded} {freeSpace}
      onimportdismiss={() => messages.dismiss(vs.currentSlug)}
      onstartnarrative={() => { goOn(); openNarrative(); }}
    />
    {:else}
      {@render loading(ExhibitOverviewLazy)}
    {/if}
    <!-- Object pencil-CRUD drawer (Archie-79be): edit ANY plate's details (title/description/rights) +
         remove, without descending into the object. App-owned because it holds the full ObjectMeta + the
         object mutation wrappers; the overview only signals which object via oneditobject. -->
    {#if editingObject && ItemDetailsLazy.current}
      <!-- Read-only (UX-CRITIQUE O1/B3): fields disabled with a reason line, remove withheld. Viewing stays legitimate. -->
      <ItemDetailsLazy.current
        item={editingObject} exhibit={vs.currentExhibit} ids={editingIds} readonly={!canWriteNow}
        oncover={canWriteNow ? useAsCover : undefined}
        thumb={itemThumb(editingObject)}
        onitem={(id) => (editingObjectId = id)}
        onclose={() => (editingObjectId = null)}
        ontitle={(v) => renameObject(editingObject!.id, v)}
        onsummary={(v) => editObject(editingObject!.id, { summary: v })}
        onrights={(next) => editObject(editingObject!.id, creditAndLicense(next))}
        onmetadata={(metadata) => editObject(editingObject!.id, { metadata })}
        removeWarning={sectionsLosingItems(new Set([editingObject.id]))}
        onremove={canWriteNow ? () => { const id = editingObject!.id; editingObjectId = null; void removeItems(new Set([id]), "That item"); } : undefined}
      />
    {/if}
    <!-- Bulk metadata import (Archie-3754) — the catalogue-spreadsheet door, at the EXHIBIT level because
         one sheet describes many items. Its trigger is in the Add media dialog; the notes CSV on-ramp stays in the inspector beside the notes it makes. -->
    {#if metadataImportOpen && MetadataImportLazy.current}
    <MetadataImportLazy.current
      open={metadataImportOpen}
      exhibit={vs.currentExhibit}
      others={lib.meta.exhibits.filter((e) => e.slug !== vs.currentExhibit?.slug)}
      objects={vs.OBJECTS}
      onapply={applyMetadataImport}
      onclose={() => (metadataImportOpen = false)}
    />
    {/if}
  </div>
{:else if vs.view === "narrative" && vs.currentExhibit}
  {#snippet narrativeStatus()}
    {@render exhibitUndo()}
    {#if ingestActivity?.kind === "done"}<ImportNote message={ingestActivity.message} ok={ingestActivity.ok} freeSpace={ingestActivity.full && freeSpace} onundo={undoAdded} ondismiss={() => messages.dismiss(vs.currentSlug)} />{/if}
  {/snippet}
  {#if NarrativePageLazy.current}
    {#key `${libraryTurn} ${vs.currentSlug}`}
      <NarrativePageLazy.current
        slug={vs.currentSlug} title={vs.currentExhibit.title} sections={vs.currentExhibit.sections ?? []} objects={vs.OBJECTS} {noteCount}
        sectionId={vs.sectionId} onsection={(id) => { goOn(); fallbackNotice = null; vs.sectionId = id; }} store={sectionStoreOf(vs.currentSlug, libraryTurn)}
        media={{ objectId: vs.currentObjectId, ready: assets.sourceReadyFor(vs.currentSlug, vs.current), source: currentSource, small: currentSmall, canvasId: vs.canvasId, annotations: model.canvasAnnotations, marks: model.dotItems, styleOf: model.styleOfLive, nativeFetch }}
        thumbFor={itemThumb}
        canWrite={canWriteNow} conflictedIds={model.conflictedSectionIds} onreview={(id) => { if (mayWrite()) reviewing = id; }}
        hasNotes={narrativeNotes.length > 0} onpicknote={requestNote} onrequestcite={requestCite}
        onback={() => { goOn(); void backToLibrary(); }} safety={safetyState} actions={libraryActions}
        banner={isTemplate(vs.currentSlug) ? exampleBanner : undefined}
        status={exhibitActs.message || ingestActivity?.kind === "done" ? narrativeStatus : undefined}
      />
    {/key}
  {:else}
    {@render loading(NarrativePageLazy)}
  {/if}
{:else if vs.view === "notes" && vs.currentExhibit}
  {#if NotesPageLazy.current}
    {#key `${libraryTurn} ${vs.currentSlug}`}
      <NotesPageLazy.current
        slug={vs.currentSlug} title={vs.currentExhibit.title} notes={model.exhibitNotes} ready={notesAreHere} objects={vs.OBJECTS} sectionCount={vs.currentExhibit.sections?.length ?? 0}
        readings={currentReadings} canvasIdOf={vs.canvasIdOf} look={notesLook} store={noteStore}
        thumbFor={itemThumb}
        canWrite={canWriteNow && !isTemplate(vs.currentSlug)} conflictedIds={model.conflictedNoteIds}
        onopen={(id) => { goOn(); openNote(id); }} onback={() => { goOn(); void backToLibrary(); }} safety={safetyState} actions={libraryActions}
        banner={isTemplate(vs.currentSlug) ? exampleToRead : undefined} status={exhibitActs.message ? exhibitUndo : undefined}
      />
    {/key}
  {:else}
    {@render loading(NotesPageLazy)}
  {/if}
{:else if vs.view === "about" && vs.currentExhibit}
  {#if AboutPageLazy.current}
    {#key `${libraryTurn} ${vs.currentSlug}`}
      {@const slug = vs.currentSlug}
      <AboutPageLazy.current
        {slug} title={vs.currentExhibit.title} summary={vs.currentExhibit.summary ?? ""} rights={rightsOf(vs.currentExhibit)} unlisted={vs.currentExhibit.unlisted ?? false}
        itemCount={vs.OBJECTS.length} {noteCount} sectionCount={vs.currentExhibit.sections?.length ?? 0}
        readonly={!canWriteNow || isTemplate(slug)} readonlyWhy=""
        base={publishBaseFor(openLibrarySiteId())} onaddress={isTemplate(slug) ? undefined : (to, wait) => moves.rename(slug, to, wait)}
        edit={exhibitEditorOf(vs.currentExhibit.id, libraryTurn)} onremove={() => (deletingSlugs = [slug])}
        onback={() => { goOn(); void backToLibrary(); }} safety={safetyState} actions={libraryActions}
        banner={isTemplate(slug) ? exampleToRead : undefined} status={exhibitActs.message ? exhibitUndo : undefined}
      />
    {/key}
  {:else}
    {@render loading(AboutPageLazy)}
  {/if}
{:else if opening}
  <span class="opening" role="status"><span><Spinner size={12} /> Opening “{opening.title}”…</span></span>
{:else}
  <ExhibitHeader page={null} item={vs.current?.label} up={{ label: itemFrom, go: () => { goOn(); void leaveItem(); } }} slug={vs.currentSlug} title={vs.currentExhibit?.title ?? ""}
    itemCount={vs.OBJECTS.length} {noteCount} sectionCount={vs.currentExhibit?.sections?.length ?? 0} onback={() => { goOn(); void backToLibrary(); }} safety={safetyState} actions={libraryActions} />

  {#if readingsOpen && ReadingsModalLazy.current}
    <ReadingsModalLazy.current readings={currentReadings} removed={removedHere} onchange={changeReadings} onremove={removeReading} onundoremove={undoRemoveReading} onadd={onNewReading} onclose={closeReadings} />
  {/if}

  {@render exampleBanner()}

  <div class="body" use:fitScreen>
    <!-- ONE WADM form definition (ADR-0006) — never forked. The panel opens it in the row of the note. -->
    {#snippet noteForm()}
      {#if EditorParts.current}
      <EditorParts.current.NoteEditor readonly={!canWriteNow} onrefused={() => void mayWrite(true)} sel={model.sel!} editing={vs.editing!} {medium} place={placeLabelOf(model.sel!)} {currentReadings} bind:commentEl
        {commentOf} {tagsOf} {timeOf} recordingLength={() => avEditor?.length() ?? 0}
        {applyForm} {applyTime} {setNoteReading} {setNoteEmphasis} {setNoteScope} onreshape={onFilm ? () => void avEditor?.toBox() : inHand && !redrawn ? reshape : undefined} {onFilm} openSlug={vs.currentSlug} {linkTargets} {requestCite} {citeIntoComment} closeNote={leaveNote} {ondelete} newReading={() => newReadingFor(vs.editing!)} />
      {:else}
        {@render loading(EditorParts)}
      {/if}
    {/snippet}
    <!-- For the player, which makes the notes of a recording. -->
    {#snippet filingInto()}
      {#if EditorParts.current}<EditorParts.current.NotesInto readings={currentReadings} into={rdg.active} oninto={(id) => rdg.setActive(id)} />{/if}
    {/snippet}
    {#snippet undoControls()}
      {#if EditorParts.current}<EditorParts.current.UndoControls newest={newestAct === "notes" ? "note change" : newestAct?.message() ?? null} canRedo={undoneAct !== null} redoesNotes={undoneAct === null || undoneAct === "notes"} {undoAt} {redoAt} onundo={undoNewest} onredo={redoNotes} />{/if}
    {/snippet}
    {#snippet itemName()}
      <!-- Enter or leaving the field stores it. -->
      {#key undone.turn}
      <input dir="auto" class="item-name" data-draft={`item ${vs.currentObjectId} label`} value={vs.current?.label ?? ""} title={vs.current?.label} disabled={!vs.current || !canWriteNow}
        onchange={(e) => renameObject(vs.currentObjectId, (e.currentTarget as HTMLInputElement).value)}
        onkeydown={(e) => { if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur(); }}
        aria-label="Item name" />
      {/key}
    {/snippet}
    {#snippet itemDetails()}
      {#if vs.current && DetailsEditorLazy.current}
        <DetailsEditorLazy.current
          showTitle={false}
          inPlace
          summary={vs.current.summary ?? ""}
          rights={rightsOf(vs.current)}
          scope="object" file={vs.current}
          onsummary={(summary) => editObject(vs.currentObjectId, { summary })}
          onrights={(next) => editObject(vs.currentObjectId, creditAndLicense(next))}
          onmetadata={(metadata) => editObject(vs.currentObjectId, { metadata })}
          removeWarning={sectionsLosingItems(new Set([vs.currentObjectId]))}
          onremove={canWriteNow ? removeCurrentObject : undefined}
          readonly={!canWriteNow} readonlyWhy=""
        />
      {:else if vs.current}
        {@render loading(DetailsEditorLazy)}
      {/if}
    {/snippet}
    {#if EditorParts.current && vs.OBJECTS.length > 1}
      <EditorParts.current.ItemColumn items={vs.OBJECTS} currentId={vs.currentObjectId} thumbFor={thumbSrc} countOf={model.noteCountOf} onopen={goToObject} onadd={() => { if (mayWrite()) addMediaOpen = true; }} />
    {/if}
    <main
      class:drawing={drawArmed}
      class:whole={zoomRatio < 1.05}
      class:drag-over={dragOver}
      ondrop={onDrop}
      ondragover={(e) => { e.preventDefault(); dragOver = true; }}
      ondragleave={(e) => { if (e.target === e.currentTarget) dragOver = false; }}
    >
      <!-- ADR-0011: no tool is in the hand until it is taken, and then it stays. The row stands above the picture, never over it (Archie-a9fc). -->
      {#if vs.current && !isAvCurrent}
        {#if EditorParts.current}
          {@const parts = EditorParts.current}
          <parts.MarkTools medium={isMapCurrent ? "map" : "image"} tool={inHand} waiting={canvasWaiting} redrawing={redrawn ? redrawnName : null} told={placedByKey} readings={currentReadings} into={rdg.active} zoom={zoomRatio}
            ontool={takeTool} onwhole={createWholeObjectNote} onzoomin={() => canvas?.zoomIn()} onzoomout={() => canvas?.zoomOut()} onfit={() => canvas?.fitAll()} oninto={(id) => rdg.setActive(id)}>
            {#snippet history()}{@render undoControls()}{/snippet}
          </parts.MarkTools>
        {:else}
          <div class="tools-place"></div>
        {/if}
      {/if}
      <!-- What came of an act: ABSENT when there is nothing to say, or while a note gets another place, because it moves
           the picture. Below the tools: above them it moved a tool between press and release, and the click was lost. -->
      {#if !redrawn && ((ingestActivity && ingestActivity.kind !== "preparing") || exhibitActs.message || needsLook)}
        <div class="status-strip" class:problem={ingestActivity?.kind === "done" && !ingestActivity.ok} role="status">
          {@render exhibitUndo()}
          {#if ingestActivity?.kind === "running"}
            <span class="ss-import"><Spinner size={12} /> Adding “{ingestActivity.name}”…{#if ingestActivity.total > 1}{" "}({ingestActivity.index} of {ingestActivity.total}){/if}</span>
          {:else if ingestActivity?.kind === "done"}
            <ImportNote message={ingestActivity.message} ok={ingestActivity.ok} freeSpace={ingestActivity.full && freeSpace} onundo={undoAdded} ondismiss={() => messages.dismiss(vs.currentSlug)} />
          {/if}
          {#if needsLook}
            <!-- Non-blocking merge summary (Archie-90f1, decision Archie-d71c); Review opens the card-by-card surface. -->
            <span class="ss-merge">
              <span class="ss-msg">{needsLook}</span>
              <button type="button" class="ss-cancel" data-review onclick={() => { if (mayWrite()) reviewing = ""; }}>Review</button>
            </span>
          {/if}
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
              <AvEditorLazy.current bind:this={avEditor} {mayWrite} source={currentSource} mediaType={vs.current.mediaType}
                slug={vs.currentSlug} objectId={vs.current.id} assetName={isAsset(vs.current.source) ? vs.current.source.slice(ASSET_PREFIX.length) : null}
                annotations={model.annotations} marks={model.dotItems} bind:selected={vs.selected} onopen={(id) => void writeNote(id)} history={undoControls} oncreate={onCreateTime} oncreatewhole={createWholeObjectNote} onimport={onImportTranscript}
                destination={currentReadings.length ? filingInto : undefined}
                onimporterror={(msg) => refuse(msg)} ontime={canWriteNow && vs.editing && model.sel && timeOf(model.sel) ? applyTime : undefined}
                onbox={canWriteNow && vs.editing && onFilm ? (box) => setBox(vs.editing!, box) : undefined} redrawing={redrawn ? redrawnName : null} onredrawend={() => (vs.creating = null)}
                ondownloadcaptions={canDownloadCaptions ? downloadCaptions : undefined} />
            {:else}
              {@render loading(AvEditorLazy)}
            {/if}
          {/key}
        {:else if vs.current && assets.sourceReadyFor(vs.currentSlug, vs.current)}
          {#key `${vs.canvasId} ${xyzSource?.bounds}`}
            {#if CanvasLazy.current}
              <CanvasLazy.current bind:this={canvas} source={currentSource} tileSource={currentTileSource} small={currentSmall} canvasId={vs.canvasId} annotations={model.canvasAnnotations} frame={model.studioFrame} tool={drawShape} drawing={drawArmed} onwaiting={(on) => (canvasWaiting = on)} styleOf={model.styleOfLive} locator editable={canWriteNow && !!model.sel} dots={model.dotItems} bind:selected={() => vs.selected, chooseNote} oncreate={onCreate} onplace={(a) => onCreate(a, true)} onupdate={onUpdate} ondelete={ondelete} onzoom={(r) => (zoomRatio = r)} nativeFetch={nativeFetch} />
            {:else}
              {@render loading(CanvasLazy)}
            {/if}
          {/key}
        {:else if vs.current}
          <div class="no-canvas">Loading…</div>
        {:else}
          <div class="no-canvas"><p>This exhibit has no items. Drop an image here, or <button type="button" class="text-link" onclick={() => { if (mayWrite()) addMediaOpen = true; }}>add media</button>.</p></div>
        {/if}
      </div>
    </main>
    {#if EditorParts.current}<EditorParts.current.ResizeDivider side="right" label="panel" min={300} max={620} collapsible={false} bind:width={inspectorWidth} oncommit={(s) => viewPrefs.setInspectorWidth(s.width)} />{/if}
    <aside class="panel" style:--panel-w={inspectorWidth != null ? `${inspectorWidth}px` : null} aria-label="This item and its notes">
      {#if EditorParts.current}
        <EditorParts.current.ItemPanel {vs} {model} {rdg} readings={currentReadings} {medium} {author} placingNote={redrawn !== undefined || placingPendingId !== null} pending={pendingNotes} placing={placingPendingId} {commentOf} {tagsOf}
          name={itemName} form={noteForm} details={itemDetails} onitem={goToObject} onopen={(id) => void writeNote(id)} onclose={leaveNote} onstep={stepObject} onreadings={() => { if (mayWrite()) readingsOpen = true; }} {mayWrite}
          onplace={(id, byKey) => { if (!mayWrite()) return; startPlacing(id); if (byKey) placeByKey(); }} onunplace={cancelPlacing} ondrop={(p) => { if (mayWrite()) removePending(p); }} onreview={() => { if (mayWrite()) reviewing = vs.selected ?? ""; }}
          oncover={canWriteNow ? useAsCover : undefined}
          onhide={canWriteNow ? (hide) => hideItems([vs.currentObjectId], hide) : undefined}
          onmaparea={(tileSource) => editObject(vs.currentObjectId, { tileSource })}
          oncsv={(f) => void pickNotesCsv(f).catch((err) => { console.error("CSV read failed", err); refuse(`Couldn't read “${f.name}”.`); })}
          oncsvtemplate={() => void downloadCsvTemplate()} onannotations={(f) => addNotes((flows) => flows.importNotesWadm(f))} onturn={turns.turn} onreplace={turns.replace} />
      {:else}
        {@render loading(EditorParts)}
      {/if}
    </aside>
  </div>
{/if}
<!-- GLOBAL: the palette of notes and items (⌘K), for a note in the editor and for a section of the narrative. -->
{#if cmdkOpen && CmdKLazy.current}<CmdKLazy.current entries={cmdkEntries} purpose={cmdkFor} onpick={(entry) => { cmdkOpen = false; onCmdPick(entry); }} onclose={() => (cmdkOpen = false)} />{/if}
<!-- GLOBAL: Publish, Export and Preview. Their buttons are in the header of every screen. -->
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
    onclose={() => p.close()} onended={(end) => (publishEnded = end)}
    onfolder={p.localPublishFolder}
    ondownload={p.download}
    ondownloadvisitors={p.downloadForVisitors}
    toKnow={p.toKnow}
    only={p.only} about={p.about} onchoosepart={p.choosePart} ontick={p.tick} onresume={p.resume} lastforvisitors={() => p.lastForVisitors}
    onhidetoo={canWriteNow ? (same) => { hideThereToo(same); p.lookAgain(); } : undefined}
    onreview={(slug) => { p.close(); void openExhibit(slug).then((there) => { if (there && mayWrite()) reviewing = ""; }); }}
    onenterweb={p.openPublish}
    previewtree={() => p.previewTree()}
    onexportselfcontained={p.exportSelfContained}
    ondeposit={p.depositBag}
    probe={p.probe}
    probing={p.probing}
    building={p.building}
    videoTell={p.videoTell}
    onprobe={(onProgress) => p.probeLibrary(onProgress)}
    tier={p.tier}
    ontier={(t) => p.setTier(t)}
    unscaledSelectors={p.unscaledSelectors}
    exhibits={exportableExhibits}
    suggestedZipName={exportName}
    library={deployLibrary}
    askName={identity === null}
    onname={setIdentity}
    onnamelibrary={(title) => editLibrary({ title })}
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
    whatgoes={p.whatGoes}
    onsave={() => void backUp()}
    brokenLinks={p.brokenLinks}
    incompleteCanvases={p.incompleteCanvases}
    corruptLogs={p.corruptLogs}
    missingAssets={p.missingAssets}
    leftExhibits={p.leftExhibits} taken={p.taken} inTheWay={p.inTheWay} changed={p.changed} unproven={p.unproven} olderSite={p.olderSite} likeSites={p.likeSites}
    missingOriginals={p.missingOriginals}
    placeDoubts={p.placeDoubts}
    tierFallbackReasons={p.tierFallbackReasons}
    unplayable={p.unplayable}
    preflight={p.preflight}
  />
{/if}
{#if previewing && PreviewDialogLazy.current}
  <PreviewDialogLazy.current slug={previewing.slug} previewtree={currentPreviewTree} exhibits={ownExhibits()} building={pub?.building} onclose={() => (previewing = null)} />
{/if}
{#if askingTurned}<askingTurned.Dialog labels={askingTurned.labels} notes={askingTurned.notes} replaced={askingTurned.replaced} onanswer={askingTurned.answer} />{/if}
{#if replacing}
  {@const { Dialog, question, from, sameFolder, answer, onjoin } = replacing}
  <Dialog {question} sameFolder={sameFolder !== undefined && sameFolder === bnd.binding.handleKey} binding={bnd.binding} onsave={() => bnd.saveBefore(from)} onanswer={answer} {onjoin} />
{/if}
{#if askingHalf}
  {@const { Dialog, ...of } = askingHalf}
  <Dialog {...of} />
{/if}
{#if joining}
  {@const { Dialog, ...of } = joining}
  <Dialog {...of} titleOf={(slug) => { const e = lib.meta.exhibits.find((e) => e.slug === slug); return e && nameOf(e); }} onclose={() => (joining = null)} />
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
    here={vs.OBJECTS}
    oncreate={() => {}}
    takelibrary={takeLibrary}
    oncreatefromfolder={addFiles}
    oncreatefrommanifest={(url, _title, plan) => addMedia((flows) => flows.addManifestToExhibit(url, plan), "Couldn't add from that IIIF link. Nothing was added; try again.")}
    onaddmap={(m) => addMedia((flows) => flows.addMapObject(m), "Couldn't add that map — nothing was added. Try again.")}
    onaddlink={(source, label) => addMedia((flows) => flows.addObject(source, label), "Couldn't add that link — nothing was added. Check the address, and try again.")}
    onaddlinks={(links) => addMedia((flows) => flows.addUrlObjects(links), "Couldn't finish adding those linked images — the import stopped part-way. Anything already added is in the grid; try the rest again.")}
    onimportmetadata={vs.view === "overview" && vs.OBJECTS.length > 0 && canWriteNow ? () => { addMediaOpen = false; metadataImportOpen = true; } : undefined}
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
  <AboutAppLazy.current onclose={() => (aboutOpen = false)} unusedMedia={unusedMediaRow} diagnostics={appDiagnostics} />
{/if}
<!-- GLOBAL: the lazy identity prompt (Archie-2bf1) — opened by the first note in a library that was opened with notes in it, never at boot. -->
{#if identityPromptOpen && IdentityPromptLazy.current}
  <IdentityPromptLazy.current open={true} onsave={onIdentitySave} onskip={onIdentityAsked} />
{/if}
<!-- GLOBAL: MergeReview (Archie-90f1) — opened by the status strip's "Review", source-agnostic over
     however sess.session got its plural heads (a merged zip today; live sync later). -->
{#if reviewing !== null && ReviewParts.current}
  <ReviewParts.current.MergeReview cases={toReview} first={reviewing} canWrite={canWriteNow} onclose={() => (reviewing = null)} onsettled={focusUndo} status={exhibitActs.message ? exhibitUndo : undefined} />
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

  /* Fixed: the author may have scrolled far down to the card that opens. */
  .opening { position: fixed; left: 50%; bottom: var(--space-4); translate: -50% 0; z-index: 5; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-primary); }
  .opening > span { display: inline-flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-4); background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-md); animation: opening-late 0.2s 0.3s both; } /* most exhibits open sooner, with no flash of this */
  @keyframes opening-late { from { opacity: 0; } }
  .overview-stage { flex: none; min-height: 100vh; display: flex; background: var(--surface-canvas); }
  .no-canvas { display: flex; align-items: center; justify-content: center; height: 100%; padding: var(--space-8); text-align: center; font-family: var(--font-ui); font-size: 1.125rem; line-height: 1.6; color: var(--ink-canvas-secondary); }
  /* Playground banner — honest ephemerality. Warm clay-tinted card; the keep action stays a
     quiet .soft-btn (signal-orange is rationed to Publish, not spent here). */
  .playground-banner { display: flex; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-5); margin: var(--space-3) var(--space-5); background: var(--accent-3-muted); border: none; border-radius: var(--radius-md); }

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
  .cn-msg { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.6; color: var(--ink-canvas-primary); }
  .cn-x { background: none; border: none; cursor: pointer; padding: 6px var(--space-2); font-size: 1rem; color: var(--ink-canvas-secondary); }
  .cn-x:hover { color: var(--ink-canvas-primary); }
  @media (max-width: 600px) { .playground-banner { flex-wrap: wrap; gap: var(--space-2) var(--space-3); margin: var(--space-3) var(--space-4); padding: var(--space-3) var(--space-4); } .playground-banner .pg-msg { flex-basis: 100%; order: 1; } .playground-banner .pg-tag { flex: 1; } .playground-banner.reads .pg-msg { order: 0; } }
  .pg-tag { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 400; color: var(--ink-canvas-muted); }
  .pg-msg { flex: 1; font-family: var(--font-ui); font-size: 0.95rem; line-height: 1.6; color: var(--ink-canvas-secondary); }
  .pg-keep { cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 500; padding: var(--space-2) var(--space-4); background: var(--surface-canvas-raised); color: var(--ink-canvas-primary); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); transition: background 160ms ease; }
  .pg-keep:hover { background: var(--surface-canvas-overlay); }
  .pg-keep.wanted { outline: 2px solid var(--accent-2); outline-offset: 2px; }
  .pg-keep:disabled { opacity: 0.6; cursor: default; box-shadow: none; }

  /* Where the notes of a recording go, in the player's own row. */
  .tools-place { flex: none; height: 40px; background: var(--surface-canvas-raised); }

  /* Status strip (Archie-5e96 / Archie-b671) — ABSENT when idle. The ONE slim bar above the picture:
     undo and import toasts, conflicts. Canvas-toned
     (it belongs to the canvas region), a soft accent left-rule marks it live. */
  .status-strip { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2) var(--space-3); padding: var(--space-1) var(--space-5); background: var(--surface-canvas-raised); border-bottom: 1px solid var(--border-canvas); box-shadow: inset 3px 0 0 var(--accent); font-family: var(--font-ui); font-size: 0.85rem; line-height: 1.5; color: var(--ink-canvas-secondary); }
  .status-strip.problem { box-shadow: inset 3px 0 0 var(--semantic-warning); }
  .status-strip .ss-msg { flex: 0 1 auto; min-width: 0; color: var(--ink-canvas-primary); }
  .status-strip .ss-cancel { cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 500; padding: var(--space-1) var(--space-3); background: var(--surface-canvas-raised); color: var(--ink-canvas-primary); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); display: inline-flex; align-items: center; gap: var(--space-2); transition: background 160ms ease; }
  .status-strip .ss-cancel:hover { background: var(--surface-canvas-overlay); }
  .status-strip .ss-import { display: inline-flex; align-items: center; gap: var(--space-2); overflow-wrap: anywhere; }
  .status-strip .ss-merge { display: inline-flex; align-items: center; gap: var(--space-2); margin-left: auto; }

  /* (The status strip's "Adding…" ring is the shared <Spinner> primitive — see Spinner.svelte.) */

  /* The editor of one item is as high as the part of the screen that can be seen (above-keyboard.ts); the panel and the
     column scroll, and the page does not. */
  .app:has(> .body) { height: var(--seen-h, 100dvh); overflow: hidden; }
  .body { display: flex; flex: 1; min-height: 0; }
  main { flex: 1; min-width: 0; background: var(--surface-canvas); display: flex; flex-direction: column; }
  .canvas-plate { flex: 1; min-height: 0; position: relative; }
  /* The armed canvas wears its mode — soft inset accent ring + crosshair, gone on disarm (scoped to the
     plate so the ring frames the image, never the tool strip above it). */
  main.drawing .canvas-plate { cursor: crosshair; }
  main.drawing .canvas-plate::after { content: ""; position: absolute; inset: 0; pointer-events: none; z-index: 30; border-radius: var(--radius-md); box-shadow: inset 0 0 0 2px var(--accent); }
  /* Drag-and-drop import feedback over the canvas */
  main.drag-over .canvas-plate { outline: 2px dashed var(--accent-2); outline-offset: -8px; border-radius: var(--radius-md); }

  /* A small map of the picture helps when a part of it is off the screen, and only then. */
  main.whole :global(.navigator) { visibility: hidden; }
  /* While a tool is in the hand a press on a number draws too. */
  main.drawing :global(.marker-pin) { pointer-events: none; }

  /* The panel at the right: the width of the visitor's, or the author's own (ResizeDivider). */
  .panel {
    --panel-inset: var(--space-4);
    flex: none; width: var(--panel-w, clamp(300px, 27vw, 420px)); box-sizing: border-box; overflow: auto; overscroll-behavior: contain;
    padding: 0 var(--panel-inset); scroll-padding: 6rem 0 var(--space-2); /* clear of the held head */
    background: var(--surface-paper); color: var(--ink-paper-primary); border-left: 1px solid var(--border-canvas);
  }
  /* And of the row with Done, only while it is there: on a phone the panel is lower than both together. */
  .panel:has(:global(.wadm)) { scroll-padding-bottom: 4rem; }
  :global(.low) .panel { scroll-padding: var(--space-2) 0; }
  /* The item's name reads as a title, and shows its field when it is wanted. */
  .item-name { flex: 1 1 10rem; min-width: 0; box-sizing: border-box; min-height: 32px; margin-left: calc(-1 * var(--space-2)); padding: 0 var(--space-2); font-family: var(--font-heading); word-spacing: 0.08em; font-size: var(--text-lede); font-weight: 400; line-height: 1.35; color: var(--ink-paper-primary); background: transparent; border: 1px solid transparent; border-radius: var(--radius-sm); text-overflow: ellipsis; }
  .item-name:hover:not(:disabled) { border-color: var(--border-paper-emphasis); }
  .item-name:focus { outline: none; background: var(--surface-paper-card); border-color: var(--accent-2); }
  /* No room for a column: the panel has the way to the next item, and the Items page has them all. */
  @media (max-width: 999.98px) { .body > :global(.item-column) { display: none; } }
  /* The same rule as the visitor's page (reader.svelte.ts): the picture above, with a share of the height that an open
     note does not change; the panel below it scrolls. */
  @media (max-width: 559.98px), (max-width: 767.98px) and (orientation: portrait) {
    .body { flex-direction: column; }
    .body > :global(.resize-divider) { display: none; }
    main { flex: 0 0 auto; }
    .canvas-plate { flex: none; height: calc(0.45 * var(--seen-h, 100dvh)); }
    .panel { flex: 1 1 0; width: auto; min-height: 0; border-left: 0; border-top: 1px solid var(--border-canvas); }
  }
  /* The keyboard is on the screen, and a note is open: the picture with its mark, and the text. The rest waits. */
  @media (max-width: 767.98px) and (max-height: 560px) {
    .app:has(> .body :global(.wadm)) > :global(:is(header, .playground-banner:not(.reads))), .body:has(:global(.wadm)) :global(.mark-tools) { display: none; }
  }
</style>
