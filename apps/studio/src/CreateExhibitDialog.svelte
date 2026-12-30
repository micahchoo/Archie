<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface dialog
 * @composes create-exhibit
 * @variants new-exhibit, add-media
 * @constraint single-scrim invariant: opening REPLACES any prior scrimmed surface; in-surface expanding paths with <code>‹ Back</code> return
 */
  // The create/import dialog (Archie-51cc): the ONE entry point for creating an exhibit or adding media.
  // A chooser expands the picked path IN PLACE (the others disappear; `‹ Back` returns to the chooser
  // without closing the dialog). UI only: every ingest goes out through a callback prop, wired to
  // ingest-flows.ts by App.svelte/LibraryHome.svelte; the pure and DOM helpers live in
  // create-exhibit-dialog.ts and folder-drop.ts.
  //
  // Scrim/dismissal (CONTEXT.md → Surfaces): via the shared modality helper (Archie-5968) — scrim-click
  // and Esc both close the WHOLE dialog in one action (the head's Back is the return-to-
  // chooser affordance, NOT an Esc rung). No close-confirmation guard (autosave makes dismissal lossless);
  // a mid-flight IIIF check cancels cleanly on close or supersede — iiifToken discards its result AND
  // iiifAbort stops the actual network request. Focus trap + return are the helper's, not hand-rolled.
  //
  // Single-scrim invariant: this component does NOT close other surfaces itself (it doesn't know about
  // them) — the helper's `presentScrim` REPLACES whatever scrimmed surface was open (an open PropsDrawer)
  // the moment this dialog mounts, so opening it structurally closes the drawer. That is the ONE mechanism:
  // LibraryHome's openers no longer hand-close the other surface (removed as redundant, Archie-5968).
  import { tick, untrack } from "svelte";
  import type { XyzTileSource } from "@render/core";
  import MapArea from "./MapArea.svelte";
  import { BASEMAP, rememberMapArea } from "./map-area.js";
  import {
    type CreateSurfaceScope, type IiifStatus, type ManifestPreview, type PickerRow,
    surfaceTitle, createActionLabel, offersStartEmpty, offersMap, offersLink,
    pickedFromFiles, emptyPathValid, folderPathValid, iiifPathValid, looksLikeUrl, previewManifest,
    folderTitleFieldApplies, iiifTitleFieldApplies, prefillTitle, linkPathValid,
    routeCollectionPreview, checkedCount, selectedRefs, setAllChecked,
    hydrateRowLabels, skipNote, skipDetail,
    summarizeImport, summarizeFolderImport, LIBRARY_GONE, type ImportSummary,
    leftOver, newTo, buildFolderRows, selectedLinks, folderSkipNote, type FolderRow,
  } from "./create-exhibit-dialog.js";
  import { isFolderUrl, previewFolder } from "./folder-listing.js";
  import type { CollectionPreview, CollectionImportOutcome, FolderImportOutcome } from "./ingest-flows.js";
  import type { DiscoveredManifest, TraverseSkip } from "./collection-import.js";
  import { leftOutNote, type LeftOut, type ManifestPlan } from "./iiif-import.js";
  import { summarizeFolderFiles, folderGroupCount, leftOutMessage, leftOutOf, planOneExhibit, type FolderSummary } from "./folder-import.js";
  import { receiveFolderDrop } from "./folder-drop.js";
  import { isTauri, pickAndReadTauriFolder } from "./tauri-fs.js";
  import DialogHead from "./DialogHead.svelte";
  import Spinner from "./Spinner.svelte";
  // Scrimmed surface via the shared helper (Archie-5968): the hand-rolled Esc handler, Tab-trap, and
  // focus-return this dialog carried are now the ONE modality implementation. `focusFirst` stays — it is
  // surface-specific (re-focus after switching path view / a prefill open), richer than the helper's
  // generic "focus the first control", not part of the modal-open/return contract the helper owns.
  import { ask } from "./ask.js";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";

  let {
    scope = { kind: "new-exhibit" },
    here = [],
    prefillFolderFiles = null,
    takelibrary,
    oncreate,
    oncreatefromfolder,
    oncreatefromfolders,
    onimported,
    oncreatefrommanifest,
    previewcollection,
    hydratemanifest,
    oncreatefromcollection,
    onundoimport,
    onaddmap,
    onaddlink,
    onaddlinks,
    onimportmetadata,
    onclose,
  }: {
    /** Archie-beb6's scope parameter. "new-exhibit" (LibraryHome) mints a new exhibit; "add-to-exhibit"
     *  (Archie-56cf: overview + editor "+ Add media") adds into an existing one and
     *  reveals the Map path. */
    scope?: CreateSurfaceScope;
    /** The items that the exhibit has, to tell when a manifest is added a second time. */
    here?: readonly { source: string }[];
    /** Page-level folder drop (LibraryHome's drop target) hands the picked files straight in — the
     *  dialog opens already on the folder path with this folder summarized (Variant B's grafted
     *  trait). A drop onto the open dialog changes it and re-seeds; LibraryHome clears it on close. */
    prefillFolderFiles?: File[] | null;
    /** App: were these files a library that somebody sent? It is then opened, or the page says what to do. */
    takelibrary: (files: File[]) => Promise<boolean>;
    oncreate: (title: string) => void;
    /** Archie-46bf: the folder path's title arg is the editable field's value — present (non-blank)
     *  only in the single-exhibit branch of new-exhibit scope (see folderTitleFieldApplies); undefined
     *  everywhere else, so callers fall back to the folder-derived name unchanged. */
    oncreatefromfolder: (files: File[], title?: string) => void;
    /** A folder of folders becomes one exhibit for each. This dialog shows how far it is, as it does for a IIIF collection. */
    oncreatefromfolders?: ((files: File[], hooks: { signal: AbortSignal; onProgress: (done: number, total: number) => void }) => Promise<FolderImportOutcome>) | undefined;
    /** All of it went well and the dialog closes: the page says what was added, with Undo. */
    onimported?: ((what: { message: string; slugs: string[]; inOpenLibrary: () => boolean }) => void) | undefined;
    /** Archie-46bf: same title arg as oncreatefromfolder, from the IIIF path's editable field —
     *  present only in new-exhibit scope (see iiifTitleFieldApplies); undefined in add-to-exhibit
     *  scope, where callers fall back to the manifest's own label. `plan` is the previewed manifest, so
     *  the import need not download it again; the receiver owns it. */
    oncreatefrommanifest: (url: string, title?: string, plan?: ManifestPlan) => void;
    /** Collection ingest (PLAN §3–5). Optional: the new-exhibit mount passes these; the add-to-exhibit
     *  mount omits them and keeps the single-manifest preview. Collection mode needs new-exhibit scope plus
     *  previewcollection and oncreatefromcollection. `previewcollection` is ingest-flows'
     *  fetchCollectionPreview (the ONE fetch head); `hydratemanifest` is its fetchManifestPlan, used by the
     *  background label-hydration pool (absent → rows keep URL-segment fallbacks, no hydration). */
    previewcollection?: (url: string, signal?: AbortSignal) => Promise<CollectionPreview>;
    hydratemanifest?: (url: string, opts: { signal?: AbortSignal; onError?: (msg: string) => void }) => Promise<ManifestPlan | null>;
    /** Run the import for the CHECKED refs in COLLECTION ORDER (Archie-cbf6). Gets the hydration `planCache`
     *  (keyed by ref.id) so it never re-fetches a plan pulled at preview time, plus `hooks` — a `signal` the
     *  dialog's Cancel/Esc aborts, and an `onProgress(done,total)` the dialog renders live. Resolves to the
     *  batch outcome (created slugs + skips + cancelled/fatal) the dialog turns into its summary + Undo. The
     *  batch itself runs in the flow layer (App → newExhibitsFromCollection); the dialog owns only the
     *  progress/summary UI. The picker's Create button is disabled when this prop is absent. */
    oncreatefromcollection?: (
      selected: DiscoveredManifest[],
      planCache: Map<string, ManifestPlan>,
      hooks: { signal: AbortSignal; onProgress: (done: number, total: number) => void },
    ) => Promise<CollectionImportOutcome>;
    /** Undo the just-finished import batch (Archie-cbf6, PLAN §8): remove exactly the created slugs in ONE
     *  act (App → lib.removeExhibits). Fired from the summary state's "Undo import" button, which shows only
     *  when the batch committed ≥1 exhibit. Optional — wired alongside oncreatefromcollection. */
    onundoimport?: (slugs: string[]) => void;
    /** The Map path's submit (Archie-56cf — absorbed from the retired AddMapModal). Only fires in
     *  add-to-exhibit scope (offersMap); wired to ingest-flows' addMapObject. */
    onaddmap?: (m: { label: string; tileSource: XyzTileSource }) => void;
    /** The "From a link" path's submit (Archie-32e8 — restores the pre-Archie-56cf URL-add UI onto
     *  ingest-flows.ts's addObject(source, label), which survived that cut ready-made but UI-less). Only
     *  fires in add-to-exhibit scope (offersLink); label is "" when the optional field was left blank —
     *  addObject itself falls back to "Untitled object". */
    onaddlink?: (source: string, label: string) => void;
    /** The Link path's FOLDER submit (folder-by-URL): the checked picker rows as addObject-vocabulary
     *  pairs, in listing order — wired to ingest-flows' addUrlObjects (batched appends, pinned
     *  exhibit). Optional alongside onaddlink; absent → a trailing-slash URL still previews but the
     *  picker's confirm is disabled (same degrade idiom as oncreatefromcollection). */
    onaddlinks?: (links: { source: string; label: string }[]) => void;
    /** What is known about the items, from a spreadsheet (Archie-3754): it adds to items that are there, so the host offers
     *  it only for an exhibit that has some. */
    onimportmetadata?: (() => void) | undefined;
    onclose: () => void;
  } = $props();

  type PathKind = "empty" | "folder" | "iiif" | "link" | "map";
  let activePath = $state<PathKind | null>(null);
  let dialogEl = $state<HTMLElement | null>(null);

  // "Start empty" path.
  let title = $state("");

  // "From this computer" path: a whole folder or loose files.
  let folderFiles = $state<File[] | null>(null);
  let folderSummary = $state<FolderSummary | null>(null);
  let leftOutNames = $state.raw<string[]>([]);
  let folderGroups = $state(1);
  let hasFolders = $state(false); // some of the files are in a folder inside the pick
  let grouping = $state<"per-subfolder" | "flatten">("per-subfolder");
  let dropActive = $state(false);
  let dirEl = $state<HTMLInputElement | null>(null);
  let filesEl = $state<HTMLInputElement | null>(null);
  // Archie-46bf: whether the folder path's editable title field applies right now — new-exhibit scope,
  // and not the "several exhibits" grouping choice (see folderTitleFieldApplies' docstring).
  const exhibitsToMake = $derived(scope.kind === "new-exhibit" && grouping === "per-subfolder" ? Math.max(1, folderGroups) : 1);
  const folderTitleApplies = $derived(folderTitleFieldApplies(scope, folderGroups, grouping));

  // "From a IIIF link" path.
  let iiifUrl = $state("");
  let iiifStatus = $state<IiifStatus>("idle");
  let iiifMessage = $state("");
  let iiifPreview = $state<{ title: string; canvases: number; repeats: number; leftOut: LeftOut | undefined } | null>(null);
  // The plan behind iiifPreview, handed to the import. Not $state: a deep proxy would wrap every page of the
  // manifest and then end up inside the created objects.
  let iiifPlan: ManifestPlan | undefined;
  /** Some pages are in the exhibit already, and others are not. */
  const someHere = $derived(!!iiifPreview && iiifPreview.repeats > 0 && iiifPreview.repeats < iiifPreview.canvases);
  const allHere = $derived(!!iiifPreview && iiifPreview.repeats > 0 && iiifPreview.repeats === iiifPreview.canvases);
  let repeat = $state(false); // add those a second time too
  let iiifToken = 0;
  let iiifTimer: ReturnType<typeof setTimeout> | undefined;
  // The in-flight preview fetch, so close/supersede can actually stop the network request (NIT,
  // code review) rather than just discarding its result once it eventually resolves (iiifToken
  // alone already guarantees the DISCARD half of "cancels cleanly").
  let iiifAbort: AbortController | undefined;
  // Archie-46bf: whether the IIIF path's editable title field applies right now — new-exhibit scope only.
  const iiifTitleApplies = $derived(iiifTitleFieldApplies(scope));

  // ── Collection ingest (Archie-a9e2, PLAN §3–5) — the IIIF path's second face in new-exhibit scope. A
  // pasted URL that resolves to a IIIF Collection shows a checkbox picker instead of the single-manifest
  // preview. `iiifCollection` non-null IS "the picker is showing"; over-cap/error reuse the existing
  // invalid-message state (no picker). planCache accumulates background-hydrated plans, handed to the
  // confirm so import never re-fetches. All of it lives under the shared iiifToken/iiifAbort cancel
  // machinery below (a superseding keystroke / close aborts the preview AND the hydration pool).
  let iiifCollection = $state<{ rootTitle: string; rows: PickerRow[]; skips: TraverseSkip[] } | null>(null);
  let hydrationCappedOut = $state(0);
  let planCache = new Map<string, ManifestPlan>();
  // Collection mode is offered ONLY in new-exhibit scope with both wiring props present (App: Archie-cbf6).
  // Absent → the IIIF path stays exactly the single-manifest preview it is today (add-to-exhibit always).
  const collectionModeAvailable = $derived(scope.kind === "new-exhibit" && !!previewcollection && !!oncreatefromcollection);
  const checkedRowCount = $derived(iiifCollection ? checkedCount(iiifCollection.rows) : 0);
  const skipDetailText = $derived(iiifCollection ? skipDetail(iiifCollection.skips) : "");
  // The quiet, never-modal note (PLAN §2): traversal skips plus any labels the hydration cap left on a URL
  // fallback (PLAN §5). Null when there's nothing to say.
  const collectionNote = $derived.by(() => {
    if (!iiifCollection) return null;
    const parts: string[] = [];
    const s = skipNote(iiifCollection.skips);
    if (s) parts.push(s);
    if (hydrationCappedOut > 0) parts.push(`${hydrationCappedOut} label${hydrationCappedOut === 1 ? "" : "s"} not loaded`);
    return parts.length > 0 ? parts.join(" · ") : null;
  });

  // ── Import execution (Archie-cbf6, PLAN §6/§8). Once the picker's Create fires, the dialog leaves the
  // picker and drives the batch through three phases IN PLACE (no new surface — the dialog is already an
  // open, focus-trapped, action-capable scrimmed surface, so progress + summary live here rather than in a
  // toast the app has no action-capable idiom for; see the summary-vs-toast note on submitCollection):
  //   • "running" — "Importing 34 of 520…" + Cancel, live via onProgress. Esc/scrim/× route to Cancel, NOT
  //                 close (requestDismiss), so dismissing never silently orphans a running batch.
  //   • "done"    — the summary (summarizeImport) + "Undo import" (when ≥1 committed) + Done.
  // The batch runs in the flow layer (oncreatefromcollection → App → newExhibitsFromCollection); this state
  // is purely the UI. `importTotal` is captured at submit because the outcome doesn't carry it (a cancel
  // abandons un-fetched slots without recording them, so "X of N" needs N from here).
  type ImportPhase =
    | { kind: "idle" }
    | { kind: "running"; done: number; total: number }
    | { kind: "done"; summary: ImportSummary; outcome: Pick<CollectionImportOutcome, "createdSlugs" | "inOpenLibrary">; again?: { label: string; run: () => void } | undefined };
  let importPhase = $state<ImportPhase>({ kind: "idle" });
  let importAbort: AbortController | undefined;

  // "From a link" path (Archie-32e8 — restores the pre-Archie-56cf URL-add UI onto ingest-flows.ts's
  // addObject). No fetch/sniff preview here (that's what keeps this path cheap) — addObject itself does
  // the media-type sniff + best-effort image dimension probe once submitted.
  let linkUrl = $state("");
  let linkLabel = $state("");
  // Folder-by-URL (SCOPE-linked-objects.md companion): a pasted trailing-slash URL takes a ONE-fetch
  // detour — previewFolder reads the server's autoindex listing and the picker below chooses which
  // images to add (each stays a zero-copy remote reference, exactly what a single pasted link makes).
  // `linkFolder` non-null IS "the folder picker is showing" (the iiifCollection idiom); status/message
  // cover the checking/refused states; token + AbortController mirror the IIIF path's
  // supersede-and-actually-stop contract.
  let linkFolder = $state<{ rows: FolderRow[]; skippedDirs: number; skippedFiles: number } | null>(null);
  let linkStatus = $state<"idle" | "checking" | "invalid">("idle");
  let linkMessage = $state("");
  let linkToken = 0;
  let linkAbort: AbortController | undefined;
  const linkIsFolder = $derived(isFolderUrl(linkUrl));
  const linkFolderChecked = $derived(linkFolder ? checkedCount(linkFolder.rows) : 0);
  const linkFolderNote = $derived(linkFolder ? folderSkipNote(linkFolder) : null);

  /** Any keystroke/edit on the Link URL invalidates a shown folder picker or refusal — a new URL is a
   *  fresh preview (the onIiifInput rule), and the abort actually stops an in-flight listing fetch. */
  function resetLinkPreview(): void {
    linkToken++;
    linkAbort?.abort();
    linkFolder = null;
    linkStatus = "idle";
    linkMessage = "";
  }

  async function checkLinkFolder(): Promise<void> {
    const token = ++linkToken;
    linkAbort?.abort();
    linkAbort = new AbortController();
    linkFolder = null;
    linkStatus = "checking";
    linkMessage = "";
    const preview = await previewFolder(linkUrl, linkAbort.signal);
    if (token !== linkToken) return; // superseded by a newer edit/check/close — discard silently
    if (preview.status === "invalid") {
      linkStatus = "invalid";
      linkMessage = preview.message;
      return;
    }
    linkStatus = "idle";
    linkFolder = {
      rows: buildFolderRows(preview.listing.entries),
      skippedDirs: preview.listing.skippedDirs,
      skippedFiles: preview.listing.skippedFiles,
    };
  }

  function submitLinkFolder(): void {
    if (!linkFolder || linkFolderChecked === 0 || !onaddlinks) return;
    onaddlinks(selectedLinks(linkFolder.rows));
    close();
  }

  // ── "Map" path (Archie-56cf): a name and an area (MapArea) make a tileSource descriptor for onaddmap (= ingest-flows'
  // addMapObject). It starts with the area of the last map, or with the whole world.
  let mapLabel = $state("");
  let mapSource = $state.raw<XyzTileSource | null>(null); // null = not an area that can be shown
  function submitMap() {
    if (!mapSource) return;
    rememberMapArea(mapSource);
    onaddmap?.({ label: mapLabel.trim() || `${BASEMAP.name} map`, tileSource: mapSource });
    close();
  }

  function resetAll() {
    activePath = null;
    title = "";
    folderFiles = null;
    folderSummary = null;
    folderGroups = 1;
    grouping = "per-subfolder";
    iiifUrl = "";
    iiifPlan = undefined;
    iiifStatus = "idle";
    iiifMessage = "";
    iiifPreview = null;
    iiifCollection = null;
    hydrationCappedOut = 0;
    planCache = new Map();
    iiifToken++;
    clearTimeout(iiifTimer);
    iiifAbort?.abort();
    iiifAbort = undefined;
    // Import phase (Archie-cbf6) — abort any batch left running from a previous open (belt-and-braces; a
    // running batch is normally cancelled via requestDismiss before close), then clear to idle.
    importAbort?.abort();
    importAbort = undefined;
    importPhase = { kind: "idle" };
    // Link path
    linkUrl = "";
    linkLabel = "";
    resetLinkPreview();
    // Map path
    mapLabel = "";
  }

  function clearFolderPick() {
    // A title that Archie suggested goes with the pick it came from. A typed one stays.
    if (folderSummary && title === folderSummary.name) title = "";
    folderFiles = null;
    folderSummary = null;
  }

  async function receiveFiles(files: File[]) {
    if (await takelibrary(files)) close();
    else applyFolderFiles(files);
  }
  /** `unread`: files that the desktop app saw in the folder and did not read, because Archie does not take them. */
  function applyFolderFiles(files: File[], unread: string[] = []) {
    clearFolderPick();
    folderFiles = files;
    const picked = pickedFromFiles(files);
    leftOutNames = [...leftOutOf(picked), ...unread];
    folderSummary = summarizeFolderFiles(picked);
    folderGroups = folderGroupCount(picked);
    hasFolders = planOneExhibit(picked).some((p) => p.folder);
    grouping = "per-subfolder";
    // Archie-46bf: prefill from the pick's name — user edit wins (prefillTitle only overwrites an
    // EMPTY title), so picking again after typing a custom title doesn't clobber it. Several loose files
    // have no name, so the title stays empty: it also makes the exhibit's permanent address.
    title = prefillTitle(title, folderSummary.name);
    void focusFirst(); // the button that was pressed is gone; several loose files need a title next
  }

  async function focusFirst() {
    await tick();
    const el = dialogEl?.querySelector<HTMLElement>(".path-card, .field input");
    if (el) el.focus();
    else dialogEl?.focus();
  }

  // Seeds every path's transient state on mount, and again when a page-level folder drop lands while the
  // dialog is open — a stale IIIF preview or half-picked folder must never bleed into the new pick. The
  // drop seeds straight into the folder path with its summary already computed (skips the dropzone step).
  // Untracked: the body reads and writes `title`, which would otherwise make the effect re-run itself.
  $effect(() => {
    const files = prefillFolderFiles;
    untrack(() => {
      if (importPhase.kind === "running") return; // a folder that is dropped now must not stop the one that comes in
      resetAll();
      if (files && files.length > 0) {
        activePath = "folder";
        applyFolderFiles(files);
      }
      void focusFirst();
    });
  });

  // Esc/scrim-click both route here through the shared helper (onClose: requestDismiss): the WHOLE dialog
  // closes in one action (the head's Back is the return-to-chooser affordance, not an Esc rung). No close
  // confirmation — autosave makes it lossless. A mid-flight IIIF check cancels cleanly (discard + abort);
  // focus-return to the opener is the helper's job now.
  function close() {
    clearTimeout(iiifTimer);
    iiifToken++; // discards any in-flight IIIF check's result — the "cancels cleanly" contract
    iiifAbort?.abort(); // and actually stops the network request, not just its result
    linkToken++; // same contract for an in-flight folder-listing check
    linkAbort?.abort();
    onclose();
  }
  // The dismissal fork (Archie-cbf6, §Surfaces dismissal contract). Esc / scrim-click / × all route here.
  // While a batch is RUNNING, dismissing must NOT close-and-orphan it — it aborts the batch instead (same
  // as the Cancel button); the batch then resolves cancelled and the summary shows, from which a second
  // dismiss closes normally. In every other phase (picker, or the finished summary), dismiss closes.
  //
  // Modality contract tension (documented, not currently reachable): the running branch cancels but does NOT
  // flip the parent `open` bool, so this dialog stays mounted. modality's ScrimHandle.onClose is ALSO how a
  // NEWLY-presenting scrimmed surface REPLACES this one (presentScrim fires the incumbent's onClose) — if
  // that fired mid-import it would cancel the batch (correct) yet leave this panel mounted beside the new
  // surface, breaking the single-scrim invariant. It can't happen today: a running import is scrimmed +
  // focus-trapped, so nothing behind it can open another scrimmed surface. If a non-UI trigger ever could,
  // this needs a phase-aware split (distinguish user-dismiss from replace) — a real change, not a one-liner,
  // so it's deliberately left as this note rather than speculative code.
  function requestDismiss() {
    if (importPhase.kind === "running") { cancelImport(); return; }
    close();
  }

  /** Back is pressed by habit, also where Esc or × is a decision. So it does not stop an import, and it asks before what was
   *  chosen or typed goes. */
  let asking = false;
  function mayBack(): boolean {
    if (importPhase.kind === "running") return false;
    const chosen = importPhase.kind === "idle" && (folderFiles !== null || [title, iiifUrl, linkUrl].some((text) => text.trim() !== ""));
    if (chosen && !asking) {
      asking = true;
      void ask("Close this window? What you chose and typed in it goes.").then((yes) => { if (yes) requestDismiss(); }).finally(() => { asking = false; });
    }
    return !chosen;
  }

  function selectPath(p: PathKind) {
    activePath = p;
    void focusFirst();
  }
  function backToMenu() {
    clearFolderPick(); // so that the next visit offers both files and a folder again
    activePath = null;
    void focusFirst();
  }

  /** In a field of one line, as a form does it. Each act looks first whether its button is on. */
  const onEnter = (act: () => void) => (e: KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); act(); } };

  function submitEmpty() {
    if (!emptyPathValid(title)) return;
    oncreate(title.trim());
    close();
  }

  function submitFolder() {
    if (!folderFiles || !folderPathValid(folderSummary, folderTitleApplies, title)) return;
    if (exhibitsToMake > 1 && oncreatefromfolders) { void runFolders(folderFiles, oncreatefromfolders); return; }
    oncreatefromfolder(folderFiles, folderTitleApplies ? title.trim() : undefined);
    close();
  }
  async function runFolders(files: File[], run: NonNullable<typeof oncreatefromfolders>) {
    const total = exhibitsToMake;
    importAbort = new AbortController();
    importPhase = { kind: "running", done: 0, total };
    const outcome = await run(files, {
      signal: importAbort.signal,
      onProgress: (done, t) => { if (importPhase.kind === "running") importPhase = { kind: "running", done, total: t }; },
    }).catch((e: unknown): FolderImportOutcome => {
      // It never throws, but the code that does it may not have loaded.
      console.error("[create-dialog] the folders were not imported", e);
      return { createdSlugs: [], files: 0, advice: [], troubles: [], cut: null, cancelled: false, fatal: String(e), inOpenLibrary: () => true };
    });
    const summary = summarizeFolderImport(outcome, total);
    if (summary.tone === "success" && onimported) {
      onimported({ message: summary.headline, slugs: outcome.createdSlugs, inOpenLibrary: outcome.inOpenLibrary });
      close();
    } else importPhase = { kind: "done", summary, outcome };
  }

  function submitIiif() {
    if (!iiifPathValid(iiifStatus, iiifTitleApplies, title)) return;
    const plan = iiifPlan && someHere && !repeat ? newTo(here, iiifPlan) : iiifPlan;
    iiifPlan = undefined; // one use: the import takes the plan's arrays over
    oncreatefrommanifest(iiifUrl.trim(), iiifTitleApplies ? title.trim() : undefined, plan);
    close();
  }

  function submitLink() {
    if (!linkPathValid(linkUrl) || linkStatus === "checking") return;
    // A trailing-slash URL is a FOLDER: the primary action becomes "find its images" (one listing
    // fetch → picker), not an immediate add — submitLinkFolder does the adding once rows are chosen.
    if (linkIsFolder) {
      void checkLinkFolder();
      return;
    }
    onaddlink?.(linkUrl.trim(), linkLabel.trim());
    close();
  }

  function onIiifInput(v: string) {
    iiifUrl = v;
    iiifPlan = undefined;
    clearTimeout(iiifTimer);
    iiifAbort?.abort(); // a newer keystroke supersedes any check already in flight (preview AND hydration)
    // Any keystroke invalidates a shown picker and its hydration cache — a new URL is a fresh preview.
    iiifCollection = null;
    hydrationCappedOut = 0;
    planCache = new Map();
    const trimmed = v.trim();
    if (!trimmed) {
      iiifStatus = "idle";
      iiifMessage = "";
      iiifPreview = null;
      iiifToken++;
      return;
    }
    if (!looksLikeUrl(trimmed)) {
      iiifStatus = "invalid";
      iiifMessage = "That doesn't look like a link yet.";
      iiifPreview = null;
      iiifToken++;
      return;
    }
    iiifStatus = "checking";
    iiifMessage = "";
    iiifPreview = null;
    const myToken = ++iiifToken;
    iiifTimer = setTimeout(() => void runIiifCheck(trimmed, myToken), 500);
  }
  // Apply a single-manifest previewManifest result to the manifest-preview state (the pre-Archie-a9e2
  // behaviour) — reused by both the legacy path and the collection route's `manifest` fall-through.
  function applyManifestResult(result: ManifestPreview) {
    repeat = false;
    if (result.status === "valid") {
      iiifStatus = "valid";
      iiifPreview = { title: result.title, canvases: result.canvases, repeats: result.canvases - newTo(here, result.plan).objects.length, leftOut: result.plan.leftOut };
      iiifPlan = result.plan;
      // Archie-46bf: prefill from the manifest's label — user edit wins (see applyFolderFiles).
      title = prefillTitle(title, result.title);
    } else {
      iiifStatus = "invalid";
      iiifMessage = result.message;
    }
  }
  async function runIiifCheck(url: string, myToken: number) {
    const controller = new AbortController();
    iiifAbort = controller;
    // New-exhibit scope with collection wiring: route through the ONE fetch head (fetchCollectionPreview,
    // Archie-656a). A `manifest` result now CARRIES the parsed plan (Archie-cbf6 / D2), so its title+count
    // render straight from that plan — no second fetch of the same URL via previewManifest.
    if (collectionModeAvailable && previewcollection) {
      const preview = await previewcollection(url, controller.signal);
      if (myToken !== iiifToken) return; // a newer keystroke (or a close) superseded this check
      const route = routeCollectionPreview(preview);
      if (route.kind === "aborted") return; // discard silently — no state change (PLAN §5)
      if (route.kind === "error" || route.kind === "over-cap") {
        applyManifestResult({ status: "invalid", message: route.message });
        return;
      }
      if (route.kind === "manifest") {
        applyManifestResult({ status: "valid", title: route.plan.title, canvases: route.plan.objects.length, plan: route.plan });
        return;
      }
      iiifStatus = "idle";
      iiifCollection = { rootTitle: route.rootTitle, rows: route.rows, skips: route.skips };
      // Background label hydration (PLAN §5) — fire-and-forget, abort-aware (shares controller.signal),
      // alerts suppressed inside the pool. Mutate the PROXIED rows (via iiifCollection.rows) so in-place
      // label updates stay reactive.
      if (hydratemanifest) {
        const rows = iiifCollection.rows;
        void hydrateRowLabels(rows, planCache, hydratemanifest, { signal: controller.signal }).then((s) => {
          if (myToken === iiifToken) hydrationCappedOut = s.cappedOut;
        });
      }
      return;
    }
    // Single-manifest preview for add-to-exhibit scope (and any new-exhibit paste without collection
    // wiring): the ONLY path that still fetches via previewManifest. The
    // collection-mode manifest branch above consumes the carried plan instead (Archie-cbf6 D2).
    const result = await previewManifest(url, controller.signal);
    if (myToken !== iiifToken) return; // a newer keystroke (or a close) superseded this check
    applyManifestResult(result);
  }
  // Collection picker confirm → run the import (Archie-cbf6). Leave the picker for the "running" phase,
  // drive progress live via onProgress, then land on the summary. The dialog stays OPEN across the batch;
  // the summary state (not a toast) carries the outcome + Undo, because the app has no action-capable toast
  // idiom (ctx.alert is a blocking window.alert that can't hold an "Undo" button) and the dialog is already
  // the natural, focus-trapped, action-capable home for it — no new floating chrome invented (§Surfaces).
  // `before`: what an earlier try brought. The summary and Undo are then about both.
  async function submitCollection(selected: DiscoveredManifest[], before?: { outcome: CollectionImportOutcome; total: number }) {
    if (!oncreatefromcollection || selected.length === 0) return;
    const total = before?.total ?? selected.length;
    importAbort = new AbortController();
    importPhase = { kind: "running", done: 0, total: selected.length };
    let outcome: CollectionImportOutcome;
    try {
      outcome = await oncreatefromcollection(selected, planCache, {
        signal: importAbort.signal,
        onProgress: (done, t) => { if (importPhase.kind === "running") importPhase = { kind: "running", done, total: t }; },
      });
    } catch (e) {
      // The batch (newExhibitsFromCollection) NEVER throws today — it always resolves a summary. This guard
      // is cheap insurance against a future wiring change that could reject: without it, importPhase would
      // stick at "running" forever (an unclosable modal with a dead Cancel). Map any rejection to a fatal
      // summary the user can dismiss. The created slugs are unknown on a throw → empty (so no Undo offered).
      const message = e instanceof Error ? e.message : String(e);
      outcome = { createdSlugs: [], skipped: [], incomplete: [], cancelled: false, fatal: message, inOpenLibrary: () => true };
    }
    const left = leftOver(selected, outcome);
    const both = before ? { ...outcome, createdSlugs: [...before.outcome.createdSlugs, ...outcome.createdSlugs], incomplete: [...before.outcome.incomplete, ...outcome.incomplete] } : outcome;
    importPhase = {
      kind: "done", summary: summarizeImport(both, total), outcome: both,
      again: left.length === 0 || outcome.takenOver || !both.inOpenLibrary() ? undefined : {
        label: outcome.cancelled ? `Add the other ${left.length}` : `Try ${left.length === 1 ? "it" : `the ${left.length}`} again`,
        run: () => {
          if (both.inOpenLibrary()) void submitCollection(left, { outcome: both, total });
          else importPhase = { kind: "done", summary: LIBRARY_GONE, outcome: both };
        },
      },
    };
  }
  // Cancel a running import — abort the batch's signal (it checks between jobs/commits, keeps the committed
  // prefix, and resolves cancelled). submitCollection's await then flips to the summary. Also the target of
  // Esc/scrim/× while running (requestDismiss), so dismissing a running batch cancels rather than orphans it.
  function cancelImport() {
    importAbort?.abort();
  }
  // "Undo import" (PLAN §8): remove exactly the batch's created slugs in ONE act (App → lib.removeExhibits),
  // then close. No confirm — this reverses the user's own just-finished action on freshly-minted exhibits
  // they're looking at (matches undo semantics; the two-step confirm guards deleting PRE-EXISTING work, not
  // undoing a fresh import). Shown only when the batch committed ≥1 exhibit. An open that began before the
  // import can end while this summary is on screen: then it removes nothing, and the summary says why.
  function undoImport() {
    if (importPhase.kind !== "done") return;
    const { outcome } = importPhase;
    if (!outcome.inOpenLibrary()) { importPhase = { kind: "done", summary: LIBRARY_GONE, outcome }; return; }
    onundoimport?.(outcome.createdSlugs);
    close();
  }
  function selectAllRows(checked: boolean) {
    if (iiifCollection) setAllChecked(iiifCollection.rows, checked);
  }

  // Archie-ce7a: desktop takes the NATIVE directory dialog, never the hidden <input webkitdirectory>.
  // WebKitGTK does not implement `webkitdirectory`, so that input degrades to a single-FILE picker and
  // the user's folder pick arrives as one file (the "Adding … 1 of 1" symptom). Same isTauri() branch
  // folder-backend.ts's pickFolderBinding uses for the project-binding picker; the two folder-picking surfaces
  // reaching for two different mechanisms was the defect.
  // Loose files use the plain file input everywhere.
  async function pickFolder() {
    if (isTauri()) {
      let picked: Awaited<ReturnType<typeof pickAndReadTauriFolder>>;
      try {
        picked = await pickAndReadTauriFolder();
      } catch (err) {
        console.error("[create-dialog] native folder pick failed", err);
        window.alert("Couldn't read that folder.");
        return;
      }
      if (picked === null) return; // cancelled — distinct from a folder holding no importable media
      if (picked.files.length > 0) applyFolderFiles(picked.files, picked.leftOut);
      else window.alert(["That folder has no images, audio or video in it.", ...(picked.leftOut.length > 0 ? [leftOutMessage(picked.leftOut)] : []), "If somebody sent you a library, open it from the Library menu."].join(" "));
      // Same skip-and-tally surfacing the drop path uses (Archie-bf5b) — an unreadable entry must
      // shrink the import visibly, not silently.
      if (picked.skipped > 0) window.alert(`${picked.skipped} item${picked.skipped === 1 ? "" : "s"} couldn't be added.`);
      return;
    }
    dirEl?.click();
  }
  function onFilesChange(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    if (el.files?.length) void receiveFiles(Array.from(el.files));
    el.value = "";
  }
  async function onDrop(e: DragEvent) {
    e.preventDefault();
    dropActive = false;
    await receiveFolderDrop(e, (files) => void receiveFiles(files));
  }
</script>

<!-- Sibling scrim + dialog (PropsDrawer/TutorialModal's shape): the panel needs no click-stop
     handler since a click inside it never bubbles to a non-ancestor sibling. -->
<div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div class="dialog canvas-dialog" bind:this={dialogEl} role="dialog" aria-modal="true" aria-label={surfaceTitle(scope)} tabindex="-1"
  use:scrimmed={{ onClose: requestDismiss, mayBack }} onkeydown={trapFocus}>
  {#if importPhase.kind === "running"}
    <!-- Import in flight (Archie-cbf6, PLAN §6). The dialog is committed to the batch: no path chooser,
         just live progress + Cancel. Esc/scrim/× route to Cancel (requestDismiss), never a silent close. -->
    <DialogHead title="Importing…" />
    <div class="import-progress" role="status">
      <Spinner size={16} />
      <span class="ip-count">{importPhase.done} of {importPhase.total} exhibits</span>
    </div>
    <div class="actions">
      <button type="button" class="btn btn-ghost" data-one-press onclick={cancelImport}>Stop</button>
    </div>
  {:else if importPhase.kind === "done"}
    <!-- Import summary (Archie-cbf6, PLAN §6/§8): outcome copy + per-failure lines (truncated past 10) +
         "Undo import" (removes exactly the created slugs) when the batch committed anything. -->
    {@const s = importPhase.summary}
    <DialogHead title={s.title} onclose={close} />
    <p class="import-summary" class:is-error={s.tone === "fatal" || (s.tone === "partial" && s.createdCount === 0)}>{s.headline}</p>
    {#snippet lineList(lines: string[], overflow: number)}
      <ul class="import-failures">
        {#each lines as line}<li>{line}</li>{/each}
        {#if overflow > 0}<li class="if-more">…and {overflow} more</li>{/if}
      </ul>
    {/snippet}
    {#if s.failures.length > 0}{@render lineList(s.failures, s.overflow)}{/if}
    {#if s.leftOut}
      <p class="import-summary">{s.leftOut.total}</p>
      {@render lineList(s.leftOut.lines, s.leftOut.overflow)}
    {/if}
    <div class="actions">
      {#if s.createdCount && onundoimport}
        <button type="button" class="btn btn-ghost" data-one-press onclick={undoImport}>Undo import</button>
      {:else if s.createdCount === 0}
        <button type="button" class="btn btn-ghost" onclick={() => (importPhase = { kind: "idle" })}>Back</button>
      {/if}
      {#if importPhase.again}<button type="button" class="btn btn-ghost" onclick={importPhase.again.run}>{importPhase.again.label}</button>{/if}
      <button type="button" class="btn btn-primary" onclick={close}>Done</button>
    </div>
  {:else if activePath === null}
    <DialogHead title={surfaceTitle(scope)} onclose={close} />
    <div class="path-cards">
      {#if offersStartEmpty(scope)}
        <button type="button" class="path-card" onclick={() => selectPath("empty")}>
          <span class="glyph" aria-hidden="true"><Icon of={icon.plus} /></span>
          <span class="p-title">Start empty</span>
          <span class="p-desc">Begin with a blank exhibit and add media as you go.</span>
        </button>
      {/if}
      <button type="button" class="path-card" onclick={() => selectPath("folder")}>
        <span class="glyph" aria-hidden="true"><Icon of={icon.folderOpen} /></span>
        <span class="p-title">From this computer</span>
        <span class="p-desc">Choose images, audio, or video — or a whole folder. Each file becomes an item.</span>
      </button>
      <button type="button" class="path-card" onclick={() => selectPath("iiif")}>
        <span class="glyph" aria-hidden="true"><Icon of={icon.link} /></span>
        <span class="p-title">From a IIIF link</span>
        <span class="p-desc">Paste a IIIF link (from a library or museum site) and Archie fetches its pages for you.</span>
      </button>
      {#if offersLink(scope)}
        <button type="button" class="path-card" onclick={() => selectPath("link")}>
          <span class="glyph" aria-hidden="true"><Icon of={icon.arrowUpRight} /></span>
          <span class="p-title">From a link</span>
          <span class="p-desc">Add a picture, audio, or video that lives at a web address — it stays there; Archie only keeps the link.</span>
        </button>
      {/if}
      {#if offersMap(scope)}
        <button type="button" class="path-card" onclick={() => selectPath("map")}>
          <span class="glyph" aria-hidden="true"><Icon of={icon.mapPin} /></span>
          <span class="p-title">A map</span>
          <span class="p-desc">Add a world map as a place to annotate — pick a basemap and the area visitors see.</span>
        </button>
      {/if}
    </div>
    {#if onimportmetadata}
      <p class="about-items">Are the names, dates and credits of these items in a spreadsheet? <button type="button" class="text-link" onclick={onimportmetadata}>Import metadata…</button></p>
    {/if}
  {:else}
    <DialogHead onback={backToMenu} onclose={close} title={activePath === "empty" ? "Start empty" : activePath === "folder" ? "From this computer" : activePath === "iiif" ? "From a IIIF link" : activePath === "link" ? "From a link" : "Add a map"} />

    {#if activePath === "empty"}
      <div class="field">
        <label class="field-head" for="createTitle">Exhibit title</label>
        <input dir="auto" id="createTitle" type="text" onkeydown={onEnter(submitEmpty)} bind:value={title} placeholder="e.g. Our village in 1930" autocomplete="off" />
      </div>
      <div class="actions">
        <button type="button" class="btn btn-ghost" onclick={close}>Cancel</button>
        <button type="button" class="btn btn-primary" disabled={!emptyPathValid(title)} onclick={submitEmpty}>{createActionLabel(scope)}</button>
      </div>
    {:else if activePath === "folder"}
      {#if folderSummary}
        <div class="folder-summary">
          <span class="fs-icon" aria-hidden="true"><Icon of={icon.folderOpen} /></span>
          <span class="fs-text">
            <span class="fs-name" dir="auto">{folderSummary.name || `${folderSummary.total} files`}</span>
            <span class="fs-counts">{folderSummary.images} image{folderSummary.images === 1 ? "" : "s"} · {folderSummary.audio} audio · {folderSummary.video} video</span>
          </span>
          {#if folderSummary.fromFolder}
            <button type="button" class="text-link fs-change" onclick={pickFolder}>Change folder…</button>
          {:else}
            <button type="button" class="text-link fs-change" onclick={() => filesEl?.click()}>Change files…</button>
          {/if}
        </div>
        {#if folderSummary.total === 0}
          <p class="empty-folder-note">No images, audio, or video found {folderSummary.fromFolder ? "in that folder" : "in those files"}.</p>
        {/if}
        {#if leftOutNames.length > 0}<p class="collection-note">{leftOutMessage(leftOutNames)}</p>{/if}
        {#if folderSummary.total > 0}
          {#if folderGroups > 1 && scope.kind === "new-exhibit"}
            <!-- Progressive disclosure (Archie-8482): only shown once the folder actually holds
                 media subfolders — a flat folder never sees a choice with nothing to choose between.
                 New-exhibit scope only: per-subfolder split makes SEVERAL exhibits, which is
                 meaningless when adding INTO one exhibit (Archie-56cf) — there, every file lands here. -->
            <fieldset class="grouping-choice">
              <!-- Lead with the outcome, not a subfolder count (code review S2): folderGroups is
                   planFolderImportGroups().length, which also counts a loose-top-level-files group
                   as one — "N subfolders" over-counts whenever loose media sits alongside a real
                   subfolder. "N exhibits" is unambiguous either way. -->
              <legend class="field-head">This will create {exhibitsToMake === 1 ? "1 exhibit" : `${exhibitsToMake} exhibits`}</legend>
              <label class="grouping-option">
                <input type="radio" name="grouping" checked={grouping === "per-subfolder"} onchange={() => (grouping = "per-subfolder")} />
                One exhibit per subfolder ({folderGroups})
              </label>
              <label class="grouping-option">
                <input type="radio" name="grouping" checked={grouping === "flatten"} onchange={() => (grouping = "flatten")} />
                One exhibit from everything
              </label>
            </fieldset>
          {/if}
          {#if hasFolders && exhibitsToMake === 1}<p class="collection-note">The items come in folder by folder. Each keeps the name of its folder in its details.</p>{/if}
          {#if folderTitleApplies}
            <!-- Archie-46bf: restores the approved prototype's editable title (prototypes/create-surface/app.js
                 pathFolderHtml) — hidden only in the "one exhibit per subfolder" branch just above, where a
                 single title is semantically inapplicable (folderTitleFieldApplies). -->
            <div class="field">
              <label class="field-head" for="titleFolder">Exhibit title</label>
              <input dir="auto" id="titleFolder" type="text" onkeydown={onEnter(submitFolder)} bind:value={title} placeholder="e.g. Our village in 1930" autocomplete="off" />
              {#if folderSummary.name}
                <span class="f-hint">We used the {folderSummary.fromFolder ? "folder" : "file"}'s name — change it if you like.</span>
              {/if}
            </div>
          {/if}
        {/if}
      {:else}
        <div
          class="dropzone"
          role="presentation"
          class:dragover={dropActive}
          ondragover={(e) => {
            e.preventDefault();
            dropActive = true;
          }}
          ondragleave={() => (dropActive = false)}
          ondrop={onDrop}
        >
          <span class="dz-title">Drag images or a folder here</span>
          <span class="dz-or">or</span>
          <span class="dz-choices">
            <button type="button" class="btn btn-ghost" onclick={() => filesEl?.click()}>Choose images</button>
            <button type="button" class="btn btn-ghost" onclick={pickFolder}>Choose a folder</button>
          </span>
          <span class="dz-hint">You can choose audio and video too. Archie puts the files in reading order automatically.</span>
        </div>
      {/if}
      <input bind:this={dirEl} type="file" webkitdirectory style="display:none" aria-label="Choose a folder of media" onchange={onFilesChange} />
      <!-- No `accept`: a system picker that does not know a type (.tiff, .avif, .opus) would hide the file. The
           summary counts only what can be added, as it does for a folder. -->
      <input bind:this={filesEl} type="file" multiple style="display:none" aria-label="Choose images" onchange={onFilesChange} />
      <div class="actions">
        <button type="button" class="btn btn-ghost" onclick={close}>Cancel</button>
        <button type="button" class="btn btn-primary" disabled={!folderPathValid(folderSummary, folderTitleApplies, title)} onclick={submitFolder}>{createActionLabel(scope, exhibitsToMake)}</button>
      </div>
    {:else if activePath === "iiif"}
      <div class="field" class:has-success={iiifStatus === "valid"} class:has-error={iiifStatus === "invalid"}>
        <label class="field-head" for="iiifUrl">IIIF link</label>
        <input dir="auto"
          id="iiifUrl"
          type="url"
          placeholder="https://…/manifest.json"
          value={iiifUrl}
          oninput={(e) => onIiifInput((e.currentTarget as HTMLInputElement).value)}
          autocomplete="off"
        />
        <span class="f-hint">A IIIF link (from a library or museum site) points at a set of pages Archie can import.</span>
        {#if iiifStatus === "checking"}
          <div class="iiif-status checking"><Spinner size={12} /> Checking that link…</div>
        {:else if iiifStatus === "valid" && iiifPreview}
          <div class="iiif-status valid">Found it.</div>
          <div class="manifest-preview">
            <span class="mp-thumb" aria-hidden="true"></span>
            <span class="mp-text">
              <span class="mp-label" dir="auto">{iiifPreview.title}</span>
              <span class="mp-count">{iiifPreview.canvases} canvas{iiifPreview.canvases === 1 ? "" : "es"}</span>
            </span>
          </div>
          {#if iiifPreview.leftOut}<p class="collection-note">{leftOutNote(iiifPreview.leftOut)}</p>{/if}
          {#if allHere}
            <p class="collection-note">{iiifPreview.canvases === 1 ? "This item is" : `These ${iiifPreview.canvases} items are`} already here.</p>
          {:else if someHere}
            <p class="collection-note">{iiifPreview.repeats} of these {iiifPreview.canvases} items {iiifPreview.repeats === 1 ? "is" : "are"} already here.</p>
            <label class="grouping-option"><input type="checkbox" bind:checked={repeat} /> Add {iiifPreview.repeats === 1 ? "that one" : `those ${iiifPreview.repeats}`} again too</label>
          {/if}
        {:else if iiifStatus === "invalid" && iiifMessage}
          <div class="iiif-status invalid" role="alert">{iiifMessage}</div>
        {/if}
      </div>
      {#if iiifCollection}
        <!-- Collection picker (Archie-a9e2, PLAN §3): the pasted URL is a IIIF Collection — pick which of
             its manifests become exhibits. No editable title field here (PLAN §4 — each exhibit takes its
             own manifest label). -->
        <div class="collection-head">
          <span class="ch-title">{iiifCollection.rootTitle}</span>
          <span class="ch-count">{checkedRowCount} exhibit{checkedRowCount === 1 ? "" : "s"} will be created</span>
        </div>
        {#if collectionNote}
          {#if skipDetailText}
            <!-- Skip-reason detail is a keyboard/SR-reachable disclosure, not a hover-only title
                 (Archie-cbf6 D1 / rev-picker): the per-reason breakdown must be readable without a mouse. -->
            <details class="collection-note">
              <summary>{collectionNote}</summary>
              <p class="cn-detail">{skipDetailText}</p>
            </details>
          {:else}
            <p class="collection-note">{collectionNote}</p>
          {/if}
        {/if}
        <div class="picker-controls">
          <span class="pc-count">{checkedRowCount} of {iiifCollection.rows.length} selected</span>
          <button type="button" class="text-link pc-link" onclick={() => selectAllRows(true)}>Select all</button>
          <span class="pc-sep" aria-hidden="true">·</span>
          <button type="button" class="text-link pc-link" onclick={() => selectAllRows(false)}>Select none</button>
        </div>
        <ul class="picker-list" aria-label="Manifests to import as exhibits">
          {#each iiifCollection.rows as row (row.ref.id)}
            <li>
              <label class="picker-row">
                <input type="checkbox" bind:checked={row.checked} />
                <span class="pr-text">
                  <span class="pr-label" dir="auto">{row.label}</span>
                  {#if row.context}<span class="pr-context">{row.context}</span>{/if}
                </span>
              </label>
            </li>
          {/each}
        </ul>
        <div class="actions">
          <button type="button" class="btn btn-ghost" onclick={close}>Cancel</button>
          <button type="button" class="btn btn-primary" disabled={checkedRowCount === 0 || !oncreatefromcollection} onclick={() => void submitCollection(selectedRefs(iiifCollection!.rows))}>Create {checkedRowCount} exhibit{checkedRowCount === 1 ? "" : "s"}</button>
        </div>
      {:else}
        {#if iiifTitleApplies && iiifStatus === "valid"}
          <!-- Archie-46bf: restores the approved prototype's editable title (prototypes/create-surface/app.js
               pathIiifHtml), prefilled from the validated manifest's label once a check succeeds. -->
          <div class="field">
            <label class="field-head" for="titleIiif">Exhibit title</label>
            <input dir="auto" id="titleIiif" type="text" onkeydown={onEnter(submitIiif)} bind:value={title} placeholder="e.g. Our village in 1930" autocomplete="off" />
            <span class="f-hint">We used the manifest's label — change it if you like.</span>
          </div>
        {/if}
        <div class="actions">
          <button type="button" class="btn btn-ghost" onclick={close}>Cancel</button>
          <button type="button" class="btn btn-primary" disabled={!iiifPathValid(iiifStatus, iiifTitleApplies, title)} onclick={submitIiif}>{allHere ? "Add again" : createActionLabel(scope)}</button>
        </div>
      {/if}
    {:else if activePath === "link"}
      <!-- "From a link" (Archie-32e8, restoring the pre-Archie-56cf URL-add UI onto ingest-flows.ts's
           addObject) — a URL field + an optional label, no preview: addObject itself sniffs media type
           and best-effort probes image dimensions once submitted. A trailing-slash URL is the FOLDER
           detour (folder-by-URL): one listing fetch, then a picker mirroring the collection picker's
           grammar — see checkLinkFolder/submitLinkFolder above. -->
      <div class="field">
        <label class="field-head" for="linkUrl">Link</label>
        <input dir="auto" id="linkUrl" type="url" bind:value={linkUrl} oninput={resetLinkPreview} placeholder="https://…/image.jpg" autocomplete="off" />
        <span class="f-hint">Add a picture, audio, or video that lives at a web address — it stays there; Archie only keeps the link. Paste a folder address ending in “/” to pick from everything inside it.</span>
      </div>
      {#if linkFolder}
        <!-- Folder picker: the pasted folder's direct-child images, all checked by default (adding the
             folder is the intent; unchecking is the exception — the collection picker's rule). Confirm
             emits {source,label} pairs upward; per-file labels come from filenames, so the single Label
             field below is hidden in this state (it names ONE object, and this adds many). -->
        <div class="collection-head">
          <span class="ch-title">{linkFolder.rows.length} image{linkFolder.rows.length === 1 ? "" : "s"} found</span>
          <span class="ch-count">{linkFolderChecked} will be added</span>
        </div>
        {#if linkFolderNote}
          <p class="collection-note">{linkFolderNote}</p>
        {/if}
        <div class="picker-controls">
          <span class="pc-count">{linkFolderChecked} of {linkFolder.rows.length} selected</span>
          <button type="button" class="text-link pc-link" onclick={() => linkFolder && setAllChecked(linkFolder.rows, true)}>Select all</button>
          <span class="pc-sep" aria-hidden="true">·</span>
          <button type="button" class="text-link pc-link" onclick={() => linkFolder && setAllChecked(linkFolder.rows, false)}>Select none</button>
        </div>
        <ul class="picker-list" aria-label="Images to add">
          {#each linkFolder.rows as row (row.entry.url)}
            <li>
              <label class="picker-row">
                <input type="checkbox" bind:checked={row.checked} />
                <span class="pr-text"><span class="pr-label" dir="auto">{row.entry.name}</span></span>
              </label>
            </li>
          {/each}
        </ul>
        <div class="actions">
          <button type="button" class="btn btn-ghost" onclick={close}>Cancel</button>
          <button type="button" class="btn btn-primary" disabled={linkFolderChecked === 0 || !onaddlinks} onclick={submitLinkFolder}>Add {linkFolderChecked} image{linkFolderChecked === 1 ? "" : "s"}</button>
        </div>
      {:else}
        {#if !linkIsFolder}
          <div class="field">
            <label class="field-head" for="linkLabel">Label (optional)</label>
            <input dir="auto" id="linkLabel" type="text" onkeydown={onEnter(submitLink)} bind:value={linkLabel} placeholder="e.g. Herbal folio 12r" autocomplete="off" />
          </div>
        {/if}
        {#if linkStatus === "checking"}
          <div class="iiif-status checking" role="status"><Spinner size={12} /> Reading the folder’s listing…</div>
        {:else if linkStatus === "invalid" && linkMessage}
          <div class="iiif-status invalid" role="alert">{linkMessage}</div>
        {/if}
        <div class="actions">
          <button type="button" class="btn btn-ghost" onclick={close}>Cancel</button>
          <button type="button" class="btn btn-primary" disabled={!linkPathValid(linkUrl) || linkStatus === "checking"} onclick={submitLink}>{linkIsFolder ? "Find images" : createActionLabel(scope)}</button>
        </div>
      {/if}
    {:else}
      <div class="field">
        <label class="field-head" for="mapName">Name</label>
        <input dir="auto" id="mapName" type="text" onkeydown={onEnter(submitMap)} bind:value={mapLabel} placeholder={`${BASEMAP.name} map`} autocomplete="off" />
      </div>
      <MapArea bind:source={mapSource} />
      <div class="actions">
        <button type="button" class="btn btn-ghost" onclick={close}>Cancel</button>
        <button type="button" class="btn btn-primary" disabled={!mapSource} onclick={submitMap}>{createActionLabel(scope)}</button>
      </div>
    {/if}
  {/if}
</div>

<style>
  /* The rest of the dialog's look is .canvas-dialog in atmosphere.css. */
  .dialog {
    width: min(640px, 92vw);
  }

  .about-items { margin: var(--space-4) 0 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.5; color: var(--ink-canvas-secondary); }
  .path-cards {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--space-4);
  }
  @media (max-width: 640px) {
    .path-cards {
      grid-template-columns: 1fr;
    }
  }
  .path-card {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
    text-align: left;
    padding: var(--space-4);
    min-height: 8.5rem;
    background: var(--surface-canvas-overlay);
    border: 1px solid var(--border-canvas);
    border-radius: var(--radius-md);
    cursor: pointer;
    transition: border-color 160ms ease, transform 160ms ease;
  }
  .path-card:hover {
    border-color: var(--accent);
  }
  .path-card .glyph {
    width: 2rem;
    height: 2rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 0.9rem;
    color: var(--accent);
    background: var(--accent-muted);
    border-radius: var(--radius-sm);
  }
  .path-card .p-title {
    font-family: var(--font-ui);
    font-weight: 600;
    font-size: var(--text-note);
    color: var(--ink-canvas-primary);
  }
  .path-card .p-desc {
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
    line-height: 1.45;
    color: var(--ink-canvas-secondary);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin-bottom: var(--space-4);
  }
  .field .f-hint {
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
    color: var(--ink-canvas-secondary);
  }
  .field.has-error input {
    border-color: var(--semantic-error);
  }
  .field.has-success input {
    border-color: var(--semantic-success);
  }

  .dropzone {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    padding: var(--space-8) var(--space-5);
    text-align: center;
    border: 2px dashed var(--border-canvas-emphasis);
    border-radius: var(--radius-md);
    transition: border-color 160ms ease, background 160ms ease;
  }
  .dropzone.dragover {
    border-color: var(--accent);
    background: var(--accent-muted);
  }
  .dropzone .dz-title {
    font-family: var(--font-ui);
    font-size: var(--text-note);
    color: var(--ink-canvas-primary);
  }
  .dropzone .dz-or {
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
    color: var(--ink-canvas-muted);
  }
  .dropzone .dz-choices {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--space-2);
  }
  .dropzone .dz-hint {
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
    color: var(--ink-canvas-secondary);
    max-width: 26rem;
  }

  .folder-summary {
    display: flex;
    align-items: center;
    gap: var(--space-4);
    padding: var(--space-4);
    background: var(--surface-canvas-overlay);
    border-radius: var(--radius-md);
    margin-bottom: var(--space-4);
  }
  .folder-summary .fs-icon {
    width: 2.4rem;
    height: 2.4rem;
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--accent-muted);
    color: var(--accent);
    border-radius: var(--radius-sm);
    font-size: 1.1rem;
  }
  .folder-summary .fs-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .folder-summary .fs-name {
    font-family: var(--font-ui);
    font-weight: 600;
    font-size: var(--text-note);
  }
  .folder-summary .fs-counts {
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
    color: var(--ink-canvas-secondary);
  }
  /* Chrome comes from .text-link; only the placement + UI face are local. */
  .folder-summary .fs-change {
    margin-left: auto;
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
  }
  .empty-folder-note {
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
    color: var(--semantic-error);
    margin: 0 0 var(--space-4);
  }

  .grouping-choice {
    border: 1px solid var(--border-canvas);
    border-radius: var(--radius-md);
    padding: var(--space-3) var(--space-4) var(--space-4);
    margin: 0 0 var(--space-4);
  }
  .grouping-choice legend {
    padding: 0 var(--space-1);
  }
  .grouping-option {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-family: var(--font-ui);
    font-size: var(--text-ui-sm);
    color: var(--ink-canvas-primary);
    padding: var(--space-1) 0;
    cursor: pointer;
  }

  .iiif-status {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
  }
  .iiif-status.checking {
    color: var(--ink-canvas-secondary);
  }
  .iiif-status.valid {
    color: var(--semantic-success);
  }
  .iiif-status.invalid {
    color: var(--semantic-error);
  }
  .manifest-preview {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4);
    background: var(--surface-canvas-overlay);
    border-radius: var(--radius-md);
    margin-top: var(--space-2);
    box-shadow: inset 3px 0 0 var(--semantic-success);
  }
  .manifest-preview .mp-thumb {
    width: 2.6rem;
    height: 3.4rem;
    flex: none;
    border-radius: var(--radius);
    background: linear-gradient(160deg, #d8cfbd, #b9ae95);
  }
  .manifest-preview .mp-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .manifest-preview .mp-label {
    font-family: var(--font-ui);
    font-weight: 600;
    font-size: var(--text-ui-sm);
  }
  .manifest-preview .mp-count {
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
    color: var(--ink-canvas-secondary);
  }

  /* ── Collection picker (Archie-a9e2) — the IIIF path's second face. */
  .collection-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-3);
    margin-bottom: var(--space-2);
  }
  .collection-head .ch-title {
    font-family: var(--font-ui);
    font-weight: 600;
    font-size: var(--text-note);
    color: var(--ink-canvas-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .collection-head .ch-count {
    flex: none;
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
    color: var(--ink-canvas-secondary);
  }
  .collection-note {
    margin: 0 0 var(--space-2);
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
    color: var(--ink-canvas-secondary);
  }
  /* Skip-detail disclosure (Archie-cbf6 D1): the summary is the quiet note, the detail expands on click/Enter. */
  details.collection-note > summary {
    cursor: pointer;
    list-style-position: inside;
  }
  details.collection-note .cn-detail {
    margin: var(--space-1) 0 0 var(--space-3);
    color: var(--ink-canvas-muted);
  }
  .picker-controls {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin-bottom: var(--space-2);
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
  }
  .picker-controls .pc-count {
    color: var(--ink-canvas-muted);
    margin-right: auto;
  }
  /* Chrome comes from .text-link; only the UI face is local. */
  .picker-controls .pc-link {
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
  }
  .picker-controls .pc-sep {
    color: var(--ink-canvas-muted);
  }
  .picker-list {
    list-style: none;
    margin: 0 0 var(--space-4);
    padding: var(--space-1);
    max-height: 18rem;
    overflow-y: auto;
    border: 1px solid var(--border-canvas);
    border-radius: var(--radius-md);
    background: var(--surface-canvas-overlay);
  }
  .picker-row {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .picker-row:hover {
    background: var(--surface-canvas-raised);
  }
  .picker-row input[type="checkbox"] {
    margin-top: 2px;
    flex: none;
  }
  .picker-row .pr-text {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }
  .picker-row .pr-label {
    font-family: var(--font-ui);
    font-size: var(--text-ui-sm);
    color: var(--ink-canvas-primary);
    word-break: break-word;
  }
  .picker-row .pr-context {
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
    color: var(--ink-canvas-muted);
  }

  /* ── Import progress + summary (Archie-cbf6). */
  .import-progress {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-5) var(--space-4);
    font-family: var(--font-ui);
    font-size: var(--text-note);
    color: var(--ink-canvas-primary);
  }
  .import-summary {
    margin: 0 0 var(--space-3);
    font-family: var(--font-ui);
    font-size: var(--text-note);
    line-height: 1.5;
    color: var(--ink-canvas-primary);
  }
  .import-summary.is-error {
    color: var(--semantic-error);
  }
  .import-failures {
    list-style: none;
    margin: 0 0 var(--space-4);
    padding: var(--space-2) var(--space-3);
    max-height: 16rem;
    overflow-y: auto;
    border: 1px solid var(--border-canvas);
    border-radius: var(--radius-md);
    background: var(--surface-canvas-overlay);
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
    color: var(--ink-canvas-secondary);
  }
  .import-failures li {
    padding: 2px 0;
    word-break: break-word;
  }
  .import-failures .if-more {
    color: var(--ink-canvas-muted);
    font-style: italic;
  }
</style>
