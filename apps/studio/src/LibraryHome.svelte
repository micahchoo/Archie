<script lang="ts">
/**
 * @surface gallery
 * @composes SafetyState, GalleryWall, GalleryThumb, HelpMenu, CreateExhibitDialog, BulkRightsDialog, DetailsEditor, PropsDrawer
 * @variants populated, empty; bound, unbound; binding states (idle/busy/error)
 * @constraint SafetyState mounts in header (one end-to-end indicator)
 */
  // Studio Library home (Q-7 "Library" — the authoring index). The curator's table of works in
  // progress: each exhibit is a plate on the dark light table; the bar above them starts a new one.
  // Authoring counterpart to the Viewer's Gallery (which is the published, visitor-facing wall).
  //
  // The library HEADER mounts SafetyState (CONTEXT.md → Persistence; Archie-0b7b "one save vocabulary") —
  // the single shared save-state control, same slot the editor header mounts, answering "will my work
  // survive?" (Saved / Saving… / Action needed / Failed). It is the only save UI anywhere in this file.
  //
  // The PROJECT BAR (invention #3, CONTEXT three-configs persistence) sits below and answers a SEPARATE,
  // quieter question at the Library scale: WHERE does this library live? — only-in-this-browser (unbound)
  // vs a folder it autosaves to (Chromium) vs a .archie.zip file on disk. Capability is hidden; the user
  // sees only the place. Demoted to one line (Archie-2308): now that SafetyState carries all save state,
  // the bar states location only — Open/Close/Recents as quiet inline actions, no dots, no Save buttons.
  // Recents survive sessions (the non-Chromium re-open mitigation) behind a small disclosure, not a
  // permanent list; a lost binding is still surfaced on its own line, never silent.
  import type { ExhibitMeta } from "./store.js";
  import type { Binding, MetadataEntry, RecentProject, RightsFields } from "@render/core";
  import { lazyComponent } from "./lazy.svelte.js";
  import type { RightsFieldsPatch } from "./bulk-rights.js";
  import { rightsOf } from "./rights-of.js";
  import type { CollectionPreview, CollectionImportOutcome } from "./ingest-flows.js";
  import type { DiscoveredManifest } from "./collection-import.js";
  import type { ManifestPlan } from "./iiif-import.js";
  import HelpMenu from "./HelpMenu.svelte";
  import GalleryThumb from "./GalleryThumb.svelte";
  import GalleryWall from "./GalleryWall.svelte";
  import SafetyState from "./SafetyState.svelte";
  import type { FolderStop } from "./binding-store.svelte.js";
  import { tick, untrack } from "svelte";
  import { flattenLibraryImages, coverOf, filterExhibits, filterImages, createSearchDebouncer } from "./gallery-data.js";
  import { bindingLocationLabel, examplesDefaultOpen, partitionExhibits, sortExhibits } from "./library-home.js";
  import { applyClick, selectAll, selectableSlugs, allSelected, reconcileSelection, type ClickMods } from "./library-selection.js";
  import { modality } from "./modality.svelte";
  import { typingInField } from "./shortcuts.js";
  import { saveStatus } from "./save-queue.svelte.js";
  import { hasRealWorkIn } from "./safety-state.svelte.js";
  import { viewPrefs, type LibrarySort, type OverviewDensity } from "./view-prefs.svelte.js";
  import { receiveFolderDrop } from "./folder-drop.js";
  import { isTauri } from "./tauri-fs.js";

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
    bindingDirty,
    bindingBusy,
    bindingError,
    bindingStopped,
    opening = false,
    recents,
    onsave,
    onopenproject,
    onopenrecent,
    onforgetrecent,
    onclose,
    onrecover,
    ondismisserror,
    rights,
    onrights,
    onmetadata,
    libTitle,
    librarySummary,
    ontitle,
    onsummary,
    onpatchexhibit,
    onremoveexhibit,
    onbulkrights,
    onbulkdelete,
    ontutorial,
    onshortcuts,
    onopenobject,
    identity = "",
    onidentity,
    gallerySearch = $bindable(""),
  }: {
    exhibits: ExhibitMeta[];
    /** "+N since your last import" per exhibit slug (Archie-abf9, decision Archie-d71c part 3c) — an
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
    /** Unsaved-to-disk at the Library scale (only meaningful once bound). */
    bindingDirty: boolean;
    /** A Save/Open is in flight — disable the chrome. */
    bindingBusy: boolean;
    /** A bound location couldn't be reopened (lost-binding recovery), or null. */
    bindingError: string | null;
    /** Why autosave to the bound folder has stopped, or null. */
    bindingStopped: FolderStop | null;
    /** An exhibit is on its way and will replace this screen, so nothing may be started here. */
    opening?: boolean;
    recents: RecentProject[];
    onsave: () => void;
    onopenproject: () => void;
    onopenrecent: (r: RecentProject) => void;
    onforgetrecent: (r: RecentProject) => void;
    onclose: () => void;
    /** Recover from a lost binding: detach + save as a fresh project. */
    onrecover: () => void;
    ondismisserror: () => void;
    /** Library-level credit/license (rights grill Q6) — edited via the header → drawer. */
    rights: RightsFields;
    onrights: (next: RightsFields) => void;
    /** Persist the LIBRARY's Dublin Core entries (Archie-458e) — its own callback, NOT folded into
     *  onrights, whose patch is keyed to rights+requiredStatement (Archie-5a9b clobber audit). Each
     *  exhibit's entries go through the existing onpatchexhibit instead. */
    onmetadata: (next: MetadataEntry[]) => void;
    /** Library identity (Phase 4): title + description, editable in the same drawer. */
    libTitle?: string;
    librarySummary?: string;
    ontitle: (v: string) => void;
    onsummary: (v: string) => void;
    /** Per-card pencil CRUD (Archie-79be): patch any exhibit's metadata, or remove it, without opening it. */
    onpatchexhibit: (slug: string, fields: Partial<ExhibitMeta>) => void;
    onremoveexhibit: (slug: string) => void;
    /** Bulk rights edit (Phase 2, §9): apply ONE license/credit patch to the selected exhibits at once.
     *  Only the gated fields are in the patch (see bulk-rights.ts) — App threads it to lib.patchExhibits. */
    onbulkrights: (slugs: string[], patch: RightsFieldsPatch) => void;
    /** Bulk delete (Phase 2, §9): remove the selected exhibits from the library in ONE act (App →
     *  removeExhibitsById — the full per-slug session + on-disk-log teardown, NOT meta-only). Same shape as
     *  onundoimport, but a distinct intent — the selection-bar's destructive sibling of onbulkrights, not the
     *  import summary's Undo — so it gets its own prop rather than overloading either. Selection only ever holds
     *  non-template slugs (selectableSlugs), so this can never delete a template. */
    onbulkdelete: (slugs: string[]) => void;
    /** Help menu actions (threaded from App): open the onboarding tutorial / the shortcuts cheat-sheet. */
    ontutorial: () => void;
    onshortcuts: () => void;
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
  } = $props();

  let rightsOpen = $state(false);
  // Both parts of a drawer at once: the markup asks for the second only after it has the first.
  $effect(() => { if (rightsOpen || editingSlug) { PropsDrawerLazy.preload(); DetailsEditorLazy.preload(); } });
  const hasRights = $derived(!!(rights.rights || rights.requiredStatement || rights.metadata?.length));
  // SafetyState's unbound "Action needed" input (CONTEXT.md — never for untouched seed/template content).
  // Archie-c76d (d): library-level meta edits (title/summary/credit) count as real work too, so binding an
  // unbound library that has only a title set is still surfaced as Action needed.
  const hasRealWork = $derived(hasRealWorkIn(exhibits, isTemplate, {
    ...(libTitle !== undefined ? { title: libTitle } : {}),
    ...(librarySummary !== undefined ? { summary: librarySummary } : {}),
    ...(rights.rights !== undefined ? { rights: rights.rights } : {}),
    ...(rights.requiredStatement !== undefined ? { requiredStatement: rights.requiredStatement } : {}),
  }));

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
  const { own: ownExhibits, examples: exampleExhibits } = $derived(partitionExhibits(sorted, isTemplate));
  // The ONE order for all that lists exhibits or their media: the person's own first, then the examples.
  const inOrder = $derived([...ownExhibits, ...exampleExhibits]);
  // Seeded once from the pure predicate (library-home.ts) — expanded while the user owns nothing, so the
  // playground is what they see first. A later manual toggle is the user's own call from then on, never
  // silently re-decided by a render some unrelated prop change triggers — `untrack` says that on purpose
  // (else Svelte's state_referenced_locally check flags the intentional one-time read as a likely bug).
  let examplesOpen = $state(untrack(() => examplesDefaultOpen(exhibits.filter((e) => !isTemplate(e.slug)).length)));

  // Recents is a small disclosure now (Archie-2308), not a permanent list — collapsed by default.
  let recentsOpen = $state(false);

  // Unified search (Archie-2308): the box always filters BOTH corpora — filterExhibits/filterImages via
  // the shared matchesTitle primitive. The lens (below) governs BROWSING only, while the query is empty;
  // a non-empty query renders BOTH result groups regardless of lens (W7's silent scope switch eliminated —
  // Archie-2308 resolution), so the lens toggle is inactive while a search is live (nothing left for it to
  // govern) but keeps its place: a bar that loses a control under the typing hand reads as broken.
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

  const shownExhibits = $derived(filterExhibits(inOrder, filterQuery));
  const shownImages = $derived(filterImages(allImages, filterQuery));
  // Unified search (Archie-2308): a non-empty (debounced) query switches BOTH the bar (rests the now-moot
  // lens) and the body (renders both result groups) into "search results" mode, regardless of the persisted
  // lens. Gated on filterQuery (not the raw gallerySearch) so this mode-switch never outpaces the filtered
  // results it's supposed to be showing — flipping on the instant keystroke would otherwise render the
  // "results" chrome around a still-stale (pre-debounce) shownExhibits/shownImages for one frame.
  const hasQuery = $derived(filterQuery.trim() !== "");

  // The exhibit whose per-card pencil drawer is open (Archie-79be) — transient view state, like rightsOpen.
  // Resolves to its full ExhibitMeta so the shared DetailsEditor can read title/description/rights.
  let editingSlug = $state<string | null>(null);
  // The overview's words for the same state. Delete and Open would touch the writing tab's stored work.
  const readOnlyWhy = $derived(readOnly ? "Read-only — take over editing (banner above) to make changes." : undefined);
  const editingExhibit = $derived(exhibits.find((e) => e.slug === editingSlug) ?? null);

  // --- Exhibit multi-select (SCALE-GALLERY Phase 2, ledgers/PLAN-collection-import.md §9). Transient
  // SCREEN STATE (CONTEXT.md → Navigation): never part of a place, never persisted, discarded when this
  // component unmounts (opening an exhibit / a fresh load resets it) — unlike gallerySearch, which App
  // remembers across the remount. Selection lives HERE (not App); bulk actions hand App the slugs
  // through onbulkrights / onbulkdelete. The GRAMMAR is the shared reducer (library-selection.ts →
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
  // New exhibit is ONE control. It is in the bar, except while the user owns nothing and browses: there
  // the dashed tile is the invitation, first in an otherwise empty grid.
  const inviteTile = $derived(ownExhibits.length === 0 && !hasQuery && galleryView !== "wall");
  // ONE source of truth (review FIX 3): when an exhibit disappears (per-card pencil remove) under a live
  // selection, prune it out of the selection STATE itself — not just a derived view — so the count, the
  // card `selected` marks, the Esc rung, and the bulk actions all read the same `selection`. Guarded
  // by selectionChanged so it only writes when something was actually dropped (no self-triggering loop).
  $effect(() => {
    if (selection.size === 0) return;
    const r = reconcileSelection({ selection, anchor: selAnchor }, exhibits.map((e) => e.slug));
    if (r.selectionChanged) { selection = r.state.selection; selAnchor = r.state.anchor; }
  });
  const selectedCount = $derived(selection.size);
  const allInViewSelected = $derived(allSelected(selection, selectable));

  // Bulk rights edit (Phase 2, §9 / Archie-d2cc): a scrimmed dialog scoped to the selection. `rightsOf`
  // projects each selected exhibit to its RightsFields so the dialog can show the current spread
  // (all-agree / mixed / none) and the apply never blanks an untouched field. Transient screen state, like
  // the selection itself. Selection PERSISTS after an apply (the user may run more bulk actions).
  let bulkRightsOpen = $state(false);
  const selectedRights = $derived(exhibits.filter((e) => selection.has(e.slug)).map(rightsOf));
  function applyBulkRights(patch: RightsFieldsPatch) {
    onbulkrights([...selection], patch);
  }

  // Bulk delete (Phase 2, §9 / Archie-ddaa): the destructive sibling of Rights…, reusing the per-exhibit
  // DetailsEditor two-step inline-morph confirm (3f4c) verbatim rather than a new surface — first click ARMS,
  // the sel-btn morphs in place into a vermillion count-naming guard, the SECOND commits; blur cancels the arm
  // (so clicking a card to change the selection disarms it). removeExhibits (onbulkdelete → App →
  // lib.removeExhibits) is ONE act; the reconcileSelection $effect above then prunes the now-gone slugs, so the
  // selection empties itself — no manual clear. Select-mode is left ON (as bulk-rights leaves it), the mode is
  // orthogonal to the selection: after a delete the user is still curating and can select-and-delete again.
  let deleteConfirming = $state(false);
  function onBulkDeleteClick() {
    if (!deleteConfirming) { deleteConfirming = true; return; }
    deleteConfirming = false;
    onbulkdelete([...selection]);
  }
  // Disarm the guard on ANY selection change (Archie-ddaa FIX 2). Blur alone is not enough: Esc clears the
  // selection without moving focus, and on WebKit (the Tauri desktop target) a click may not focus the button,
  // so the blur-cancel never fires — after re-selecting, a single click could then commit UNARMED. The arm is
  // selection-scoped, so keying the reset on `selection` covers every write path — card toggle, select-all,
  // Clear/Esc, and the reconcile-prune — in one place. Arming doesn't touch `selection`, so it stays armed
  // until the selection actually moves or the second click commits.
  $effect(() => {
    selection;
    deleteConfirming = false;
  });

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

  // A human "x ago" for a recent project's last-opened stamp.
  function ago(ms: number): string {
    const s = Math.max(1, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return "just now";
    const m = Math.round(s / 60); if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60); if (h < 24) return `${h} hr ago`;
    const d = Math.round(h / 24); return `${d} day${d === 1 ? "" : "s"} ago`;
  }
</script>

<svelte:window onkeydown={onSelectionKey} />

<main
  class="library"
  inert={opening}
  class:drag-over={libraryDragOver}
  ondragover={(e) => { e.preventDefault(); libraryDragOver = true; }}
  ondragleave={(e) => { if (e.target === e.currentTarget) libraryDragOver = false; }}
  ondrop={onLibraryDrop}
>
  <header>
    <div class="title-row">
      <h1>{libTitle && libTitle.trim() ? libTitle : "Library"}</h1>
      <div class="hdr-actions">
        <!-- The one save UI (CONTEXT.md → Persistence; Archie-0b7b) — inert text when Saved/Saving, the
             control itself when Action needed/Failed. Archie-2308: moved here from the project bar, the
             library HEADER's action row — the same slot the editor header mounts it in. -->
        <SafetyState
          {readOnly}
          saveHealth={saveStatus.health}
          bindingKind={binding.kind}
          destination={bindingLocationLabel(binding, isTauri())}
          {bindingDirty}
          {bindingBusy}
          {bindingError}
          {bindingStopped}
          {hasRealWork}
          onflush={onsave}
        />
        <!-- The ONE "Details" affordance (decision Archie-3e0a, ticket Archie-ebf4): word + ✎, never
             the retired ⓘ (which promised read-only info; this opens an editor). Title leads with
             "Details" per the copy rule, then names the scope it opens; aria-label mirrors it in the
             APG label-in-name shape (starts with the visible word, then names the library) so it reads
             distinctly from the per-card pencils' accessible names below. -->
        <button class="librights" class:set={hasRights} onclick={() => (rightsOpen = true)}
          title="Details — title, description, credit & license for the whole library"
          aria-label={`Details — ${libTitle && libTitle.trim() ? libTitle : "Library"}`}
          >✎ Details{#if hasRights}<span class="dot">●</span>{/if}</button>
        <HelpMenu {ontutorial} {onshortcuts} />
      </div>
    </div>
    {#if librarySummary?.trim()}
      <p class="lede own">{librarySummary}</p>
    {:else if ownExhibits.length === 0}
      <p class="lede">An exhibit is a collection of annotated media — images, audio, video, or maps you mark up with notes. Create one any time.</p>
    {/if}

    {#if rightsOpen && PropsDrawerLazy.current && DetailsEditorLazy.current}
    <PropsDrawerLazy.current open={true} title="Library details" onclose={() => (rightsOpen = false)}>
      <DetailsEditorLazy.current title={libTitle ?? ""} summary={librarySummary ?? ""} rights={rights} scope="library" ontitle={ontitle} onsummary={onsummary} onrights={onrights} {onmetadata} readonly={readOnly} />
      <!-- Your name (Archie-2bf1) — the PERMANENT counterpart to the lazy IdentityPrompt: library-level,
           not per-form, since it names YOU, not the library. Blank = anonymous (same archie.displayName.v1
           semantics as skipping the lazy prompt, but an explicit choice here rather than a re-promptable gap). -->
      <div class="identity-field">
        <span class="field-head">Your name</span>
        <input value={identity} placeholder="e.g. Ada Lovelace" autocomplete="off"
          oninput={(e) => onidentity((e.currentTarget as HTMLInputElement).value)} aria-label="Your name" />
        <p class="field-hint">Shown to collaborators next to notes you write, and marks your edits when copies merge. Leave blank to stay anonymous.</p>
      </div>
    </PropsDrawerLazy.current>
    {/if}

    <!-- Per-card exhibit pencil drawer (Archie-79be): the shared DetailsEditor targeted at the picked card by
         slug. onremove threads up to App's removeExhibitsById; closing before removing avoids a stale-field flash. -->
    {#if editingExhibit && PropsDrawerLazy.current && DetailsEditorLazy.current}
    <PropsDrawerLazy.current open={true} title="Exhibit details" onclose={() => (editingSlug = null)}>
        <DetailsEditorLazy.current
          title={editingExhibit.title}
          summary={editingExhibit.summary ?? ""}
          rights={rightsOf(editingExhibit)}
          scope="exhibit"
          ontitle={(v) => onpatchexhibit(editingExhibit!.slug, { title: v })}
          onsummary={(v) => onpatchexhibit(editingExhibit!.slug, { summary: v })}
          onrights={(next) => onpatchexhibit(editingExhibit!.slug, { rights: next.rights, requiredStatement: next.requiredStatement })}
          onmetadata={(metadata) => onpatchexhibit(editingExhibit!.slug, { metadata })}
          unlisted={editingExhibit.unlisted ?? false}
          onunlisted={(v) => onpatchexhibit(editingExhibit!.slug, { unlisted: v })}
          readonly={readOnly}
          onremove={readOnly || isTemplate(editingExhibit.slug)
            ? undefined
            : () => { const s = editingExhibit!.slug; editingSlug = null; onremoveexhibit(s); }}
        />
    </PropsDrawerLazy.current>
    {/if}

    <!-- The create/import dialog (Archie-51cc) — its own scrimmed surface; see openCreate() above
         for the single-scrim handoff with the two PropsDrawers. Scope is fixed to "new-exhibit" here —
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

    <!-- Project bar (Archie-2308): demoted to ONE quiet line — SafetyState above already carries every
         save-state word, so this only ever answers "where does this library live". -->
    <section class="projectbar">
      <p class="line">
        <!-- The separator stays with the text, so it does not start a row on a phone. -->
        <span>Living in {bindingLocationLabel(binding, isTauri())}{binding.kind === "unbound" && saveStatus.health !== "error" ? ", kept automatically" : ""} <span class="sep">·</span></span>
        <button class="text-link link" onclick={onopenproject} disabled={bindingBusy || readOnly} title={readOnlyWhy}>Open a library…</button>
        {#if binding.kind !== "unbound"}
          <span class="sep">·</span>
          <button class="text-link link" onclick={onclose} disabled={bindingBusy || readOnly}
            title={readOnlyWhy ? readOnlyWhy : isTauri() ? "Detach from this folder — your work stays in Archie\u2019s own folder" : "Detach from disk — your work stays in this browser"}>Close</button>
        {/if}
        {#if recents.length > 0}
          <span class="sep">·</span>
          <button class="text-link link" onclick={() => (recentsOpen = !recentsOpen)} aria-expanded={recentsOpen}>
            Recents <span aria-hidden="true">{recentsOpen ? "▴" : "▾"}</span>
          </button>
        {/if}
      </p>
      {#if saveStatus.health === "error" && !readOnly}
        <!-- Worklist 0.1 (loud saves): a failed write is never silent — the queue's last error, verbatim.
             SafetyState (header) already flips to "Failed"/"⚠ Retry save"; this is the one place the
             actual message text still surfaces. Suppressed while read-only (UX-CRITIQUE O2): the refusal
             is by design and the banner already explains it; error keys survive and resurface after
             take-over. -->
        <p class="save-error" role="alert"><span aria-hidden="true">⚠</span> {saveStatus.error}</p>
      {/if}
    </section>

    {#if bindingError}
      <div class="binding-error" role="alert">
        <span class="msg">{bindingError}</span>
        <span class="err-actions">
          {#if binding.kind === "unbound"}
            <button onclick={onopenproject} disabled={bindingBusy || readOnly} title={readOnlyWhy}>Open…</button>
          {:else}
            <!-- Not "Open": that would put the bound copy, which is older, over the work in this browser. -->
            <button onclick={onsave} disabled={bindingBusy || readOnly} title={readOnlyWhy}>Save again</button>
          {/if}
          <button onclick={onrecover} disabled={bindingBusy}>Save as a new library</button>
          <button class="x" onclick={ondismisserror} aria-label="Dismiss">×</button>
        </span>
      </div>
    {/if}

    {#if recentsOpen && recents.length > 0}
      <section class="recents">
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
  </header>

  <!-- Exhibit card + per-card pencil (Archie-79be), shared by every grid below (own shelf, Examples
       shelf, search results) so the three lists can never quietly drift apart. -->
  {#snippet exhibitCard(ex: ExhibitMeta)}
    {@const cover = coverOf(ex)}
    {@const canSelect = !isTemplate(ex.slug)}
    {@const selected = selection.has(ex.slug)}
    <li class="card-wrap">
      <!-- In select-mode a selectable card is a TOGGLE (aria-pressed reflects it); a template is inert
           there and off-mode it opens the exhibit (onCardClick routes both). -->
      <button class="card" class:template={isTemplate(ex.slug)} class:selected
        aria-pressed={selectMode && canSelect ? selected : undefined}
        onclick={(e) => onCardClick(ex, e)}>
        {#if selectMode && canSelect}<span class="checkbox" class:checked={selected} aria-hidden="true"></span>{/if}
        {#if hasQuery && isTemplate(ex.slug)}<span class="badge">Example</span>{/if}
        {#if freshness[ex.slug]}<span class="badge freshness">{freshness[ex.slug]}</span>{/if}
        {#if cover}
          <span class="cover"><GalleryThumb slug={cover.slug} source={cover.source} mediaType={cover.mediaType} tileSource={cover.tileSource} alt="" /></span>
        {/if}
        <span class="title" title={ex.title}>{ex.title}</span>
        <span class="meta">{ex.objects.length} {ex.objects.length === 1 ? "media item" : "media items"}{#if ex.unlisted}{" · "}<span class="hidden-mark">Hidden{" "}<span class="from">from gallery</span></span>{/if}</span>
      </button>
      <!-- Per-card pencil (Archie-79be): edit this exhibit's title/description/credit + remove, without
           opening it. A SIBLING of the card button (no button-in-button); sits over the top-right corner.
           The ONE "Details" affordance (Archie-3e0a / Archie-ebf4): tight space, so pencil-alone, visible
           tooltip always "Details" for the uniform hover presentation — but the accessible name carries
           the per-item scope (APG label-in-name: starts with the visible word "Details", then the item),
           so screen-reader users tabbing a grid of cards can still tell them apart. -->
      <button class="edit-meta details-pencil" title="Details" aria-label={`Details — ${ex.title}`}
        onclick={() => (editingSlug = ex.slug)}>✎</button>
    </li>
  {/snippet}

  <!-- The library bar: sticky, because the page itself scrolls and a large library is many screens long.
       Lens, Sort, View and Select on the left, search and New exhibit on the right, so a control that comes or goes on
       the left cannot move the search field. The box always filters BOTH corpora (Archie-2308). -->
  {#if exhibits.length > 0}
  <div class="library-bar" bind:this={libraryBar}>
    <div class="gallery-bar">
      <div class="views" role="group" aria-label="Library view" title={hasQuery ? "Search looks in exhibits and images" : undefined}>
        <button type="button" class:on={!hasQuery && galleryView === "exhibits"} aria-pressed={galleryView === "exhibits"} disabled={hasQuery} onclick={() => setLens("exhibits")}>Exhibits{ownExhibits.length > 0 ? ` (${ownExhibits.length})` : ""}</button>
        {#if allImages.length > 0}
          <button type="button" class:on={!hasQuery && galleryView === "wall"} aria-pressed={galleryView === "wall"} disabled={hasQuery} onclick={() => setLens("wall")}>All images</button>
        {/if}
      </div>
      {#if exhibitsShown && canArrange}
        <label class="sort-field">
          <span>Sort</span>
          <select value={viewPrefs.librarySort} onchange={setSort} aria-label="Sort exhibits">
            <option value="library">Library order</option>
            <option value="name">Name</option>
            <option value="items">Number of items</option>
          </select>
        </label>
        <label class="sort-field">
          <span>View</span>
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
      {#if exhibitsShown && selectable.length > 0}
        <button type="button" class="select-toggle" class:on={selectMode} aria-pressed={selectMode}
          onclick={toggleSelectMode}>{selectMode ? "Done" : "Select"}</button>
      {/if}
      <label class="g-search">
        <span class="glass" aria-hidden="true">⌕</span>
        <input type="search" value={gallerySearch} oninput={onGallerySearchInput}
          placeholder="Search library"
          aria-label="Search exhibits and media" />
      </label>
      {#if !inviteTile}
        <button type="button" class="new-exhibit" onclick={() => openCreate()}><span aria-hidden="true">+</span> <span>New exhibit</span></button>
      {/if}
    </div>

  <!-- Selection summary bar (Phase 2, §9): the count + Select-all-in-view + Clear. Visible whenever
       select-mode is on OR a selection exists (the ⌘A / ctrl-click power path) — but ONLY where exhibit
       cards are on screen (review FIX 1: never over the All-images wall). Select-all respects the active
       search — `selectable` is the on-screen, non-template set — so "search Documents → Select all" acts on
       only the filtered exhibits. -->
  {#if exhibitsShown && (selectMode || selectedCount > 0)}
    <div class="selection-bar" role="toolbar" aria-label="Exhibit selection">
      <span class="sel-count" aria-live="polite">{selectedCount} selected</span>
      <button type="button" class="sel-btn" onclick={selectAllInView} disabled={allInViewSelected}>
        Select all ({selectable.length})
      </button>
      <button type="button" class="sel-btn" onclick={clearLibrarySelection} disabled={selectedCount === 0}>Clear</button>
      <span class="sel-actions">
        <!-- Bulk rights edit (Phase 2, §9 / Archie-d2cc): the ONE bulk-edit action — license + credit only
             (title/description stay per-exhibit). Enabled once anything is selected; opens the scrimmed
             BulkRightsDialog scoped to those exhibits. "Rights" mirrors the header's rights vocabulary. -->
        <button type="button" class="sel-btn" onclick={() => (bulkRightsOpen = true)} disabled={selectedCount === 0 || readOnly} title={readOnlyWhy}>
          Rights…
        </button>
        <!-- Bulk delete (Phase 2, §9 / Archie-ddaa): the destructive sibling, sat at the trailing edge. Reuses the
             DetailsEditor two-step morph (see onBulkDeleteClick) — the label names the count on the armed guard,
             echoing the per-exhibit "…this can't be undone" vocabulary. Blur disarms; disabled with no selection. -->
        <button type="button" class="sel-btn danger" class:confirming={deleteConfirming} onclick={onBulkDeleteClick}
          onblur={() => (deleteConfirming = false)} disabled={selectedCount === 0 || readOnly} title={readOnlyWhy}>
          {deleteConfirming
            ? `Delete ${selectedCount} ${selectedCount === 1 ? "exhibit" : "exhibits"}? — can’t be undone`
            : "Delete…"}
        </button>
      </span>
    </div>
  {/if}
  </div>
  {/if}

  <!-- Bulk rights dialog (Phase 2, §9). Scoped to the current selection; selection persists after apply
       (the modality helper closes/returns focus; onbulkrights → App → lib.patchExhibits does the one write). -->
  {#if bulkRightsOpen && BulkRightsDialogLazy.current}
    <BulkRightsDialogLazy.current
      selected={selectedRights}
      onapply={applyBulkRights}
      onclose={() => (bulkRightsOpen = false)}
    />
  {/if}

  {#if hasQuery}
    <!-- Unified search results (Archie-2308): both corpora, regardless of lens. -->
    <section class="results">
      <h2 class="group-head">Exhibits ({shownExhibits.length})</h2>
      {#if shownExhibits.length === 0}
        <p class="no-match">No exhibits match “{filterQuery.trim()}”.</p>
      {:else}
        <ul class="grid {view}">
          {#each shownExhibits as ex (ex.slug)}{@render exhibitCard(ex)}{/each}
        </ul>
      {/if}
      <h2 class="group-head">Media ({shownImages.length})</h2>
      <GalleryWall images={shownImages} query={filterQuery} {onopenobject} />
    </section>
  {:else}
    {#if galleryView === "wall"}
      {#if ownExhibits.length > 0}<GalleryWall images={ownImages} {onopenobject} />{/if}
    {:else}
    <!-- Browsing (Archie-2308 item 4): the user's own exhibits lead the grid. -->
    <ul class="grid {view}">
      {#each ownExhibits as ex (ex.slug)}{@render exhibitCard(ex)}{/each}
      {#if inviteTile}
        <li>
          <button type="button" class="new" onclick={() => openCreate()}>
            <span class="plus" aria-hidden="true">+</span>
            <span class="label">New exhibit</span>
          </button>
        </li>
      {/if}
    </ul>
    {/if}

    {#if exampleExhibits.length > 0}
      <!-- Examples shelf (Archie-2308 item 4): a bundled playground, separated from the user's own work.
           Expanded while the user owns nothing (examplesDefaultOpen); collapses to this header line once
           they have their own exhibit to look at instead — still expandable any time. -->
      <section class="examples">
        <button type="button" class="examples-head" onclick={() => (examplesOpen = !examplesOpen)} aria-expanded={examplesOpen}>
          Examples ({galleryView === "wall" ? exampleImages.length : exampleExhibits.length}) <span class="chevron" aria-hidden="true">{examplesOpen ? "▴" : "▾"}</span>
        </button>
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
</main>

<style>
  /* The curator's table — exhibits as warm paper plates on the gradient ground (Soft Static). */
  /* flex-shrink:0 — .library is a flex child of the fixed-height (.app { height:100vh }) shell. Without it,
     the flex parent clamps .library to the viewport, so a grid taller than the screen overflows the warm box
     and the last rows spill onto the fixed green ground. Keeping full content height makes the warm surface
     cover every row (solid warm page, no green bleed). */
  .library { min-height: 100vh; flex-shrink: 0; box-sizing: border-box; background: var(--surface-canvas); color: var(--ink-canvas-primary); --edge: max(var(--space-8), 50vw - 60rem); padding: var(--space-8) var(--edge); }
  header { margin: 0 0 var(--space-4); }
  .title-row { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--space-4); }
  .hdr-actions { display: inline-flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); max-width: 100%; }
  .librights {
    flex: none; align-self: center; display: inline-flex; align-items: center; gap: var(--space-1);
    font-family: var(--font-ui); font-size: var(--text-ui-sm); text-transform: uppercase; letter-spacing: 0.14em; cursor: pointer;
    padding: var(--space-1) var(--space-3); border-radius: var(--radius-sm);
    background: var(--surface-canvas-raised); color: var(--ink-canvas-secondary); border: 1px solid var(--border-canvas);
    transition: border-color 160ms ease, color 160ms ease;
  }
  .librights:hover { border-color: var(--border-canvas-emphasis); color: var(--ink-canvas-primary); }

  /* Your-name field (Archie-2bf1) — DetailsEditor's field idiom, one level up (library scope, not a form). */
  .identity-field { display: flex; flex-direction: column; gap: var(--space-1); margin-top: var(--space-4); padding-top: var(--space-4); border-top: 1px solid var(--border-paper); }
  .identity-field .field-head {
    font-family: var(--font-ui), sans-serif; font-size: var(--text-ui-xs, 0.7rem); font-weight: 500;
    text-transform: uppercase; letter-spacing: 0.18em; color: var(--ink-paper-muted, var(--ink-paper-secondary)); opacity: 0.6;
  }
  .identity-field input {
    font-family: var(--font-body), serif; font-size: 0.85rem; color: var(--ink-paper-primary);
    background: var(--surface-paper-card); border: 1px solid var(--border-paper);
    border-radius: var(--radius-sm); padding: var(--space-2) var(--space-3); width: 100%; box-sizing: border-box;
  }
  .identity-field input:focus { outline: none; border-color: var(--accent); }
  .identity-field .field-hint { margin: 0; font-family: var(--font-body), serif; font-size: 0.8rem; line-height: 1.5; color: var(--ink-paper-secondary); }
  .librights.set { border-color: var(--border-canvas-emphasis); }
  .librights .dot { color: var(--accent); font-size: 0.55rem; }
  h1 { font-family: var(--font-display); font-weight: 300; font-size: 2.25rem; line-height: 1.1; margin: 0; color: var(--ink-canvas-primary); text-shadow: var(--shadow-text-haze); }
  .lede { font-family: var(--font-body); font-size: 1.25rem; line-height: 1.6; color: var(--ink-canvas-secondary); margin: var(--space-2) 0 0; max-width: 42rem; }
  .lede.own { font-size: 1rem; line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }

  /* Project bar (Archie-2308): demoted to ONE quiet line — SafetyState (header, above) now carries every
     save-state word, so this line only ever answers "where does this library live", plus Open/Close/
     Recents as inline text actions. No card chrome, no button-scale prominence. */
  .projectbar { margin: var(--space-2) 0 0; }
  .line { margin: 0; font-family: var(--font-body); font-size: 0.85rem; color: var(--ink-canvas-secondary); display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2); }
  .sep { color: var(--ink-canvas-muted); }
  .line > span > .sep { margin-left: var(--space-1); }
  /* Chrome comes from .text-link; only the UI face is local. */
  .link {
    font-family: var(--font-ui); font-size: 0.8rem; font-weight: 600; letter-spacing: 0.02em;
  }
  .link:disabled { opacity: 0.5; }
  .save-error { margin: var(--space-2) 0 0; font-family: var(--font-ui); font-size: var(--text-ui-md, 0.75rem); color: var(--semantic-error); }

  /* Lost-binding recovery — warm warning (a missing folder is recoverable, not destructive). */
  .binding-error { display: flex; align-items: center; justify-content: space-between; gap: var(--space-4); flex-wrap: wrap; margin-top: var(--space-3); padding: var(--space-3) var(--space-4); background: var(--surface-canvas-overlay); border-radius: var(--radius-md); box-shadow: inset 3px 0 0 var(--semantic-warning); }
  .binding-error .msg { font-family: var(--font-body); font-size: var(--text-ui-sm, 0.8125rem); color: var(--ink-canvas-primary); }
  .err-actions { display: flex; align-items: center; gap: var(--space-2); }
  .err-actions button { font-family: var(--font-ui); font-size: var(--text-ui-sm, 0.8125rem); letter-spacing: 0.02em; padding: var(--space-1) var(--space-3); cursor: pointer; background: var(--surface-canvas-raised); color: var(--ink-canvas-primary); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); transition: background 160ms ease; }
  .err-actions button:hover { background: var(--surface-canvas-overlay); }
  .err-actions .x { border: none; background: none; font-size: 1rem; color: var(--ink-canvas-muted); padding: 0 var(--space-2); }
  .err-actions .x:hover { background: none; box-shadow: none; color: var(--ink-canvas-primary); }

  /* Recent libraries — a small disclosure now (Archie-2308), not a permanent list (CONTEXT mitigation:
     "metadata, not content" still applies to what's stored, just not to how much is always shown). */
  .recents { margin: var(--space-2) 0 0; }
  .recents ul { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-2); }
  .recents li { display: flex; align-items: stretch; }
  .recent { display: flex; flex-direction: column; gap: 2px; text-align: left; cursor: pointer; padding: var(--space-2) var(--space-3); background: var(--surface-canvas-raised); border-radius: var(--radius-sm) 0 0 var(--radius-sm); transition: background 160ms ease; }
  .recent:hover:not(:disabled) { background: var(--surface-canvas-overlay); }
  .recent:disabled { opacity: 0.5; cursor: default; }
  .r-name { font-family: var(--font-body); font-size: 0.8rem; color: var(--ink-canvas-primary); }
  .r-meta { font-family: var(--font-mono); font-size: var(--text-ui-xs, 0.7rem); color: var(--ink-canvas-secondary); }
  .forget { cursor: pointer; padding: 0 var(--space-2); background: var(--surface-canvas-raised); color: var(--ink-canvas-muted); border: none; border-radius: 0 var(--radius-sm) var(--radius-sm) 0; transition: color 160ms ease; }
  .forget:hover { color: var(--semantic-error); }

  .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); gap: var(--space-5); }

  .card {
    display: flex; flex-direction: column; gap: var(--space-2); width: 100%; height: 100%; min-height: 7.5rem; cursor: pointer; text-align: left;
    padding: var(--space-5);
    background: var(--surface-canvas-raised); color: inherit;
    border-radius: var(--radius-md);
    transition: background 160ms ease, transform 160ms ease;
  }
  .card:hover { background: var(--surface-canvas-overlay); transform: translateY(-2px); }
  /* Per-card pencil (Archie-79be): a quiet glyph button over the card's top-right corner. Faint at rest so
     the grid stays calm (and still visible on touch, where there's no hover), brightening on hover/focus. */
  .card-wrap { position: relative; }
  /* Position + idle-visibility only — the pencil's own look (size/color/border/shadow/hover/focus) is
     the shared .details-pencil (atmosphere.css), so it's identical to every other Details pencil. */
  .edit-meta {
    position: absolute; top: var(--space-3); right: var(--space-3); z-index: 1;
    opacity: 0.5;
  }
  .card-wrap:hover .edit-meta, .card-wrap:focus-within .edit-meta { opacity: 1; }
  .edit-meta:focus-visible { opacity: 1; }
  /* Two lines at most, like the overview's plate titles, so one long title does not open a hole in its row. */
  .title { font-family: var(--font-display); font-size: 1.25rem; font-weight: 400; line-height: 1.2; color: var(--ink-canvas-primary); display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  /* What is at the top of a card keeps clear of the pencil there: a badge, and with no cover the title. */
  .badge, .title:not(.cover + .title) { margin-right: calc(var(--space-3) + 1.85rem); }
  .meta { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4; color: var(--ink-canvas-muted); }
  .hidden-mark { color: var(--ink-canvas-primary); }
  /* Example (template) marker — a soft warm dashed edge + quiet warning label (transient, not yours-yet). */
  .card.template { box-shadow: inset 0 0 0 1px var(--border-canvas-emphasis); }
  .badge { align-self: flex-start; font-family: var(--font-ui); font-size: 0.6rem; font-weight: 600; letter-spacing: 0.14em; text-transform: uppercase; color: var(--semantic-warning); border: 1px solid var(--semantic-warning); border-radius: var(--radius-sm); padding: 1px var(--space-2); }
  /* Freshness badge (Archie-abf9) — a calm collaboration signal, not a warning, so it borrows the
     quiet accent-2 family (Publish's "leading choice" hairline) instead of the Example badge's amber. */
  .badge.freshness { color: var(--accent-2); border-color: var(--accent-2); }
  /* New-exhibit tile (Archie-51cc) — ONE button that opens the create dialog; a soft dashed plate,
     same footprint as an exhibit card. Page-level folder drop (onLibraryDrop) highlights the whole
     .library surface (below), not just this tile — a drop anywhere on the Library scale works. */
  .new {
    display: flex; flex-direction: column; gap: var(--space-2); align-items: flex-start; justify-content: center;
    width: 100%; min-height: 7.5rem; box-sizing: border-box;
    padding: var(--space-5); text-align: left; cursor: pointer;
    background: none; border: 1px dashed var(--border-canvas-emphasis); border-radius: var(--radius-md);
    transition: border-color 160ms ease, background 160ms ease;
  }
  .new:hover, .new:focus-visible { border-color: var(--border-canvas-emphasis); background: var(--surface-canvas-overlay); }
  .plus { font-family: var(--font-display); font-weight: 300; font-size: 1.6rem; line-height: 1; color: var(--ink-canvas-muted); }
  .new .label { font-family: var(--font-body); font-size: 1rem; color: var(--ink-canvas-secondary); }

  /* Compact: the same card, small. */
  .compact { grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: var(--space-3); }
  .compact .card { min-height: 0; gap: var(--space-1); padding: var(--space-2); }
  .compact .title { font-size: 1rem; }
  .compact .title:not(.cover + .title) { min-height: 1.85rem; } /* with no cover, the count starts below the pencil */
  .compact .edit-meta { top: var(--space-2); right: var(--space-2); }

  /* List: one short row for each exhibit. The interface face, because names in a list are read, not looked at. */
  .list { grid-template-columns: minmax(0, 1fr); gap: 0; }
  .list .card {
    display: grid; grid-template-columns: 3rem minmax(0, 1fr) auto minmax(max-content, 24%); align-items: center; column-gap: var(--space-4);
    box-sizing: border-box; height: 2.875rem; min-height: 0; padding: 0 3rem 0 var(--space-2); border: 0; border-bottom: 1px solid var(--border-canvas); border-radius: 0;
  }
  .list .card:hover { transform: none; }
  .list .card.selected { box-shadow: inset 0 0 0 2px var(--accent); }
  .list .card:focus-visible { outline-offset: -2px; } /* outside, the next row covers it */
  .list .card:has(.checkbox) { padding-left: 2.25rem; }
  .list .checkbox { top: calc(50% - 0.575rem); }
  .list .cover { margin: 0; width: 2.5rem; }
  .list .card .title { grid-column: 2; margin: 0; font-family: var(--font-body); font-size: 1rem; -webkit-line-clamp: 1; line-clamp: 1; }
  .list .meta { grid-column: 4; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  /* Before the count, whose column then starts at the same place in every row. */
  .list .badge { grid-area: 1 / 3; align-self: center; justify-self: start; min-width: 0; max-width: 100%; box-sizing: border-box; margin: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .list .edit-meta { top: calc(50% - 0.925rem); right: var(--space-2); }

  /* Page-level folder drop (Archie-8482 "B's best trait grafted"): a folder dragged anywhere over
     the Library opens the create dialog pre-populated — this is the whole-surface affordance for it. */
  .library.drag-over { box-shadow: inset 0 0 0 2px var(--accent); background: var(--accent-muted); }

  /* --- The library bar: full-bleed, so a card never shows beside it. --- */
  .library-bar { margin: 0 calc(-1 * var(--edge)) var(--space-2); padding: var(--space-2) var(--edge); }
  /* Not on a very short screen (a phone on its side, a high zoom): there the bar would take the cards' room. */
  @media (min-height: 25rem) {
    .library-bar { position: sticky; top: 0; z-index: 10; background: var(--surface-canvas); }
    /* A focused card is scrolled clear of the bar, never under it. On what follows the bar, not as the page's
       scroll-padding: that also counts for the bar's own controls, and each focus there would move the page. */
    .library-bar ~ :global(* :is(a, button)) { scroll-margin-top: 12rem; }
  }
  .gallery-bar { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
  .views { display: inline-flex; border: 1px solid var(--border-canvas); border-radius: var(--radius-sm); overflow: hidden; }
  .views button { font-family: var(--font-ui); font-size: var(--text-ui-sm); text-transform: uppercase; letter-spacing: 0.14em; cursor: pointer; padding: 6px var(--space-4); background: transparent; color: var(--ink-canvas-muted); border: none; transition: color 160ms ease, background 160ms ease; }
  .views button.on { background: var(--accent-muted); color: var(--ink-canvas-primary); box-shadow: inset 0 -2px 0 var(--accent); }
  .views button:disabled { opacity: 0.5; cursor: default; }
  .g-search { margin-left: auto; display: inline-flex; align-items: center; gap: var(--space-2); padding: 4px var(--space-3); background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas); border-radius: var(--radius-sm); }
  .g-search .glass { color: var(--ink-canvas-muted); font-size: 0.9rem; }
  .g-search input { background: none; border: none; outline: none; color: var(--ink-canvas-primary); font-family: var(--font-ui); font-size: var(--text-ui-sm); width: 9rem; }
  .new-exhibit { flex: none; cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; letter-spacing: 0.02em; padding: 6px var(--space-4); background: var(--accent); color: var(--ink-on-accent); border: 1px solid var(--accent); border-radius: var(--radius-sm); transition: background 160ms ease; }
  .new-exhibit:hover { background: var(--accent-hover); }
  .g-search input::placeholder { color: var(--ink-canvas-muted); }

  /* --- Exhibit multi-select (Phase 2, §9) — quiet chrome that borrows the overview's idiom. --- */
  /* Select entry: same tracked-mono signal-chrome as the .views toggle; .on when select-mode is armed. */
  .select-toggle {
    font-family: var(--font-ui); font-size: var(--text-ui-sm); text-transform: uppercase; letter-spacing: 0.14em; cursor: pointer;
    padding: 6px var(--space-4); background: transparent; color: var(--ink-canvas-muted);
    border: 1px solid var(--border-canvas); border-radius: var(--radius-sm);
    transition: color 160ms ease, background 160ms ease, border-color 160ms ease;
  }
  .select-toggle:hover { color: var(--ink-canvas-primary); border-color: var(--border-canvas-emphasis); }
  .select-toggle.on { background: var(--accent-muted); color: var(--ink-canvas-primary); border-color: var(--accent); }

  /* Narrow: lens, Sort, View and Select on one row, search and New exhibit on the next, whichever of them are there. */
  @media (max-width: 76rem) {
    .gallery-bar { gap: var(--space-2); }
    .views button, .select-toggle { padding-inline: var(--space-2); letter-spacing: 0.08em; }
    .g-search { flex: 1 1 calc(100% - 10rem); min-width: 0; }
    .g-search input { width: 100%; }
  }
  /* Narrower: Sort, View and Select get a row between those two. The view row then scrolls away and the other rows
     stay, so the bar takes no more of the screen than without Sort. Keyboard focus brings the view row back. */
  @media (max-width: 49rem) {
    .views { flex: 1 0 100%; }
    .views button { flex: 1; }
    .sort-field { flex: 1 1 calc(50% - 3rem); min-width: 0; }
    .sort-field select { flex: 1; min-width: 0; }
    .library-bar:has(.sort-field):not(:has(.views :focus-visible)) { top: calc(-1.75rem - var(--space-2)); }
    /* In a list the count goes below the name, so the name gets the width. */
    .list .card { grid-template-columns: 3rem minmax(0, max-content) minmax(0, 1fr); column-gap: var(--space-2); align-content: center; row-gap: 0; }
    .list .card:has(.badge) { grid-template-columns: 3rem minmax(0, max-content) minmax(3rem, 1fr); } /* room for "+12" */
    .list .cover { grid-row: 1 / 3; }
    .list .card .title { grid-column: 2 / -1; }
    .list .meta { grid-area: 2 / 2; line-height: 1.2; }
    .list .badge { grid-area: 2 / 3; }
    .list .from { display: none; }
  }

  /* Phone: tighter controls. */
  @media (max-width: 35rem) {
    .hdr-actions { gap: var(--space-1); }
    .librights { padding-inline: var(--space-2); letter-spacing: 0.08em; }
    .sort-field span { display: none; }
    .sort-field select { padding-inline: var(--space-1); }
  }

  /* Selection summary bar: the count + Select-all/Clear + the bulk actions. Mirrors ExhibitOverview's
     .selection-tray look. */
  .selection-bar { margin-top: var(--space-2); display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); padding: var(--space-2) var(--space-4); background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-md); }
  .sel-count { font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; letter-spacing: 0.02em; color: var(--ink-canvas-primary); }
  .sel-btn {
    font-family: var(--font-ui); font-size: var(--text-ui-sm); letter-spacing: 0.02em; cursor: pointer;
    padding: var(--space-1) var(--space-3); background: var(--surface-canvas-raised); color: var(--ink-canvas-secondary);
    border: 1px solid var(--border-canvas); border-radius: var(--radius-sm); transition: color 160ms ease, border-color 160ms ease, background 160ms ease;
  }
  .sel-btn:hover:not(:disabled) { color: var(--ink-canvas-primary); border-color: var(--border-canvas-emphasis); background: var(--surface-canvas-overlay); }
  .sel-btn:disabled { opacity: 0.5; cursor: default; }
  /* Destructive bulk action (Archie-ddaa): a quiet error-tinted button that warms into a semantic-error fill on
     hover and on the armed second-click guard — the toolbar echo of DetailsEditor's per-exhibit .remove (3f4c). */
  .sel-btn.danger { color: var(--semantic-error); }
  .sel-btn.danger:hover:not(:disabled) { color: var(--ink-on-accent); background: var(--semantic-error); border-color: transparent; }
  .sel-btn.danger.confirming { color: var(--ink-on-accent); background: var(--semantic-error); border-color: transparent; font-weight: 600; }
  .sel-actions { margin-left: auto; display: inline-flex; align-items: center; gap: var(--space-2); }

  /* Selected card: the same 2px accent ring ExhibitOverview draws on a selected plate. */
  .card.selected { box-shadow: 0 0 0 2px var(--accent); }
  /* No `.card.selected:hover` rule any more: it existed ONLY to re-assert this ring over the lift
     that `.card:hover` used to set. `.card:hover` no longer touches box-shadow, so the ring above
     survives hover on its own. If a shadow is ever put back on `.card:hover`, this rule has to come
     back with it or selection will vanish under the cursor. (Archie-1244) */
  /* Select-mode checkbox (top-left) — identical to ExhibitOverview's .checkbox. */
  .checkbox { position: absolute; top: var(--space-2); left: var(--space-2); z-index: 1; width: 1.15rem; height: 1.15rem; border-radius: var(--radius-sm); border: 2px solid var(--border-canvas-emphasis); background: var(--surface-canvas-raised); }
  .checkbox.checked { background: var(--accent); border-color: var(--accent); }
  .checkbox.checked::after { content: "✓"; position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 0.8rem; color: var(--ink-on-accent); }

  /* Card cover thumbnail (Phase 3.2) — a full-width plate above the title; the card becomes a real visual card. */
  .cover { display: block; width: 100%; margin-bottom: var(--space-1); }
  .no-match { margin: 0 0 var(--space-4); font-family: var(--font-body); font-size: 1rem; color: var(--ink-canvas-secondary); }

  /* Examples shelf (Archie-2308 item 4) — the bundled playground, visually separated below the user's own
     work: a plain disclosure header (not a card), expandable any time. */
  .examples { margin: var(--space-10) 0 0; }
  .examples-head {
    display: inline-flex; align-items: center; gap: var(--space-2);
    font-family: var(--font-ui); font-size: var(--text-ui-sm, 0.8125rem); font-weight: 600;
    letter-spacing: 0.14em; text-transform: uppercase; color: var(--ink-canvas-secondary);
    background: none; border: none; padding: 0; cursor: pointer; transition: color 160ms ease;
  }
  .examples-head:hover { color: var(--ink-canvas-primary); }
  /* Deliberately NOT .text-link: this is a disclosure toggle, not a link, and amber+underline on an
     uppercase tracked heading would fight the house heading recipe. The problem it shares with the
     links — indistinguishable from an inert heading at rest — is solved by tinting the chevron, which
     is always rendered (▴/▾) and paired with aria-expanded. That hue is the resting cue. */
  .chevron { font-size: 0.7rem; color: var(--accent-2); }
  .examples-contract { margin: var(--space-2) 0 var(--space-4); font-family: var(--font-body); font-size: 0.85rem; line-height: 1.5; color: var(--ink-canvas-secondary); }

  /* Unified search results (Archie-2308 item 3) — both corpora, labeled, regardless of the browsing lens. */
  .group-head { margin: 0 0 var(--space-4); font-family: var(--font-ui); font-size: var(--text-ui-sm, 0.8125rem); font-weight: 600; letter-spacing: 0.14em; text-transform: uppercase; color: var(--ink-canvas-muted); }
  .results .group-head:not(:first-child) { margin-top: var(--space-10); }
</style>
