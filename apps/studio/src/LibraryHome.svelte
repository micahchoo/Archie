<script lang="ts">
/**
 * @surface gallery
 * @composes HeaderActions, GalleryWall, GalleryThumb, CreateExhibitDialog, BulkRightsDialog, DetailsEditor, PropsDrawer
 * @variants populated, empty; bound, unbound; binding states (idle/busy/error)
 * @constraint where the library is and if it is safe is said once, by App's SafetyState in the header; the acts on the whole library are App's row of actions, with a menu from here
 */
  // Studio Library home (Q-7 "Library" — the authoring index). The curator's table of works in
  // progress: each exhibit is a plate on the dark light table; the bar above them starts a new one.
  // Authoring counterpart to the Viewer's Gallery (which is the published, visitor-facing wall).
  //
  // The header has the places of an exhibit's header (ExhibitHeader): the name, the save status, the acts on the
  // whole library, and below them the ways to look at it.
  import type { ExhibitMeta } from "./store.js";
  import type { Binding, MetadataEntry, RecentProject, RightsFields } from "@render/core";
  import { lazyComponent } from "./lazy.svelte.js";
  import type { RightsFieldsPatch } from "./bulk-rights.js";
  import { rightsOf } from "./rights-of.js";
  import type { CollectionPreview, CollectionImportOutcome } from "./ingest-flows.js";
  import type { DiscoveredManifest } from "./collection-import.js";
  import type { ManifestPlan } from "./iiif-import.js";
  import HeaderActions from "./HeaderActions.svelte";
  import type { MenuAct } from "./Menu.svelte";
  import GalleryThumb from "./GalleryThumb.svelte";
  import GalleryWall from "./GalleryWall.svelte";
  import { onMount, tick, untrack, type Snippet } from "svelte";
  import { flattenLibraryImages, coverOf, countByExhibit, filterExhibits, filterImages, whyFound, createSearchDebouncer } from "./gallery-data.js";
  import { examplesDefaultOpen, partitionExhibits, sortExhibits, type LibraryPlace } from "./library-home.js";
  import { applyClick, selectAll, selectableSlugs, reconcileSelection, type ClickMods } from "./library-selection.js";
  import { modality } from "./modality.svelte";
  import { typingInField } from "./shortcuts.js";
  import { isTauri } from "./tauri-fs.js";
  import { viewPrefs, type LibrarySort, type OverviewDensity } from "./view-prefs.svelte.js";
  import { receiveFolderDrop } from "./folder-drop.js";

  // Closed drawers and dialogs are not part of the library's first paint. Load each surface only
  // after its trigger is used so the landing bundle contains the cards and controls it actually shows.
  const DetailsEditorLazy = lazyComponent(() => import("./DetailsEditor.svelte"));
  const PropsDrawerLazy = lazyComponent(() => import("./PropsDrawer.svelte"));
  const CreateExhibitDialogLazy = lazyComponent(() => import("./CreateExhibitDialog.svelte"));
  const BulkRightsDialogLazy = lazyComponent(() => import("./BulkRightsDialog.svelte"));

  let {
    exhibits,
    freshness = {},
    onopen,
    oncreate,
    oncreatefromfolder,
    oncreatefrommanifest,
    previewcollection,
    hydratemanifest,
    oncreatefromcollection,
    onundoimport,
    isTemplate,
    readOnly = false,
    binding,
    bindingBusy,
    safety,
    actions,
    opening = false,
    recents,
    onopenproject,
    onopenrecent,
    onforgetrecent,
    onclose,
    rights,
    onrights,
    onmetadata,
    libTitle,
    librarySummary,
    ontitle,
    onsummary,
    onbulkrights,
    ondelete,
    undoNote,
    onopenobject,
    identity = "",
    onidentity,
    gallerySearch = $bindable(""),
    cameFrom,
  }: {
    exhibits: ExhibitMeta[];
    /** "2 new notes" per exhibit slug (Archie-abf9, decision Archie-d71c part 3c) — an
     *  app-local watermark read by App (import-freshness.ts), already resolved to display copy or null
     *  (absent = no import has ever happened for that exhibit, or nothing new since the last one). */
    freshness?: Record<string, string | null>;
    onopen: (slug: string) => void;
    oncreate: (title: string) => void;
    /** A whole media folder (images, audio, video) becomes a new exhibit (contributor-broadening ① — Archie-e1d6).
     *  `title` (Archie-46bf) is the create dialog's optional editable-title override, passed through unchanged. */
    oncreatefromfolder: (files: File[], title?: string) => void;
    /** A pasted IIIF manifest URL becomes a new exhibit (contributor-broadening ② — Archie-bc01).
     *  `title` (Archie-46bf) is the create dialog's optional editable-title override, passed through unchanged. */
    oncreatefrommanifest: (url: string, title?: string, plan?: ManifestPlan) => void;
    /** Collection import (Archie-a9e2 / Archie-cbf6, PLAN §5–8) — threaded straight to the new-exhibit dialog.
     *  `previewcollection` = ingest-flows' fetchCollectionPreview (the ONE fetch head); `hydratemanifest` =
     *  its fetchManifestPlan (background label hydration); `oncreatefromcollection` runs the batch (App →
     *  newExhibitsFromCollection) and resolves the outcome the dialog turns into progress + summary;
     *  `onundoimport` removes the batch's created slugs in one act (App → removeExhibitsById, the full
     *  per-slug teardown — an imported exhibit may be annotated before Undo is clicked). */
    previewcollection: (url: string, signal?: AbortSignal) => Promise<CollectionPreview>;
    hydratemanifest: (url: string, opts: { signal?: AbortSignal; onError?: (msg: string) => void }) => Promise<ManifestPlan | null>;
    oncreatefromcollection: (
      selected: DiscoveredManifest[],
      planCache: Map<string, ManifestPlan>,
      hooks: { signal: AbortSignal; onProgress: (done: number, total: number) => void },
    ) => Promise<CollectionImportOutcome>;
    onundoimport: (slugs: string[]) => void;
    /** Is this exhibit a bundled example (a template — playground, not saved)? Marks it in the grid. */
    isTemplate: (slug: string) => boolean;
    /** Another tab holds the writer lock — SafetyState yields to it (UX-CRITIQUE O2). */
    readOnly?: boolean;
    /** Where this library's canonical bytes live (unbound / folder / file). */
    binding: Binding;
    /** A Save/Open is in flight — disable the chrome. */
    bindingBusy: boolean;
    /** App's save status: the one of every header. */
    safety: Snippet;
    /** App's row of acts on the library. It takes the ones that only this page has, for one menu. */
    actions: Snippet<[library: readonly MenuAct[]]>;
    /** An exhibit is on its way and will replace this screen, so nothing may be started here. */
    opening?: boolean;
    recents: RecentProject[];
    onopenproject: () => void;
    onopenrecent: (r: RecentProject) => void;
    onforgetrecent: (r: RecentProject) => void;
    onclose: () => void;
    /** Library-level credit/license (rights grill Q6) — edited via the header → drawer. */
    rights: RightsFields;
    onrights: (next: RightsFields) => void;
    /** Persist the LIBRARY's Dublin Core entries (Archie-458e) — its own callback, NOT folded into
     *  onrights, whose patch is keyed to rights+requiredStatement (Archie-5a9b clobber audit). */
    onmetadata: (next: MetadataEntry[]) => void;
    /** Library identity (Phase 4): title + description, editable in the same drawer. */
    libTitle?: string;
    librarySummary?: string;
    ontitle: (v: string) => void;
    onsummary: (v: string) => void;
    /** Bulk rights edit (Phase 2, §9): apply ONE license/credit patch to the selected exhibits at once.
     *  Only the gated fields are in the patch (see bulk-rights.ts) — App applies it, with an Undo. */
    onbulkrights: (slugs: string[], patch: RightsFieldsPatch) => void;
    /** Ask to delete these exhibits (App: the question, the teardown and the Undo). Never a template: those are
     *  not selectable (selectableSlugs), and their About page has no Delete. */
    ondelete: (slugs: string[]) => void;
    /** What was just deleted or changed, with its Undo. */
    undoNote?: Snippet | undefined;
    /** All-images wall click-through (Phase 3.2): open an object in ITS exhibit's editor. App owns the
     *  cross-exhibit navigation (openExhibit → object → editor); this only signals which object. */
    onopenobject: (slug: string, objId: string) => void;
    /** Local display name (Archie-2bf1) — "" = anonymous/never chosen. The PERMANENT counterpart to the
     *  lazy IdentityPrompt: always editable here, never gated on a trigger. Persisted as archie.displayName.v1. */
    identity?: string;
    onidentity: (name: string) => void;
    // --- Transient screen state (ADR-0024 #6). The search text is bindable so App remembers it within the
    // session (the library is one place; App-level state survives this component's remount, resets on load).
    // (The Exhibits/All-images lens is a PERSISTED view preference owned elsewhere — not bindable here.) ---
    /** The shared search box text (filters the active view). */
    gallerySearch?: string;
    /** Where the person was on this page, and the exhibit (or the media item on the wall) they opened from it. */
    cameFrom?: LibraryPlace | undefined;
  } = $props();

  // Archie's Back returns to the exhibit, as the browser's does. The scroll place first, so that nothing moves; then
  // the card has the focus, and comes into view if a new sort order has put it somewhere else.
  onMount(() => {
    if (!cameFrom) return;
    window.scrollTo(0, cameFrom.top);
    const at = `[data-exhibit="${CSS.escape(cameFrom.slug)}"]`;
    const left = (cameFrom.objectId !== undefined && document.querySelector<HTMLElement>(`.tile${at}[data-object="${CSS.escape(cameFrom.objectId)}"]`))
      || document.querySelector<HTMLElement>(at);
    left?.focus({ preventScroll: true });
    left?.scrollIntoView({ block: "nearest" });
  });

  let rightsOpen = $state(false);
  // Both parts of a drawer at once: the markup asks for the second only after it has the first.
  $effect(() => { if (rightsOpen) { PropsDrawerLazy.preload(); DetailsEditorLazy.preload(); } });
  // Archie-2308: own exhibits lead the browsing grid; bundled Examples sit in their
  // own collapsible shelf below (pure split lives in library-home.ts, same reasoning as gallery-data.ts —
  // headless-testable, one definition). A typed search (below) renders one flat "Exhibits (n)" group
  // instead — splitting matches by shelf would fragment a query's results across two headers for no gain.
  // Sort and View are view preferences, like the lens. They apply only where their controls are offered, from two
  // own exhibits up, so a remembered choice never arranges a library that does not say so. View is the overview's
  // own mode and density in one control: the bar has no room for two.
  const canArrange = $derived(exhibits.filter((e) => !isTemplate(e.slug)).length > 1);
  const sorted = $derived(sortExhibits(exhibits, canArrange ? viewPrefs.librarySort : "library"));
  const view = $derived(!canArrange ? "comfortable" : viewPrefs.overviewMode === "list" ? "list" : viewPrefs.overviewDensity);
  const shelves = $derived(partitionExhibits(sorted, isTemplate));
  const ownExhibits = $derived(shelves.own);
  const exampleExhibits = $derived(viewPrefs.examplesHidden ? [] : shelves.examples);
  // Seeded once from the pure predicate (library-home.ts) — expanded while the user owns nothing, so the
  // playground is what they see first. A later manual toggle is the user's own call from then on, never
  // silently re-decided by a render some unrelated prop change triggers — `untrack` says that on purpose
  // (else Svelte's state_referenced_locally check flags the intentional one-time read as a likely bug).
  let examplesOpen = $state(untrack(() => examplesDefaultOpen(exhibits.filter((e) => !isTemplate(e.slug)).length) || (!!cameFrom && isTemplate(cameFrom.slug))));

  let recentsOpen = $state(false);
  let main: HTMLElement;
  function toggleRecents() {
    recentsOpen = !recentsOpen;
    if (recentsOpen) void tick().then(() => main.querySelector<HTMLElement>(".recent")?.focus());
  }
  /** Away for good, with the way back in the menu, which therefore gets the focus. */
  function hideExamples() {
    viewPrefs.setExamplesHidden(true);
    main.querySelector<HTMLElement>("[data-own-details]")?.focus();
  }
  // What a person can do with the library as a whole, beside Preview, Publish and Export.
  const libraryActs = $derived<MenuAct[]>([
    { label: "Open a library…", run: onopenproject, disabled: bindingBusy || readOnly },
    ...(recents.length > 0 ? [{ label: recentsOpen ? "Close recent libraries" : "Recent libraries…", run: toggleRecents }] : []),
    ...(binding.kind !== "unbound" ? [{ label: `Stop saving to this ${binding.kind}`, run: onclose, disabled: bindingBusy || readOnly }] : []),
    { label: "Library details…", run: () => (rightsOpen = true) },
    ...(shelves.examples.length > 0 && viewPrefs.examplesHidden ? [{ label: "Show examples", run: () => { viewPrefs.setExamplesHidden(false); examplesOpen = true; } }] : []),
  ]);

  // Unified search (Archie-2308): the box always filters BOTH corpora — filterExhibits/filterImages via
  // the shared matchesTitle primitive. The lens (below) governs BROWSING only, while the query is empty;
  // a non-empty query renders BOTH result groups regardless of lens (W7's silent scope switch eliminated —
  // Archie-2308 resolution). While a search is live, the lens' place in the bar holds the way to each group.
  // The lens is a persisted VIEW PREFERENCE (Archie-a9fc / CONTEXT.md Navigation § "View preference") — last choice wins and survives app restarts, read through the same shared store as
  // ExhibitOverview's Grid/List toggle. `gallerySearch` is a bindable prop (transient screen state,
  // ADR-0024 #6 — see $props above), never persisted. The wall reads the library LIVE (flatten OPFS meta)
  // — never the baked images.json (unpublished edits would make it stale).
  //
  // GUARD (code review, Archie-a9fc follow-up): persistence made "wall" reachable with nothing to show it —
  // on the pre-persistence base, galleryView reset to "exhibits" every mount, so a bound-but-empty library
  // (0 exhibits) could never land on "wall". Now the last-picked lens survives across libraries/restarts,
  // so a fresh/emptied library opened while "wall" is persisted would hide BOTH the gallery-bar toggle
  // (gated on exhibits.length > 0) AND the {:else} create-exhibit form (gated on galleryView !== "wall") —
  // stranding the user with no way back to "exhibits" or to create one. Read is guarded to fall back to
  // "exhibits" whenever there's no media to show ("wall" with nothing to browse is never a real choice);
  // writes still go to viewPrefs.setGalleryView unguarded, so the true preference is preserved for when
  // there IS something to show again. allImages.length > 0 implies exhibits.length > 0, so this single
  // check covers both the dead-end and the toggle-hidden case.
  const ownImages = $derived(flattenLibraryImages(ownExhibits));
  const exampleImages = $derived(flattenLibraryImages(exampleExhibits));
  const allImages = $derived([...ownImages, ...exampleImages]);
  const galleryView = $derived(allImages.length > 0 ? viewPrefs.galleryView : "exhibits");

  // PERF (scale/library-search): at 10k Objects, filterImages recomputing on EVERY keystroke is the
  // expensive part of typing, not updating the box. `gallerySearch` itself stays instant (the input
  // reads/writes it every keystroke, so typing never feels laggy and App still gets the live value for
  // its cross-remount memory — see the prop doc above); the FILTER inputs read a separately-DEBOUNCED `filterQuery` instead, coalescing a burst of keystrokes into
  // one recompute (mirrors library-meta.svelte.ts's schedulePersist / CreateExhibitDialog's iiifTimer idiom:
  // an explicit handler + a closured timer, not an $effect). Clearing the box resets immediately (no reason
  // to wait to show "everything" again) — createSearchDebouncer's contract. Seeded via `untrack` (like
  // examplesOpen above): gallerySearch can already be non-empty on mount (App remembers it across a
  // remount), and this is a deliberate one-time snapshot, not a live binding.
  let filterQuery = $state(untrack(() => gallerySearch));
  const searchDebouncer = createSearchDebouncer((q) => { filterQuery = q; void showFromStart(); });
  $effect(() => () => searchDebouncer.cancel()); // no committing into a destroyed component
  function onGallerySearchInput(e: Event) {
    const v = (e.currentTarget as HTMLInputElement).value;
    gallerySearch = v;
    searchDebouncer.schedule(v);
  }

  // The bar works from any depth, so what it shows can be replaced far down the page. Start the new set at
  // its first item; otherwise the browser leaves the person somewhere in the middle of it.
  let libraryBar = $state<HTMLElement>();
  async function showFromStart() {
    await tick();
    const first = libraryBar?.nextElementSibling;
    if (!libraryBar || !first) return;
    const hidden = first.getBoundingClientRect().top - libraryBar.getBoundingClientRect().bottom;
    if (hidden < 0) window.scrollBy(0, hidden);
  }
  /** To one of the two groups that a search found, past however many the other one has. */
  function showGroup(id: string) {
    const head = document.getElementById(id);
    head?.scrollIntoView();
    head?.focus({ preventScroll: true });
  }
  function clearSearch() {
    gallerySearch = "";
    searchDebouncer.schedule("");
    searchInput?.focus();
  }
  let searchInput = $state<HTMLInputElement>();
  function setLens(view: "exhibits" | "wall") {
    viewPrefs.setGalleryView(view);
    void showFromStart();
  }
  function setSort(e: Event) {
    viewPrefs.setLibrarySort((e.currentTarget as HTMLSelectElement).value as LibrarySort);
    void showFromStart();
  }
  function setView(e: Event) {
    const v = (e.currentTarget as HTMLSelectElement).value as "list" | OverviewDensity;
    viewPrefs.setOverviewMode(v === "list" ? "list" : "grid");
    if (v !== "list") viewPrefs.setOverviewDensity(v);
    void showFromStart();
  }

  const shownImages = $derived(filterImages(allImages, filterQuery));
  // One letter finds thousands of images, and each letter would draw them all. The first two rows or so say if the
  // search is right; the person asks for the rest.
  const FIRST_FOUND = 24;
  let allFoundFor = $state(""); // the search whose images are all asked for
  const foundImages = $derived(allFoundFor === filterQuery ? shownImages : shownImages.slice(0, FIRST_FOUND));
  const mediaHits = $derived(countByExhibit(filterQuery.trim() ? shownImages : []));
  const shownExhibits = $derived([ownExhibits, exampleExhibits].flatMap((shelf) => filterExhibits(shelf, filterQuery, mediaHits)));
  // Unified search (Archie-2308): a non-empty (debounced) query switches BOTH the bar (the now-moot lens
  // becomes the way to each group of results) and the body (renders both result groups) into "search results" mode, regardless of the persisted
  // lens. Gated on filterQuery (not the raw gallerySearch) so this mode-switch never outpaces the filtered
  // results it's supposed to be showing — flipping on the instant keystroke would otherwise render the
  // "results" chrome around a still-stale (pre-debounce) shownExhibits/shownImages for one frame.
  const hasQuery = $derived(filterQuery.trim() !== "");

  // The overview's words for the same state. Delete and Open would touch the writing tab's stored work.
  const readOnlyWhy = $derived(readOnly ? "Read-only — take over editing (banner above) to make changes." : undefined);

  // --- Exhibit multi-select (SCALE-GALLERY Phase 2, ledgers/PLAN-collection-import.md §9). Transient
  // SCREEN STATE (CONTEXT.md → Navigation): never part of a place, never persisted, discarded when this
  // component unmounts (opening an exhibit / a fresh load resets it) — unlike gallerySearch, which App
  // remembers across the remount. Selection lives HERE (not App); bulk actions hand App the slugs
  // through onbulkrights / ondelete. The GRAMMAR is the shared reducer (library-selection.ts →
  // overview-selection.ts): NO second idiom. ---
  let selection = $state<Set<string>>(new Set());
  let selAnchor = $state<string | null>(null);
  let selectMode = $state(false);

  // `shownExhibits` is what is on the screen, in display order, and `selectableSlugs` drops templates from it.
  // So a shift-range or Select all after a search takes only the filtered, own exhibits (§9).
  const selectable = $derived(selectableSlugs(shownExhibits, isTemplate));
  // Exhibit selection only applies where exhibit cards are on screen — the All-images wall (no query) shows
  // media, not exhibits, so Select is hidden there.
  const exhibitsShown = $derived(hasQuery || galleryView !== "wall");
  // ONE source of truth (review FIX 3): when an exhibit disappears under a live
  // selection, prune it out of the selection STATE itself — not just a derived view — so the count, the
  // card `selected` marks, the Esc rung, and the bulk actions all read the same `selection`. Guarded
  // by selectionChanged so it only writes when something was actually dropped (no self-triggering loop).
  $effect(() => {
    if (selection.size === 0) return;
    const r = reconcileSelection({ selection, anchor: selAnchor }, exhibits.map((e) => e.slug));
    if (r.selectionChanged) { selection = r.state.selection; selAnchor = r.state.anchor; }
  });
  const selectedCount = $derived(selection.size);

  // Bulk rights edit (Phase 2, §9 / Archie-d2cc): a scrimmed dialog scoped to the selection. `rightsOf`
  // projects each selected exhibit to its RightsFields so the dialog can show the current spread
  // (all-agree / mixed / none) and the apply never blanks an untouched field. Transient screen state, like
  // the selection itself. Selection PERSISTS after an apply (the user may run more bulk actions).
  let bulkRightsOpen = $state(false);
  const selectedRights = $derived(exhibits.filter((e) => selection.has(e.slug)).map(rightsOf));
  function applyBulkRights(patch: RightsFieldsPatch) {
    onbulkrights([...selection], patch);
  }

  function applyCardSelect(slug: string, mods: ClickMods) {
    const r = applyClick({ selection, anchor: selAnchor }, slug, mods, selectable);
    selection = r.selection;
    selAnchor = r.anchor;
  }
  // Card-click routing, mirroring ExhibitOverview.onPlateClick's grammar: select-mode → plain click TOGGLES
  // (meta: !shift so it accumulates like a checkbox), shift ranges; off-mode → the primary gesture is
  // UNBROKEN (plain click opens the exhibit), and ⌘/ctrl- or shift-click is the power path that selects
  // without first flipping the mode. Templates (Examples) are NOT selectable — an unsaved playground has
  // nothing a bulk delete/rights-edit could act on — so a click on one only ever opens it (off-mode), and
  // is inert in select-mode; it never toggles.
  function onCardClick(ex: ExhibitMeta, e: MouseEvent) {
    const mods: ClickMods = { meta: e.metaKey || e.ctrlKey, shift: e.shiftKey };
    if (isTemplate(ex.slug)) {
      if (!selectMode && !mods.meta && !mods.shift) onopen(ex.slug);
      return;
    }
    if (selectMode) { e.preventDefault(); applyCardSelect(ex.slug, { meta: !mods.shift, shift: mods.shift }); return; }
    if (mods.meta || mods.shift) { e.preventDefault(); applyCardSelect(ex.slug, mods); return; }
    onopen(ex.slug);
  }
  function clearLibrarySelection() { selection = new Set(); selAnchor = null; }
  function selectAllInView() {
    const r = selectAll(selectable);
    selection = r.selection;
    selAnchor = r.anchor;
  }
  function toggleSelectMode() { selectMode = !selectMode; if (!selectMode) clearLibrarySelection(); }

  // Keyboard: Esc clears the selection first, then leaves select-mode (CONTEXT.md dismissal contract — Esc
  // clears an active selection before anything else), and ⌘/Ctrl-A selects all selectable-in-view (the same
  // search-respecting Select-all the bar button runs). Bail when ANY scrim/floater is up (review FIX 2):
  // App's scrim gate only preventDefaults Esc, so `e.defaultPrevented` wouldn't stop ⌘A leaking behind an
  // App-owned scrim (shortcuts sheet / tutorial / publish) reachable at library scale — checking the shared
  // `modality` store covers every scrim, App-owned or local, for every key. App's overview ⌘A / Esc rungs
  // are view-gated OFF at the library scale, so there is no double-handling of the keys we do act on.
  function onSelectionKey(e: KeyboardEvent) {
    if (e.defaultPrevented || modality.hasScrim || modality.hasFloater) return;
    if (e.key === "Escape") {
      if (selection.size > 0) { e.preventDefault(); clearLibrarySelection(); return; }
      if (selectMode) { e.preventDefault(); selectMode = false; }
      return;
    }
    // ⌘A gated on exhibitsShown (review FIX 1): on the All-images wall there are no exhibit cards, so
    // arming select-mode over an invisible set would be a phantom selection.
    if ((e.metaKey || e.ctrlKey) && (e.key === "a" || e.key === "A") && !typingInField(e) && exhibitsShown && selectable.length > 0) {
      e.preventDefault();
      if (!selectMode) selectMode = true;
      selectAllInView();
    }
  }

  // The create/import dialog (Archie-51cc, decided by Archie-8482/Archie-beb6).
  // `createPrefillFolder` carries a page-level folder drop's files straight into the
  // dialog's folder path (Variant B's grafted trait); openCreate() clears it for a plain button-open.
  let createOpen = $state(false);
  let createPrefillFolder = $state<File[] | null>(null);
  // Single-scrim invariant (CONTEXT.md → Surfaces): just open the dialog — the modality helper's
  // `presentScrim` REPLACES any open PropsDrawer on mount, so no opener hand-closes the other surface.
  // Hand-closing would return focus to the drawer's opener instead of the page (Archie-5968).
  function openCreate(prefill: File[] | null = null) {
    createPrefillFolder = prefill;
    createOpen = true;
  }

  // Page-level folder drop (Archie-8482 "B's best trait grafted"): dropping a folder anywhere on
  // the Library scale opens the create dialog pre-populated on the folder path, skipping the
  // in-dialog dropzone step. Lives here (not App.svelte) — this is a Library-scale affordance, not
  // an editor one.
  let libraryDragOver = $state(false);
  async function onLibraryDrop(e: DragEvent) {
    e.preventDefault();
    libraryDragOver = false;
    await receiveFolderDrop(e, openCreate);
  }

  // How long ago, for a last change and a last opening. After a month a number of days says less than the date.
  function ago(ms: number): string {
    const s = Math.max(1, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return "just now";
    const m = Math.round(s / 60); if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60); if (h < 24) return `${h} hr ago`;
    const d = Math.round(h / 24); if (d < 31) return `${d} day${d === 1 ? "" : "s"} ago`;
    return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  }
</script>

<svelte:window onkeydown={onSelectionKey} />

<main
  bind:this={main}
  class="library"
  inert={opening}
  class:drag-over={libraryDragOver}
  ondragover={(e) => { e.preventDefault(); libraryDragOver = true; }}
  ondragleave={(e) => { if (e.target === e.currentTarget) libraryDragOver = false; }}
  ondrop={onLibraryDrop}
>
  <header>
    <div class="titles">
      <p class="eyebrow">Archie Studio</p>
      <h1>{libTitle && libTitle.trim() ? libTitle : "Library"}</h1>
    </div>
    <div class="safety">{@render safety()}</div>
    <HeaderActions>{@render actions(libraryActs)}</HeaderActions>
  </header>

    {#if rightsOpen && PropsDrawerLazy.current && DetailsEditorLazy.current}
    <PropsDrawerLazy.current open={true} title="Library details" onclose={() => (rightsOpen = false)}>
      <DetailsEditorLazy.current title={libTitle ?? ""} summary={librarySummary ?? ""} rights={rights} scope="library" ontitle={ontitle} onsummary={onsummary} onrights={onrights} {onmetadata} readonly={readOnly} />
      <!-- Your name (Archie-2bf1) — the PERMANENT counterpart to the lazy IdentityPrompt: library-level,
           not per-form, since it names YOU, not the library. Blank = anonymous (same archie.displayName.v1
           semantics as skipping the lazy prompt, but an explicit choice here rather than a re-promptable gap). -->
      <div class="identity-field">
        <span class="field-head">Your name</span>
        <input data-scratch value={identity} placeholder="e.g. Ada Lovelace" autocomplete="off"
          oninput={(e) => onidentity((e.currentTarget as HTMLInputElement).value)} aria-label="Your name" />
        <p class="field-hint">Shown to collaborators next to notes you write. Leave blank to stay anonymous.</p>
      </div>
    </PropsDrawerLazy.current>
    {/if}

    <!-- The create/import dialog (Archie-51cc) — its own scrimmed surface; see openCreate() above
         for the single-scrim handoff with the PropsDrawer. Scope is fixed to "new-exhibit" here —
         the "add-to-exhibit" scope (Archie-56cf) is a separate instance, mounted globally by App.svelte. -->
    {#if createOpen && CreateExhibitDialogLazy.current}
    <CreateExhibitDialogLazy.current
      prefillFolderFiles={createPrefillFolder}
      {oncreate}
      {oncreatefromfolder}
      {oncreatefrommanifest}
      {previewcollection}
      {hydratemanifest}
      {oncreatefromcollection}
      {onundoimport}
      onclose={() => { createOpen = false; createPrefillFolder = null; }}
    />
    {/if}

    {#if recentsOpen && recents.length > 0}
      <section class="recents" aria-label="Recent libraries">
        <ul>
          {#each recents as r (r.id)}
            <li>
              <button class="recent" onclick={() => onopenrecent(r)} disabled={bindingBusy || readOnly} title={readOnlyWhy}>
                <span class="r-name">{r.name}</span>
                <span class="r-meta">{r.kind} · {ago(r.lastOpened)}{r.reopenable ? "" : " · re-pick to open"}</span>
              </button>
              {#if r.id !== binding.handleKey}<button class="forget" onclick={() => onforgetrecent(r)} aria-label="Forget {r.name}" title="Remove from recents">×</button>{/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}

  <!-- Shared by every grid below (own shelf, Examples shelf, search results) so the three lists can never quietly
       drift apart. The facts of an exhibit are on its own pages. -->
  {#snippet exhibitCard(ex: ExhibitMeta)}
    {@const cover = coverOf(ex)}
    {@const canSelect = !isTemplate(ex.slug)}
    {@const selected = selection.has(ex.slug)}
    {@const why = whyFound(ex, filterQuery, mediaHits)}
    {@const notes = [
      ...(hasQuery && isTemplate(ex.slug) ? ["Example"] : []),
      ...(why ? [why] : []),
      ...(freshness[ex.slug] ? [freshness[ex.slug]] : []),
      ...(ex.unlisted ? ["Hidden from gallery"] : []),
    ]}
    <li>
      <!-- In select-mode a selectable card is a TOGGLE (aria-pressed reflects it); a template is inert
           there and off-mode it opens the exhibit (onCardClick routes both). -->
      <button class="card" class:selected data-exhibit={ex.slug}
        aria-pressed={selectMode && canSelect ? selected : undefined}
        onclick={(e) => onCardClick(ex, e)}>
        {#if selectMode && canSelect}<span class="checkbox" class:checked={selected} aria-hidden="true"></span>{/if}
        <span class="cover">{#if cover}<GalleryThumb slug={cover.slug} source={cover.source} mediaType={cover.mediaType} tileSource={cover.tileSource} alt="" />{/if}</span>
        <span class="title" title={ex.title}>{ex.title}</span>
        <span class="meta"><span class="count">{ex.objects.length} {ex.objects.length === 1 ? "item" : "items"}</span>{#if ex.changedAt && canSelect && !why}<span class="when"><span class="dot">{" · "}</span>{ago(Date.parse(ex.changedAt))}</span>{/if}{#if notes.length > 0}<span class="notes"><span class="dot">{" · "}</span>{notes.join(" · ")}</span>{/if}</span>
      </button>
    </li>
  {/snippet}

  <!-- The library bar: sticky, because the page itself scrolls and a large library is many screens long.
       Lens, Sort, View and Select on the left, search and New exhibit on the right, so a control that comes or goes on
       the left cannot move the search field. The box always filters BOTH corpora (Archie-2308). -->
  <div class="library-bar" class:selecting={selectMode} bind:this={libraryBar}>
    <div class="gallery-bar">
      {#if hasQuery}
      <div class="views" role="group" aria-label="Search results">
        <button type="button" disabled={shownExhibits.length === 0} onclick={() => showGroup("found-exhibits")}>Exhibits</button>
        <button type="button" disabled={shownImages.length === 0} onclick={() => showGroup("found-images")}>Images</button>
      </div>
      {:else}
      <div class="views" role="group" aria-label="Library view">
        <button type="button" class:on={galleryView === "exhibits"} aria-pressed={galleryView === "exhibits"} onclick={() => setLens("exhibits")}>Exhibits{#if ownExhibits.length > 0}{" "}<span class="n">{ownExhibits.length}</span>{/if}</button>
        {#if allImages.length > 0}
          <button type="button" class:on={galleryView === "wall"} aria-pressed={galleryView === "wall"} onclick={() => setLens("wall")}>All images</button>
        {/if}
      </div>
      {/if}
      {#if exhibitsShown && ownExhibits.length > 0}
      <div class="tools">
      {#if canArrange}
        <label class="sort-field">
          <select value={viewPrefs.librarySort} onchange={setSort} aria-label="Sort exhibits">
            <option value="library">Library order</option>
            <option value="recent">Recently changed</option>
            <option value="name">Name</option>
            <option value="items">Number of items</option>
          </select>
        </label>
        <label class="sort-field">
          <select value={view} onchange={setView} aria-label="View exhibits as">
            <option value="comfortable">Comfortable</option>
            <option value="compact">Compact</option>
            <option value="list">List</option>
          </select>
        </label>
      {/if}
      <!-- Multi-select entry (Phase 2, §9). Only where exhibit cards are on screen (hidden on the
           All-images wall) and there's something selectable. Toggles select-mode; a live selection also
           surfaces the bar below via the power path (⌘/ctrl-click) without this. -->
      {#if selectable.length > 0}
        <button type="button" class="select-toggle" class:on={selectMode} aria-pressed={selectMode}
          onclick={toggleSelectMode}>{selectMode ? "Done" : "Select"}</button>
      {/if}
      </div>
      {/if}
      {#if ownExhibits.length + exampleExhibits.length > 0}
      <div class="search-field">
        <label>
          <input type="search" value={gallerySearch} oninput={onGallerySearchInput} bind:this={searchInput}
            placeholder="Search exhibits and images"
            aria-label="Search exhibits and images" />
        </label>
        {#if gallerySearch}<button type="button" class="clear" onclick={clearSearch} aria-label="Clear search" title="Clear search">✕</button>{/if}
      </div>
      {/if}
      <button type="button" class="new-exhibit" onclick={() => openCreate()}>New exhibit</button>
    </div>

  <!-- Selection summary bar (Phase 2, §9): the count + Select-all-in-view + Clear. Visible whenever
       select-mode is on OR a selection exists (the ⌘A / ctrl-click power path) — but ONLY where exhibit
       cards are on screen (review FIX 1: never over the All-images wall). Select-all respects the active
       search — `selectable` is the on-screen, non-template set — so "search Documents → Select all" acts on
       only the filtered exhibits. -->
  {#if exhibitsShown && ((selectMode && selectable.length > 0) || selectedCount > 0)}
    <div class="selection-bar" role="toolbar" aria-label="Exhibit selection">
      <span class="sel-count" aria-live="polite">{selectedCount} selected</span>
      <button type="button" class="sel-btn" onclick={selectAllInView}>
        Select all ({selectable.length})
      </button>
      <button type="button" class="sel-btn" onclick={clearLibrarySelection}>Clear</button>
      <span class="sel-actions">
        <!-- Bulk rights edit (Phase 2, §9 / Archie-d2cc): the ONE bulk-edit action — license + credit only
             (title/description stay per-exhibit). Enabled once anything is selected; opens the scrimmed
             BulkRightsDialog scoped to those exhibits. "Rights" mirrors the header's rights vocabulary. -->
        <button type="button" class="sel-btn" onclick={() => (bulkRightsOpen = true)} disabled={selectedCount === 0 || readOnly} title={readOnlyWhy}>
          Rights…
        </button>
        <!-- App asks before it deletes, in a dialog: never a second click on this spot. -->
        <button type="button" class="sel-btn danger" onclick={() => ondelete([...selection])}
          disabled={selectedCount === 0 || readOnly} title={readOnlyWhy}>Delete{selectedCount > 0 ? ` ${selectedCount}` : ""}…</button>
      </span>
    </div>
  {/if}
  </div>

  <!-- Bulk rights dialog (Phase 2, §9). Scoped to the current selection; selection persists after apply
       (the modality helper closes/returns focus; onbulkrights → App does the one write and offers its Undo). -->
  {#if bulkRightsOpen && BulkRightsDialogLazy.current}
    <BulkRightsDialogLazy.current
      selected={selectedRights}
      noun="exhibit"
      onapply={applyBulkRights}
      onclose={() => (bulkRightsOpen = false)}
    />
  {/if}

  {#if exhibitsShown}
    <!-- One list for browsing and for a search (Archie-2308: that one is over both corpora, whatever the lens), so that
         a letter in the search field moves the cards and does not draw each of them, with its picture, again. -->
    {#if hasQuery}
    <h2 class="group-head" id="found-exhibits" tabindex="-1">Exhibits ({shownExhibits.length})</h2>
    {#if shownExhibits.length === 0}<p class="no-match">No exhibits match “{filterQuery.trim()}”.</p>{/if}
  {:else if ownExhibits.length === 0}
    <p class="lede">An exhibit is a collection of annotated media — images, audio, video, or maps you mark up with notes. Create one any time.</p>
    {#if !readOnly && !isTauri()}<p class="drop-hint">Or drop photos or a folder here.</p>{/if}
  {/if}
  <ul class="grid {view}">
    {#each hasQuery ? shownExhibits : ownExhibits as ex (ex.slug)}{@render exhibitCard(ex)}{/each}
  </ul>
{:else if ownExhibits.length > 0}
  <GalleryWall images={ownImages} {onopenobject} />
{/if}

{#if hasQuery}
    <h2 class="group-head" id="found-images" tabindex="-1">Images ({shownImages.length})</h2>
    <GalleryWall images={foundImages} query={filterQuery} {onopenobject} />
    {#if foundImages.length < shownImages.length}
      <button type="button" class="sel-btn all-found" onclick={() => (allFoundFor = filterQuery)}>Show all {shownImages.length} images</button>
    {/if}
    <p class="aside">Notes are not searched here. Open an exhibit to search its notes.</p>
  {:else}
    {#if exampleExhibits.length > 0}
      <!-- Examples shelf (Archie-2308 item 4): a bundled playground, separated from the user's own work.
           Expanded while the user owns nothing (examplesDefaultOpen); otherwise one line, until it is put away. -->
      <section class="examples">
        <button type="button" class="examples-head" onclick={() => (examplesOpen = !examplesOpen)} aria-expanded={examplesOpen}>
          Examples ({galleryView === "wall" ? exampleImages.length : exampleExhibits.length}) <span class="chevron" aria-hidden="true">{examplesOpen ? "▴" : "▾"}</span>
        </button>
        <button type="button" class="text-link hide-examples" title="“Show examples” in the Library menu brings them back" onclick={hideExamples}>Hide examples</button>
        {#if examplesOpen}
          <p class="examples-contract">Explore how exhibits work — edits here aren't kept unless you keep a copy.</p>
          {#if galleryView === "wall"}
            <GalleryWall images={exampleImages} {onopenobject} />
          {:else}
            <ul class="grid {view}">
              {#each exampleExhibits as ex (ex.slug)}{@render exhibitCard(ex)}{/each}
            </ul>
          {/if}
        {/if}
      </section>
    {/if}
  {/if}

  <!-- At the foot of the window, because a delete can start at any depth of a long library. -->
  <div class="undo-line" role="status">{#if undoNote && !opening}<div class="undo-card">{@render undoNote()}</div>{/if}</div>
</main>

<style>
  /* flex-shrink:0 — .library is a flex child of the fixed-height (.app { height:100vh }) shell. Without it, the
     shell clamps it to the viewport, and the last rows of a long library lie on the ground behind it. */
  .library { min-height: 100vh; flex-shrink: 0; box-sizing: border-box; background: var(--surface-canvas); color: var(--ink-canvas-primary); --edge: max(var(--space-6), 50vw - 60rem); padding: 0 var(--edge) var(--space-10); }
  /* Page-level folder drop (Archie-8482 "B's best trait grafted"): a folder dragged anywhere over
     the Library opens the create dialog pre-populated — this is the whole-surface affordance for it. */
  .library.drag-over { box-shadow: inset 0 0 0 2px var(--accent); background: var(--accent-muted); }


  /* The measures of an exhibit's header, so that the name and the controls stay in place from page to page. */
  header { position: relative; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); padding: var(--space-3) 0 0; }
  .titles { flex: 1 1 18rem; min-width: 0; }
  .eyebrow { margin: 0; }
  h1 { margin: 2px 0 0; font-family: var(--font-display); font-weight: 400; font-size: 2rem; line-height: 1.1; color: var(--ink-canvas-primary); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
  .safety :global(.btn) { min-height: 1.9rem; }
  .safety { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }

  /* Your-name field (Archie-2bf1) — DetailsEditor's field idiom, one level up (library scope, not a form). */
  .identity-field { display: flex; flex-direction: column; gap: var(--space-1); margin-top: var(--space-4); padding-top: var(--space-4); border-top: 1px solid var(--border-paper); }
  .identity-field input {
    font-family: var(--font-body), serif; font-size: 0.85rem; color: var(--ink-paper-primary);
    background: var(--surface-paper-card); border: 1px solid var(--border-paper);
    border-radius: var(--radius-sm); padding: var(--space-2) var(--space-3); width: 100%; box-sizing: border-box;
  }
  .identity-field input:focus { outline: none; border-color: var(--accent); }
  .identity-field .field-hint { margin: 0; font-family: var(--font-body), serif; font-size: 0.8rem; line-height: 1.5; color: var(--ink-paper-secondary); }

  .recents { margin: var(--space-3) 0 0; }
  .recents ul { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-2); }
  .recents li { display: flex; align-items: stretch; }
  .recent { display: flex; flex-direction: column; gap: 2px; text-align: left; cursor: pointer; padding: var(--space-2) var(--space-3); background: var(--surface-canvas-raised); border-radius: var(--radius-sm) 0 0 var(--radius-sm); transition: background 160ms ease; }
  .recent:hover:not(:disabled) { background: var(--surface-canvas-overlay); }
  .recent:disabled { opacity: 0.5; cursor: default; }
  .r-name { font-family: var(--font-body); font-size: 0.8rem; color: var(--ink-canvas-primary); }
  .r-meta { font-family: var(--font-mono); font-size: var(--text-ui-xs, 0.7rem); color: var(--ink-canvas-secondary); }
  .forget { cursor: pointer; padding: 0 var(--space-2); background: var(--surface-canvas-raised); color: var(--ink-canvas-muted); border: none; border-radius: 0 var(--radius-sm) var(--radius-sm) 0; transition: color 160ms ease; }
  .forget:hover { color: var(--semantic-error); }

  .undo-line { position: fixed; inset: auto var(--space-4) var(--space-4); z-index: 21; display: flex; justify-content: center; pointer-events: none; }
  .undo-card { pointer-events: auto; padding: var(--space-3) var(--space-4); background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-md); box-shadow: var(--shadow-lift-mid); }

  /* --- The bar: which view, how it is arranged, search and New exhibit. Full-bleed, so nothing shows beside it. --- */
  .library-bar { --row: 2.5rem; margin: 0 calc(-1 * var(--edge)) var(--space-5); padding: var(--space-1) var(--edge); background: var(--surface-canvas); border-bottom: 1px solid var(--border-canvas); }
  /* Not on a very short screen (a phone on its side, a high zoom): there the bar would take the cards' room. */
  @media (min-height: 25rem) {
    .library-bar { position: sticky; top: 0; z-index: 10; }
    /* A focused card is scrolled clear of the bar, never under it. On what follows the bar, not as the page's
       scroll-padding: that also counts for the bar's own controls, and each focus there would move the page. */
    .library-bar ~ :global(* :is(a, button)) { scroll-margin-top: 12rem; }
  }
  .gallery-bar { display: flex; align-items: center; gap: 0 var(--space-3); flex-wrap: wrap; }
  .gallery-bar > * { flex: none; }
  .views { display: flex; gap: var(--space-5); min-width: 12.5rem; margin-right: var(--space-2); } /* the same in a search, so that nothing beside it moves */
  .views button { height: var(--row); padding: 3px 0 0; white-space: nowrap; cursor: pointer; font-family: var(--font-ui); font-size: 1rem; color: var(--ink-canvas-secondary); background: none; border: 0; border-bottom: 3px solid transparent; transition: color 160ms ease; }
  .views button:hover:not(:disabled), .views button.on { color: var(--ink-canvas-primary); }
  .views button.on { font-weight: 600; border-bottom-color: var(--accent); }
  .views button:disabled { opacity: 0.5; cursor: default; }
  .n { margin-left: 2px; font-size: var(--text-ui-sm); font-weight: 400; font-variant-numeric: tabular-nums; color: var(--ink-canvas-secondary); }
  .tools { display: flex; gap: var(--space-2); }
  .sort-field select, .select-toggle, .gallery-bar .search-field, .new-exhibit { box-sizing: border-box; height: 2rem; }
  .select-toggle, .sel-btn {
    font-family: var(--font-ui); font-size: var(--text-ui-sm); cursor: pointer; padding: 0 var(--space-3); color: var(--ink-canvas-primary);
    background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas); border-radius: var(--radius-sm);
    transition: color 160ms ease, border-color 160ms ease, background 160ms ease;
  }
  .select-toggle:hover, .sel-btn:hover:not(:disabled) { border-color: var(--border-canvas-emphasis); background: var(--surface-canvas-overlay); }
  .select-toggle.on { background: var(--accent-muted); border-color: var(--accent); }
  /* One ring, round the whole field: the one of the input alone lay inside it like a second box. */
  .gallery-bar .search-field:focus-within { outline: 2px solid var(--accent); }
  .gallery-bar .search-field input:focus-visible { outline: none; box-shadow: none; }
  .gallery-bar .search-field { flex: 0 1 17rem; min-width: 11.5rem; margin-left: auto; }
  .new-exhibit { cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; padding: 0 var(--space-4); background: var(--accent); color: var(--ink-on-accent); border: 0; border-radius: var(--radius-sm); transition: background 160ms ease; }
  .new-exhibit:hover { background: var(--accent-hover); }

  .selection-bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); padding: var(--space-1) 0 var(--space-2); }
  .sel-count { min-width: 6rem; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; font-variant-numeric: tabular-nums; }
  .sel-btn { height: 2rem; }
  .sel-btn:disabled { opacity: 0.5; cursor: default; }
  .sel-btn.danger { color: var(--semantic-error); }
  .sel-btn.danger:hover:not(:disabled) { color: var(--ink-on-accent); background: var(--semantic-error); border-color: transparent; }
  .sel-actions { margin-left: auto; display: inline-flex; align-items: center; gap: var(--space-2); }

  /* --- An exhibit: its picture, its name, and what it holds. No frame: the picture has its own edge. --- */
  .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(12.5rem, 1fr)); gap: var(--space-6) var(--space-5); }
  .card { position: relative; display: flex; flex-direction: column; gap: var(--space-1); width: 100%; height: 100%; padding: 0; cursor: pointer; text-align: left; color: inherit; background: none; border: 0; border-radius: var(--radius-sm); }
  .card:hover .title { text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.18em; }
  .card:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  .card.selected .cover { outline: 3px solid var(--accent); outline-offset: 0; border-radius: var(--radius-sm); }
  .cover { display: block; width: 100%; aspect-ratio: 4 / 3; margin-bottom: var(--space-1); background: var(--surface-canvas-overlay); border-radius: var(--radius-sm); }
  .title { font-family: var(--font-display); font-size: 1.125rem; font-weight: 400; line-height: 1.2; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
  .meta { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4; color: var(--ink-canvas-secondary); }
  .notes { color: var(--ink-canvas-primary); }
  .checkbox { position: absolute; top: var(--space-2); left: var(--space-2); z-index: 1; width: 1.15rem; height: 1.15rem; border-radius: var(--radius-sm); border: 2px solid var(--border-canvas-emphasis); background: var(--surface-canvas-raised); }
  .checkbox.checked { background: var(--accent); border-color: var(--accent); }
  .checkbox.checked::after { content: "✓"; position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 0.8rem; color: var(--ink-on-accent); }


  .compact { grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: var(--space-4) var(--space-3); }
  .compact .title { font-size: 1rem; }

  /* List: one line for each exhibit. The interface face, because names in a list are read, not looked at. */
  .list { grid-template-columns: minmax(0, 1fr); gap: 0; }
  .list .card { display: grid; grid-template-columns: 3rem minmax(0, 1fr) auto 6rem 8rem; align-items: center; column-gap: var(--space-4); height: 2.875rem; padding-right: var(--space-2); border-bottom: 1px solid var(--border-canvas); border-radius: 0; }
  .list .card:hover { background: var(--surface-canvas-raised); }
  .list .card.selected { background: var(--accent-muted); }
  .list .card.selected .cover { outline: 0; }
  .list .card:focus-visible { outline-offset: -2px; } /* outside, the next row covers it */
  .list .card:has(.checkbox) { padding-left: 2rem; }
  .list .checkbox { top: calc(50% - 0.575rem); left: 0.375rem; }
  .list .cover { margin: 0; width: 2.5rem; }
  .list .title { font-family: var(--font-body); font-size: 1rem; -webkit-line-clamp: 1; line-clamp: 1; overflow-wrap: normal; word-break: break-all; }
  .list .meta { display: contents; }
  .list .meta > span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
  .list .dot { display: none; }
  .list .notes { grid-area: 1 / 3; }
  .list .count { grid-area: 1 / 4; text-align: right; font-variant-numeric: tabular-nums; }
  .list .when { grid-area: 1 / 5; text-align: right; }

  .lede { margin: 0; max-width: 42rem; font-family: var(--font-body); font-size: 1.25rem; line-height: 1.6; color: var(--ink-canvas-secondary); }
  .drop-hint, .aside, .no-match, .examples-contract { margin: var(--space-2) 0 0; font-family: var(--font-body); font-size: 1rem; line-height: 1.5; color: var(--ink-canvas-secondary); }
  @media not ((hover: hover) and (pointer: fine)) { .drop-hint { display: none; } } /* a finger has nothing to drop */
  .group-head { margin: 0 0 var(--space-3); font-family: var(--font-ui); font-size: 1rem; font-weight: 600; scroll-margin-top: 6rem; }
  .group-head:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; }
  .grid ~ .group-head { margin-top: var(--space-10); }
  .all-found { margin: var(--space-5) 0 0; }
  .aside { margin-top: var(--space-6); }

  .examples { margin: var(--space-10) 0 0; }
  .examples-head { padding: 0; cursor: pointer; font-family: var(--font-ui); font-size: 1rem; color: var(--ink-canvas-secondary); background: none; border: 0; }
  .examples-head:hover { color: var(--ink-canvas-primary); }
  .hide-examples { margin-left: var(--space-4); font-family: var(--font-ui); font-size: var(--text-ui-sm); }
  .examples-contract { margin-bottom: var(--space-4); }

  /* Less wide: the ways to look on one row, search and New exhibit on the next. */
  @media (max-width: 68rem) {
    .gallery-bar .search-field { flex: 1 1 calc(100% - 10rem); }
    .search-field, .search-field ~ .new-exhibit { margin-block: var(--space-1); }
  }
  /* A phone, or a narrow window: the views, the arrangement and the search each have a row. The first two scroll away
     and the search stays, with New exhibit. Keyboard focus in them, or a selection, brings them back. */
  @media (max-width: 49rem) {
    .views, .tools { flex: 1 0 100%; margin: 0; }
    .sort-field { flex: 1 1 auto; min-width: 0; }
    .sort-field select { padding-inline: var(--space-1); }
    .sort-field select { width: 100%; min-width: 0; }
    .library-bar:has(.search-field) { top: calc(-1 * var(--row) - var(--space-1)); }
    .library-bar:has(.search-field):has(.tools) { top: calc(-1 * var(--row) - 2rem - var(--space-1)); }
    .library-bar:has(.search-field):is(.selecting, :has(:is(.views, .tools) :focus-visible)) { top: 0; }
    .library-bar:has(.search-field) { padding-bottom: var(--space-1); }
    .list .card { grid-template-columns: 2.5rem minmax(0, 1fr) auto; column-gap: var(--space-3); }
    .list .notes, .list .when { display: none; }
    .list .count { grid-area: 1 / 3; }
  }
  @media (max-width: 600px) {
    .library { --edge: var(--space-4); }
    header { gap: 0 var(--space-2); padding-top: var(--space-2); }
    .titles { flex-basis: 0; }
    h1 { margin: 0; font-size: 1.5rem; -webkit-line-clamp: 1; line-clamp: 1; }
    .safety { order: 1; flex: 1 0 100%; padding: var(--space-1) 0; }
    /* One narrow column: the picture beside the words, so that a screen shows seven exhibits and not two. */
    .comfortable { grid-template-columns: minmax(0, 1fr); gap: var(--space-3); }
    .comfortable .card { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); grid-template-rows: 1fr auto auto 1fr; column-gap: var(--space-3); }
    .comfortable .cover { grid-row: 1 / -1; margin: 0; }
    .comfortable .title { grid-row: 2; }
    .comfortable .meta { grid-row: 3; }
  }
</style>
