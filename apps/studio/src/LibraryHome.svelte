<script lang="ts">
  import { pageHeading } from "./page-heading.js";
  import CloseMatches from "@render/svelte/CloseMatches.svelte";
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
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
  import { type AnnotationLog, type Binding, type MetadataEntry, type RecentProject, type RightsFields } from "@render/core";
  import { lazyComponent, lazyPart } from "./lazy.svelte.js";
  import { partOrNotice } from "./missing-part.svelte.js";
  import { patchWhereNone, type RightsFieldsPatch } from "./bulk-rights.js";
  import { rightsOf } from "./rights-of.js";
  import type { CollectionPreview, CollectionImportOutcome, FolderImportOutcome } from "./ingest-flows.js";
  import type { DiscoveredManifest } from "./collection-import.js";
  import type { ManifestPlan } from "./iiif-import.js";
  import HeaderActions from "./HeaderActions.svelte";
  import type { MenuAct } from "./Menu.svelte";
  import GalleryThumb from "./GalleryThumb.svelte";
  import GalleryWall from "./GalleryWall.svelte";
  import { onMount, tick, untrack, type Snippet } from "svelte";
  import { flattenLibraryImages, coverOf, countByExhibit, filterExhibits, filterImages, itemsNamed, itemsToChoose, searchLibrary, whyFound, whyItemFound, createSearchDebouncer, type GalleryImage } from "./gallery-data.js";
  import { exhibitNames } from "./exhibit-names.js";
  import type { LibraryNote } from "./library-notes.js";
  import { openLibraryId } from "./open-library.js";
  import type { Imported } from "./stopped-imports.js";
  import { examplesDefaultOpen, partitionExhibits, sortExhibits, inOrderOf, type LibraryPlace } from "./library-home.js";
  import { applyClick, pickAcross, selectAcross, selectAll, selectableSlugs, reconcileSelection, type ClickMods } from "./library-selection.js";
  import { searchWithDates } from "./found-line.js";
  import { itemKey } from "./library-items.js";
  import type { ItemPlace } from "./removal.js";
  import { addTags, tagsInUse } from "./item-tags.js";
  import type { DetailsPatches } from "./details-edits.js";
  import type { PlannedUpdate } from "./metadata-import.js";
  import { modality } from "./modality.svelte";
  import { typingInField } from "./shortcuts.js";
  import { isTauri } from "./tauri-fs.js";
  import { viewPrefs, type LibrarySort, type OverviewDensity } from "./view-prefs.svelte.js";
  import { receiveFolderDrop } from "./folder-drop.js";
  import { fetchExampleNotes } from "./seed-data.js";
  import CollectionBar from "./CollectionBar.svelte";
  import SelectionBar from "./SelectionBar.svelte";
  import UndoLine from "./UndoLine.svelte";
  import UndoNote from "./UndoNote.svelte";
  import ShowSelect from "./ShowSelect.svelte";
  import ViewSelect from "./ViewSelect.svelte";
  import { LACKS, lacksLicence, noLicenceMeans, type Lack } from "./item-lacks.js";

  // Closed drawers and dialogs are not part of the library's first paint. Load each surface only
  // after its trigger is used so the landing bundle contains the cards and controls it actually shows.
  const DetailsEditorLazy = lazyComponent(() => import("./DetailsEditor.svelte"));
  const PropsDrawerLazy = lazyComponent(() => import("./PropsDrawer.svelte"));
  const CreateExhibitDialogLazy = lazyComponent(() => import("./CreateExhibitDialog.svelte"));
  const BulkRightsDialogLazy = lazyComponent(() => import("./BulkRightsDialog.svelte"));
  const AddTagsDialogLazy = lazyComponent(() => import("./AddTagsDialog.svelte"));
  const MetadataImportLazy = lazyComponent(() => import("./MetadataImport.svelte"));

  let {
    exhibits,
    freshness = {},
    onopen,
    oncreate,
    oncreatefromfolder,
    oncreatefromfolders,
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
    onopenfile,
    onopenfolder,
    onaddcopy,
    takelibrary,
    goOn,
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
    onlibrarydetails,
    onmoveitems,
    loadnotes,
    imported = $bindable(null),
    lack = $bindable("all"),
    undoTells = false,
    ondelete,
    onreorder,
    undoNote,
    onopenobject,
    onopensection,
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
    /** A folder of folders: one exhibit for each, made while this page stays (ingest-flows' newExhibitsFromFolder). */
    oncreatefromfolders?: ((files: File[], hooks: { signal: AbortSignal; onProgress: (done: number, total: number) => void }) => Promise<FolderImportOutcome>) | undefined;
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
    onopenfile: () => void;
    /** Absent where the browser cannot open a folder. */
    onopenfolder?: (() => void) | undefined;
    /** Add the library of a colleague to this one. */
    onaddcopy: () => void;
    /** Were these dropped or chosen files a library? App then opened it, or said what to do. */
    takelibrary: (files: File[]) => Promise<boolean>;
    /** The place where the last visit stopped. */
    goOn?: { label: string; run: () => void } | undefined;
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
     *  Only the gated fields are in the patch (see bulk-rights.ts) — App applies it, with an Undo. `items`: items of
     *  these exhibits that change in the same act, by itemKey, and what the line with the Undo says. */
    onbulkrights: (slugs: string[], patch: RightsFieldsPatch, items?: { patches: DetailsPatches; said: string }) => boolean | void;
    /** Change items of many exhibits in one act with one Undo (library-items.ts). By itemKey; `said` is the line with the Undo. */
    /** Ask where these items go. */
    onmoveitems?: ((items: ItemPlace[]) => void) | undefined;
    onlibrarydetails?: ((patches: DetailsPatches, said?: string) => boolean | void) | undefined;
    /** Exhibits that an import made. App has it, because it can come from the page before this one (stopped-imports.ts). */
    imported?: Imported | null;
    /** Every exhibit's notes, by the exhibit's id (not its slug). It reads them all from the disk: ask when they are needed, not at the start. */
    loadnotes?: (slugs: ReadonlySet<string>) => Promise<Record<string, AnnotationLog>>;
    /** Ask to delete these exhibits (App: the question, the teardown and the Undo). Never a template: those are
     *  not selectable (selectableSlugs), and their About page has no Delete. */
    ondelete: (slugs: string[]) => void;
    /** Put the person's own exhibits in this order, by id, for visitors too. */
    onreorder: (ids: string[], moved: { slug: string; message: string }) => void;
    /** What was just deleted or changed, with its Undo. */
    undoNote?: Snippet | undefined;
    /** It says what an Undo took back, and has no Undo itself. */
    undoTells?: boolean;
    /** All-images wall click-through (Phase 3.2): open an object in ITS exhibit's editor. App owns the
     *  cross-exhibit navigation (openExhibit → object → editor); this only signals which object. */
    /** `noteId`: open this note of the item too. */
    onopenobject: (slug: string, objId: string, noteId?: string) => void;
    onopensection: (slug: string, sectionId: string) => void;
    /** Local display name (Archie-2bf1) — "" = anonymous/never chosen. The PERMANENT counterpart to the
     *  lazy IdentityPrompt: always editable here, never gated on a trigger. Persisted as archie.displayName.v1. */
    identity?: string;
    onidentity: (name: string) => void;
    // --- Transient screen state (ADR-0024 #6). The search text is bindable so App remembers it within the
    // session (the library is one place; App-level state survives this component's remount, resets on load).
    // (The Exhibits/All-images lens is a PERSISTED view preference owned elsewhere — not bindable here.) ---
    /** The shared search box text (filters the active view). */
    gallerySearch?: string;
    /** On All items: show only the items that lack this. */
    lack?: Lack | "all";
    /** Where the person was on this page, and the exhibit (or the media item on the wall) they opened from it. */
    cameFrom?: LibraryPlace | undefined;
  } = $props();

  // Archie's Back returns to the exhibit, as the browser's does. The scroll place first, so that nothing moves; then
  // the card has the focus, and comes into view if a new sort order has put it somewhere else.
  onMount(() => {
    if (exhibits.some((e) => isTemplate(e.slug))) (window.requestIdleCallback ?? window.setTimeout)(fetchExampleNotes);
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
  let selectMode = $state(false);
  let choosing = $state(false); // items of all exhibits (below)
  const sort = $derived(canArrange ? viewPrefs.librarySort : "library");
  /** The order when Select began, or when the person chose another. What an act changes would else go to the top of
   *  "Recently changed", still selected and out of sight. The library order moves only when the person moves something in it. */
  const heldOrder = $derived.by(() => { const by = sort; return by !== "library" && (selectMode || choosing) ? untrack(() => sortExhibits(exhibits, by).map((e) => e.slug)) : null; });
  const sorted = $derived(heldOrder ? inOrderOf(exhibits, heldOrder) : sortExhibits(exhibits, sort));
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
    { label: "Open a library file…", run: onopenfile, disabled: bindingBusy || readOnly },
    ...(onopenfolder ? [{ label: "Open a library folder…", run: onopenfolder, disabled: bindingBusy || readOnly }] : []),
    { label: "Add a colleague’s copy…", run: onaddcopy, disabled: bindingBusy || readOnly },
    ...(recents.length > 0 ? [{ label: recentsOpen ? "Close recent libraries" : "Recent libraries…", run: toggleRecents }] : []),
    ...(binding.kind !== "unbound" ? [{ label: `Stop saving to this ${binding.kind}`, run: onclose, disabled: bindingBusy || readOnly }] : []),
    { label: "Library details…", run: () => (rightsOpen = true) },
    ...(onlibrarydetails && ownExhibits.some((e) => e.objects.length > 0) ? [{ label: "Import metadata for all items…", run: () => (listOpen = true), disabled: readOnly }] : []),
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
  const nameOf = $derived(exhibitNames([...ownExhibits, ...exampleExhibits]));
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
  const searchDebouncer = createSearchDebouncer((q) => { filterQuery = q; showFromStart(); });
  $effect(() => () => searchDebouncer.cancel()); // no committing into a destroyed component
  function onGallerySearch(text: string) {
    gallerySearch = text;
    searchDebouncer.schedule(text);
  }

  let bar = $state<CollectionBar>();
  const showFromStart = () => void tick().then(() => bar?.showFromStart());
  /** To one of the two groups that a search found, past however many the other one has. */
  function showGroup(id: string) {
    const head = document.getElementById(id);
    head?.scrollIntoView();
    head?.focus({ preventScroll: true });
  }
  function setLens(view: "exhibits" | "wall") {
    if (view === "exhibits") stopChoosing();
    viewPrefs.setGalleryView(view);
    showFromStart();
  }
  function setSort(e: Event) {
    viewPrefs.setLibrarySort((e.currentTarget as HTMLSelectElement).value as LibrarySort);
    showFromStart();
  }

  // The notes are read at the first typed letter. While this page stays they change only with the list of exhibits (an
  // import, an undone delete, another library), so each exhibit is read once for each visit, by its id.
  let notesByExhibit = $state.raw<ReadonlyMap<string, readonly LibraryNote[]>>(new Map());
  let notesFailed = $state(false);
  let reading = false;
  let readOf = openLibraryId(); // two copies of one library have exhibits with the same ids
  // Reactive, because the search can ask for them before they are here.
  let finder = $state.raw<typeof import("./library-notes.js")>();
  let FoundNotes = $state.raw<typeof import("./FoundNotes.svelte").default>();
  const unread = $derived(exhibits.filter((ex) => !notesByExhibit.has(ex.id)));
  async function readNotes() {
    if (readOf !== openLibraryId()) { readOf = openLibraryId(); notesByExhibit = new Map(); }
    if (!loadnotes || reading) return;
    reading = true;
    notesFailed = false;
    try {
      while (unread.length > 0 || !finder) {
        const now = unread, library = readOf;
        const parts = Promise.all([import("./library-notes.js"), import("./FoundNotes.svelte")]).then(([find, list]) => { FoundNotes = list.default; return (finder = find); }); // the narratives do not wait for the notes
        const [{ notesOfLibrary }, logs] = await Promise.all([parts, loadnotes(new Set(now.map((ex) => ex.slug)))]);
        if (library !== readOf) continue; // these are of the library that was here before
        const all = new Map(notesByExhibit);
        for (const ex of now) all.set(ex.id, notesOfLibrary([ex], logs));
        notesByExhibit = all;
      }
    } catch (e) {
      console.warn("[library] the notes could not be read for the search", e);
      notesFailed = true;
    } finally { reading = false; }
  }
  $effect(() => {
    void unread;
    if (gallerySearch.trim() || only === "notes") return untrack(() => void readNotes());
    if (galleryView !== "wall" || ownImages.length === 0) return;
    // All items can show those without notes, and its menu says how many: not before the pictures.
    if (!window.requestIdleCallback) { const later = setTimeout(readNotes, 500); return () => clearTimeout(later); }
    const later = requestIdleCallback(() => void readNotes(), { timeout: 2000 });
    return () => cancelIdleCallback(later);
  });
  const itemAt = $derived(new Map<string, GalleryImage>(notesByExhibit.size > 0 || finder ? allImages.map((im) => [itemKey(im.exhibitSlug, im.objectId), im]) : []));
  const itemIn = (slug: string, objId: string) => itemAt.get(itemKey(slug, objId));
  const itemOf = (n: LibraryNote) => itemAt.get(itemKey(n.exhibitSlug, n.object.id));
  const sectionsHere = $derived(finder?.sectionsOfLibrary([...ownExhibits, ...exampleExhibits]) ?? []);
  /** Not of an exhibit that was deleted since they were read, or that is hidden. */
  const notesHere = $derived(exhibits.flatMap((ex) => notesByExhibit.get(ex.id) ?? []).filter(itemOf));
  const lookingInNotes = $derived(!!loadnotes && (unread.length > 0 || !finder) && !notesFailed);

  // All items, or only those that lack something. The menu is only there, so its choice counts only there.
  const only = $derived(galleryView === "wall" && ownImages.length > 0 ? lack : "all");
  const withNotes = $derived(new Set(notesHere.map((n) => itemKey(n.exhibitSlug, n.object.id))));
  const lacks: Partial<Record<Lack, (im: GalleryImage) => boolean>> = {
    notes: (im) => !lookingInNotes && !notesFailed && !withNotes.has(itemKey(im.exhibitSlug, im.objectId)),
    licence: lacksLicence,
    hidden: (im) => !!im.hidden,
  };
  const lacking = $derived((Object.keys(lacks) as Lack[]).map((id) => ({ id, n: id === "notes" && lookingInNotes ? undefined : ownImages.filter(lacks[id]!).length })));
  const wallImages = $derived(only === "all" ? ownImages : ownImages.filter(lacks[only] ?? (() => true)));
  /** What the list means, or why it is empty. */
  const onlySays = $derived(only === "all" ? "" : only === "notes" && notesFailed ? "The notes could not be read." : only === "notes" && lookingInNotes ? "Looking in the notes…"
    : wallImages.length === 0 ? LACKS[only].none : only === "licence" ? noLicenceMeans(ownImages) : "");
  /** Only items are on the screen, and only the person's own. */
  const onlyItems = $derived(choosing || only !== "all");

  // Before the notes are here nobody knows that nothing has the word, so nothing is guessed.
  const found = $derived(lookingInNotes ? searchWithDates(filterQuery) : searchLibrary([...ownExhibits, ...exampleExhibits], allImages, filterQuery, [...notesHere, ...sectionsHere]));
  const shownNotes = $derived(finder?.findNotes(notesHere, filterQuery, found) ?? []);
  const shownSections = $derived(finder?.findSections(sectionsHere, filterQuery, found) ?? []);
  /** It names what was searched, so that nobody reads it as "it is not here". */
  const notFound = (of: string, more = " and file names") => `No “${filterQuery.trim()}” in the titles, descriptions, details, credits${more} ${of}.`;
  const FIRST_NOTES = 12;
  let allNotesFor = $state(""), allSectionsFor = $state("");
  const foundNotes = $derived(allNotesFor === filterQuery ? shownNotes : shownNotes.slice(0, FIRST_NOTES));
  const shownImages = $derived(filterImages(allImages, filterQuery, found));
  // One letter finds thousands of images, and each letter would draw them all. The first two rows or so say if the
  // search is right; the person asks for the rest.
  const FIRST_FOUND = 24;
  let allFoundFor = $state(""); // the search whose images are all asked for
  const itemsFound = $derived(onlyItems ? itemsToChoose(wallImages, filterQuery, found) : shownImages);
  const foundImages = $derived(allFoundFor === filterQuery ? itemsFound : itemsFound.slice(0, FIRST_FOUND));
  // An exhibit is also found by the titles of its items. Not by their details: one creator can be in all exhibits, and
  // all of these would stand before the items.
  const mediaHits = $derived(countByExhibit(filterQuery.trim() ? itemsNamed(shownImages, found) : []));
  const shownExhibits = $derived([ownExhibits, exampleExhibits].flatMap((shelf) => filterExhibits(shelf, filterQuery, mediaHits, found)));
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

  // `shownExhibits` is what is on the screen, in display order, and `selectableSlugs` drops templates from it.
  // So a shift-range or Select all after a search takes only the filtered, own exhibits (§9).
  const selectable = $derived(selectableSlugs(shownExhibits, isTemplate));
  // Exhibit selection only applies where exhibit cards are on screen — the All-images wall (no query) shows
  // media, not exhibits, so Select is hidden there.
  const exhibitsShown = $derived(!onlyItems && (hasQuery || galleryView !== "wall"));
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
  const selectedExhibits = $derived(exhibits.filter((e) => selection.has(e.slug)));
  function applyBulkRights(patch: RightsFieldsPatch, alsoItems: boolean) {
    if (choosing) return onlibrarydetails?.(new Map([...chosen.selection].map((key) => [key, patch])));
    if (!alsoItems) return onbulkrights([...selection], patch);
    const patches = new Map(selectedExhibits.flatMap((e) => e.objects.flatMap((o) => { const fill = patchWhereNone(o, patch); return fill ? [[itemKey(e.slug, o.id), fill] as const] : []; })));
    const words = ["rights" in patch ? "licence" : "", "requiredStatement" in patch ? "credit" : ""].filter(Boolean).join(" and ");
    return onbulkrights([...selection], patch, { patches, said: `Changed the ${words} of ${selectedCount} ${selectedCount === 1 ? "exhibit" : "exhibits"}, and of ${patches.size} of ${selectedCount === 1 ? "its" : "their"} items that had none.` });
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
  // --- Order. Visitors get the exhibits in the library order. A drag, a position for what is selected, and "Keep this
  // order" beside a sort change it, as on the Items page. Omeka Classic orders the items of a collection by dragging too
  // (https://omeka.org/classic/docs/Plugins/ItemOrder/), but on a page of its own, below the collection. ---
  const reorderable = $derived(!readOnly && canArrange && sort === "library" && !hasQuery && exhibitsShown);
  const orderOff = $derived(readOnlyWhy ?? (hasQuery ? "Clear the search first: it shows only some of your exhibits." : ""));
  const SORTED_BY: Partial<Record<LibrarySort, string>> = { name: "their names", items: "their number of items" }; // the newest first is where the author works, not an order for visitors
  let list = $state<HTMLElement>();
  let sortSelect = $state<HTMLSelectElement>();
  // What moves them is not in the start of Studio. When it does not load, the notice of App says so.
  const orderPart = lazyPart(async () => {
    const part = await partOrNotice(import("./exhibit-order.svelte.js"));
    if (!part) throw new Error("the exhibits cannot be moved");
    return part;
  });
  const order = $derived.by(() => {
    const part = reorderable || selectMode || selectedCount > 0 ? orderPart.current : null;
    return part && untrack(() => ({ ...part, moves: part.createExhibitOrder({
      exhibits: () => ownExhibits, chosen: () => selection, nameOf: (slug) => nameOf(ownExhibits.find((e) => e.slug === slug)!),
      list: () => list, across: () => view !== "list", top: () => bar?.bottom() ?? 0, onreorder,
    }) }));
  });
  $effect(() => { const drag = order?.moves.drag; if (!reorderable) drag?.stop(); return drag?.stop; });
  function moveSelection(place: number) {
    const first = selectedExhibits[0];
    order?.moves.moveChosen(place);
    void tick().then(() => { if (first) document.querySelector(`[data-exhibit="${CSS.escape(first.slug)}"]`)?.scrollIntoView({ block: "center" }); });
  }
  function showLibraryOrder() { viewPrefs.setLibrarySort("library"); }
  function keepThisOrder() {
    const first = ownExhibits[0];
    if (!first || orderOff) return;
    onreorder(ownExhibits.map((e) => e.id), { slug: first.slug, message: `Visitors now get the exhibits in the order of ${SORTED_BY[sort]}.` });
    showLibraryOrder();
    sortSelect?.focus(); // the button that was pressed goes away
  }

  function toggleSelectMode() { selectMode = !selectMode; if (!selectMode) clearLibrarySelection(); }

  // --- Items of all exhibits, for tags. While they are chosen only items are on the screen, and each search can add more. ---
  let chosen = $state.raw<{ selection: Set<string>; anchor: string | null }>({ selection: new Set(), anchor: null });
  const itemKeys = $derived(choosing ? (hasQuery ? itemsFound : wallImages).map((im) => itemKey(im.exhibitSlug, im.objectId)) : []);
  const chosenHidden = $derived.by(() => { const here = new Set(itemKeys); return [...chosen.selection].filter((key) => !here.has(key)).length; });
  function chooseItem(key: string, mods: ClickMods) {
    if (!choosing) choosing = true;
    chosen = pickAcross(chosen, key, mods, itemKeys);
  }
  function stopChoosing() { choosing = false; clearChosen(); }
  function clearChosen() { chosen = { selection: new Set(), anchor: null }; }
  $effect(() => {
    if (chosen.selection.size === 0) return;
    const r = reconcileSelection(chosen, ownImages.map((im) => itemKey(im.exhibitSlug, im.objectId)));
    if (r.selectionChanged) chosen = r.state;
  });
  let tagsOpen = $state(false);
  let listOpen = $state(false);
  const inExhibits = (keys: Iterable<string>) => { const n = new Set([...keys].map((key) => key.split("/")[0])).size; return `in ${n} ${n === 1 ? "exhibit" : "exhibits"}`; };
  const itemsOf = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;
  function giveTags(tags: string[]) {
    const items = ownExhibits.flatMap((e) => e.objects.map((o) => ({ ...o, id: itemKey(e.slug, o.id) }))).filter((o) => chosen.selection.has(o.id));
    const patches = addTags(items, tags);
    if (patches.size > 0 && onlibrarydetails?.(patches, `Added ${tags.map((t) => `“${t}”`).join(", ")} to ${itemsOf(patches.size)} ${inExhibits(patches.keys())}.`) === false) return false;
    tagsOpen = false;
  }
  function applyList(updates: PlannedUpdate[]) {
    const patches = new Map(updates.map((u) => [itemKey(u.slug!, u.objectId), u.patch]));
    return onlibrarydetails?.(patches, `Updated ${itemsOf(patches.size)} ${inExhibits(patches.keys())} from your spreadsheet.`);
  }

  // Keyboard: Esc clears the selection first, then leaves select-mode (CONTEXT.md dismissal contract — Esc
  // clears an active selection before anything else), and ⌘/Ctrl-A selects all selectable-in-view (the same
  // search-respecting Select-all the bar button runs). Bail when ANY scrim/floater is up (review FIX 2):
  // App's scrim gate only preventDefaults Esc, so `e.defaultPrevented` wouldn't stop ⌘A leaking behind an
  // App-owned scrim (shortcuts sheet / tutorial / publish) reachable at library scale — checking the shared
  // `modality` store covers every scrim, App-owned or local, for every key. App's overview ⌘A / Esc rungs
  // are view-gated OFF at the library scale, so there is no double-handling of the keys we do act on.
  function onSelectionKey(e: KeyboardEvent) {
    if (e.defaultPrevented || modality.hasScrim || modality.hasFloater) return;
    if (choosing) {
      if (e.key === "Escape") { e.preventDefault(); if (chosen.selection.size > 0) clearChosen(); else choosing = false; }
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a" && !typingInField(e)) { e.preventDefault(); chosen = selectAcross(chosen, itemKeys); }
      return;
    }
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

  // Folders that became exhibits, with the way back. A later act on this page has its own line, and takes its place.
  // Not what an Undo by the keys says: then the import is still here, and its line has the only Undo for it.
  $effect(() => { if (undoNote && !undoTells) imported = null; });
  $effect(() => () => { imported = null; }); // whoever opens an exhibit can write in it, and this Undo would take that too
  function undoImported() {
    // Another library can have exhibits at the same addresses.
    if (imported?.inOpenLibrary()) onundoimport?.(imported.slugs.filter((slug) => exhibits.some((e) => e.slug === slug)));
    imported = null;
  }

  // Page-level folder drop (Archie-8482 "B's best trait grafted"): dropping a folder anywhere on
  // the Library scale opens the create dialog pre-populated on the folder path, skipping the
  // in-dialog dropzone step. Lives here (not App.svelte) — this is a Library-scale affordance, not
  // an editor one.
  let libraryDragOver = $state(false);
  // Of files only: a drag of a picture or of text that is on the page makes nothing here.
  const bringsFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
  async function onLibraryDrop(e: DragEvent) {
    e.preventDefault();
    libraryDragOver = false;
    await receiveFolderDrop(e, (files) => void takelibrary(files).then((taken) => { if (!taken) openCreate(files); }));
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

{#snippet tools()}
  {#if canArrange}
    <label class="sort-field">
      <select value={viewPrefs.librarySort} bind:this={sortSelect} onchange={setSort} aria-label="Sort exhibits">
        <option value="library">Library order</option>
        <option value="recent">Recently changed</option>
        <option value="name">Name</option>
        <option value="items">Number of items</option>
      </select>
    </label>
    {#if SORTED_BY[sort]}
      <button type="button" class="keep" disabled={!!orderOff} title={orderOff || "Makes this the library order, which visitors get"} data-one-press onclick={keepThisOrder}>Keep this order</button>
    {/if}
    <ViewSelect label="View exhibits as" onview={showFromStart} />
  {/if}
  <!-- Multi-select entry (Phase 2, §9). Only where there is something selectable. A live selection also surfaces the
       selection bar by the power path (⌘/ctrl-click) without this. -->
  {#if selectable.length > 0}
    <button type="button" class:on={selectMode} onclick={toggleSelectMode}>{selectMode ? "Done" : "Select"}</button>
  {/if}
{/snippet}

<!-- The items of all exhibits: what the Items page has for those of one. -->
{#snippet itemTools()}
  <button type="button" onclick={() => (listOpen = true)} disabled={readOnly} title={readOnlyWhy}>Import metadata…</button>
  <ShowSelect bind:value={lack} counts={lacking} onchange={showFromStart} />
  <button type="button" class:on={choosing} onclick={() => { if (choosing) stopChoosing(); else { clearLibrarySelection(); selectMode = false; choosing = true; } }}>{choosing ? "Done" : "Select"}</button>
{/snippet}

<svelte:window onkeydown={onSelectionKey} />

<main
  bind:this={main}
  class="library"
  inert={opening}
  class:drag-over={libraryDragOver}
  ondragover={(e) => { e.preventDefault(); libraryDragOver = bringsFiles(e); }}
  ondragleave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) libraryDragOver = false; }}
  ondrop={onLibraryDrop}
>
  <header>
    <div class="titles">
      <p class="eyebrow">Archie Studio</p>
      <h1 use:pageHeading={""}>{libTitle && libTitle.trim() ? libTitle : "Library"}</h1>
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
        <input dir="auto" data-scratch value={identity} placeholder="e.g. Ada Lovelace" autocomplete="off"
          oninput={(e) => onidentity((e.currentTarget as HTMLInputElement).value)} aria-label="Your name" />
        <p class="field-hint">Colleagues and visitors see it under the notes that you write or change, also on a published site and in the files that you give away. Leave it empty to write without a name. A note that has your name keeps it until you change that note.</p>
      </div>
    </PropsDrawerLazy.current>
    {/if}

    <!-- The create/import dialog (Archie-51cc) — its own scrimmed surface; see openCreate() above
         for the single-scrim handoff with the PropsDrawer. Scope is fixed to "new-exhibit" here —
         the "add-to-exhibit" scope (Archie-56cf) is a separate instance, mounted globally by App.svelte. -->
    {#if createOpen && CreateExhibitDialogLazy.current}
    <CreateExhibitDialogLazy.current
      prefillFolderFiles={createPrefillFolder}
      {takelibrary}
      {oncreate}
      {oncreatefromfolder}
      {oncreatefromfolders}
      onimported={(what) => (imported = what)}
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
                <span class="r-name" dir="auto">{r.name}</span>
                <span class="r-meta">{r.kind} · {ago(r.lastOpened)}{r.reopenable ? "" : " · re-pick to open"}</span>
              </button>
              {#if r.id !== binding.handleKey}<button class="forget" data-one-press onclick={() => onforgetrecent(r)} aria-label="Forget {r.name}" title="Remove from recents"><Icon of={icon.close} /></button>{/if}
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
    {@const why = whyFound(ex, filterQuery, mediaHits, found)}
    {@const notes = [
      ...(hasQuery && isTemplate(ex.slug) ? ["Example"] : []),
      ...(why ? [why] : []),
      ...(freshness[ex.slug] ? [freshness[ex.slug]] : []),
      ...(ex.unlisted ? ["Hidden from gallery"] : []),
    ]}
    <li data-row={ex.id} class:dragging={order?.moves.drag.now?.id === ex.id}>
      <!-- In select-mode a selectable card is a TOGGLE (aria-pressed reflects it); a template is inert
           there and off-mode it opens the exhibit (onCardClick routes both). -->
      <button class="card" class:selected data-exhibit={ex.slug}
        aria-pressed={selectMode && canSelect ? selected : undefined}
        onpointerdown={(e) => { if (reorderable && canSelect && e.pointerType !== "touch") order?.moves.drag.down(e, ex.id); }}
        ondragstart={(e) => e.preventDefault()}
        onclick={(e) => onCardClick(ex, e)}>
        {#if selectMode && canSelect}<span class="checkbox" class:checked={selected} aria-hidden="true"></span>{/if}
        <span class="cover">{#if cover}{#key cover.source}<GalleryThumb slug={cover.slug} source={cover.source} mediaType={cover.mediaType} tileSource={cover.tileSource} alt="" />{/key}{/if}</span>
        <span class="title" dir="auto" title={nameOf(ex)}>{nameOf(ex)}</span>
        <span class="meta"><span class="count">{ex.objects.length} {ex.objects.length === 1 ? "item" : "items"}</span>{#if ex.changedAt && canSelect && !why}<span class="when"><span class="dot">{" · "}</span>{ago(Date.parse(ex.changedAt))}</span>{/if}{#if notes.length > 0}<span class="notes"><span class="dot">{" · "}</span>{notes.join(" · ")}</span>{/if}</span>
      </button>
    </li>
  {/snippet}

  {#if goOn}<p class="go-on"><button type="button" class="text-link" onclick={goOn.run}>Go on with <bdi>{goOn.label}</bdi></button></p>{/if}
  <!-- The box always filters BOTH corpora (Archie-2308). -->
  <CollectionBar bind:this={bar} search={ownExhibits.length + exampleExhibits.length > 0 ? gallerySearch : undefined} onsearch={onGallerySearch}
    searchLabel="Search exhibits, items and notes" placeholder="Exhibits, items, notes" selecting={selectMode || choosing}
    tools={onlibrarydetails && galleryView === "wall" && ownImages.length > 0 ? itemTools : exhibitsShown && ownExhibits.length > 0 ? tools : undefined}>
    {#snippet views()}
      {#if hasQuery}
      <!-- No button for the sections: a fourth one moves the search field under the hand that types. They come last. -->
      <div role="group" aria-label="Search results">
        {#each [["Exhibits", onlyItems ? 0 : shownExhibits.length], ["Items", itemsFound.length], ["Notes", onlyItems ? 0 : lookingInNotes ? null : shownNotes.length]] as const as [name, n]}
          <button type="button" disabled={!n} onclick={() => showGroup(`found-${name.toLowerCase()}`)}>{name} <span class="n">{n ?? "…"}</span></button>
        {/each}
      </div>
      {:else}
      <div role="group" aria-label="Library view">
        <button type="button" class:on={galleryView === "exhibits"} aria-pressed={galleryView === "exhibits"} onclick={() => setLens("exhibits")}>Exhibits{#if ownExhibits.length > 0}{" "}<span class="n">{ownExhibits.length}</span>{/if}</button>
        {#if allImages.length > 0}
          <button type="button" class:on={galleryView === "wall"} aria-pressed={galleryView === "wall"} onclick={() => setLens("wall")}>All items{#if ownImages.length > 0}{" "}<span class="n">{ownImages.length}</span>{/if}</button>
        {/if}
      </div>
      {/if}
    {/snippet}
    {#snippet main()}<button type="button" onclick={() => openCreate()}>New exhibit</button>{/snippet}

  <!-- Visible whenever select-mode is on OR a selection exists (the ⌘A / ctrl-click power path), but ONLY where exhibit
       cards are on screen (review FIX 1: never over the All-images wall). Select-all respects the active search:
       `selectable` is the on-screen, non-template set. -->
  {#if exhibitsShown && ((selectMode && selectable.length > 0) || selectedCount > 0)}
    <SelectionBar label="Exhibit selection" count={selectedCount} all={selectable.length} allChosen={false} onall={selectAllInView} onclear={clearLibrarySelection}>
      {#if canArrange && order}<order.PositionForm count={ownExhibits.length} off={orderOff} onshoworder={sort !== "library" && !orderOff ? showLibraryOrder : undefined} onmove={moveSelection} />{/if}
      <!-- Bulk rights edit (Phase 2, §9 / Archie-d2cc): license + credit only (title/description stay per-exhibit). -->
      <button type="button" onclick={() => (bulkRightsOpen = true)} disabled={readOnly} title={readOnlyWhy}>Rights…</button>
      <!-- App asks before it deletes, in a dialog: never a second click on this spot. -->
      <button type="button" class="danger" onclick={() => ondelete([...selection])} disabled={readOnly} title={readOnlyWhy}>Delete {selectedCount}…</button>
    </SelectionBar>
  {:else if choosing}
    <SelectionBar label="Item selection" count={chosen.selection.size} hidden={chosenHidden} all={itemKeys.length} allChosen={itemKeys.every((key) => chosen.selection.has(key))} onall={() => (chosen = selectAcross(chosen, itemKeys))} onclear={clearChosen}>
      <button type="button" onclick={() => (tagsOpen = true)} disabled={readOnly} title={readOnlyWhy}>Add tags…</button>
      <button type="button" onclick={() => (bulkRightsOpen = true)} disabled={readOnly} title={readOnlyWhy}>Rights…</button>
      {#if onmoveitems}<button type="button" onclick={() => onmoveitems(ownImages.filter((im) => chosen.selection.has(itemKey(im.exhibitSlug, im.objectId))).map((im) => ({ slug: im.exhibitSlug, objectId: im.objectId })))} disabled={readOnly} title={readOnlyWhy}>Move to another exhibit…</button>{/if}
    </SelectionBar>
  {/if}
  </CollectionBar>

  {#if tagsOpen && AddTagsDialogLazy.current}
    <AddTagsDialogLazy.current count={chosen.selection.size} known={tagsInUse(ownExhibits.flatMap((e) => e.objects))} where="library" onapply={giveTags} onclose={() => (tagsOpen = false)} />
  {/if}
  {#if listOpen && MetadataImportLazy.current}
    <MetadataImportLazy.current open library={ownExhibits} onapply={applyList} onclose={() => (listOpen = false)} />
  {/if}

  <!-- Bulk rights dialog (Phase 2, §9). Scoped to the current selection; selection persists after apply
       (the modality helper closes/returns focus; onbulkrights → App does the one write and offers its Undo). -->
  {#if bulkRightsOpen && BulkRightsDialogLazy.current}
    <BulkRightsDialogLazy.current
      selected={(choosing ? ownExhibits.flatMap((e) => e.objects.filter((o) => chosen.selection.has(itemKey(e.slug, o.id)))) : selectedExhibits).map(rightsOf)}
      noun={choosing ? "item" : "exhibit"}
      items={choosing ? [] : selectedExhibits.flatMap((e) => e.objects)}
      onapply={applyBulkRights}
      onclose={() => (bulkRightsOpen = false)}
    />
  {/if}

  <div role="status">{#if onlySays}<p class="aside shows">{onlySays} {#if wallImages.length === 0 && !lookingInNotes}<button type="button" class="text-link" onclick={() => (lack = "all")}>Show all items</button>{/if}</p>{/if}</div>
  {#if exhibitsShown}
    <!-- One list for browsing and for a search (Archie-2308: that one is over both corpora, whatever the lens), so that
         a letter in the search field moves the cards and does not draw each of them, with its picture, again. -->
    {#if hasQuery}
    <CloseMatches search={found} query={filterQuery} />
    {#if shownExhibits.length > 0}<h2 class="group-head" id="found-exhibits" tabindex="-1">Exhibits ({shownExhibits.length})</h2>
    {:else if shownImages.length === 0 && shownNotes.length + shownSections.length === 0 && !lookingInNotes}<p class="no-match">{notFound("of this library", `, file names${notesFailed ? "" : ", notes"}${finder ? " and narratives" : ""}`)}</p>{/if}
    <!-- The search stays while an exhibit is open, and "Exhibits 0" was read as "they are gone". -->
    {#if shownExhibits.length === 0 && ownExhibits.length > 0 && !lookingInNotes}
      {@const one = ownExhibits.length === 1}
      <p class="no-match">Your {one ? "exhibit is" : `${ownExhibits.length.toLocaleString()} exhibits are`} still here. The search “{filterQuery.trim()}” hides {one ? "it" : "them"}. <button type="button" class="text-link" onclick={() => bar?.clear()}>Clear the search</button></p>
    {/if}
  {:else if ownExhibits.length === 0}
    <p class="lede">An exhibit is a collection of annotated media — images, audio, video, or maps you mark up with notes. Create one any time.</p>
    {#if !readOnly && !isTauri()}<p class="drop-hint">Or drop photos or a folder here.</p>{/if}
    {#if !readOnly}
      <p class="sent">Did somebody send you a library?
        <button type="button" class="text-link" onclick={onopenfile} disabled={bindingBusy}>Open a library file…</button>
        {#if onopenfolder}<button type="button" class="text-link" onclick={onopenfolder} disabled={bindingBusy}>Open a library folder…</button>{/if}
      </p>
    {/if}
  {/if}
  <ul class="grid {view}" bind:this={list}>
    {#each hasQuery ? shownExhibits : ownExhibits as ex (ex.slug)}{@render exhibitCard(ex)}{/each}
  </ul>
  {#if reorderable}<p class="aside order-hint">Visitors get your exhibits in this order. Drag one to move it, or select it and give its position.</p>
  {:else if canArrange && !hasQuery && !readOnly}<p class="aside order-hint">Visitors get your exhibits in the library order. <button type="button" class="text-link" data-one-press onclick={() => { showLibraryOrder(); sortSelect?.focus(); showFromStart(); }}>Show the library order</button></p>{/if}
{:else if ownExhibits.length > 0 && !hasQuery}
  <GalleryWall images={wallImages} {onopenobject} chosen={choosing ? chosen.selection : undefined} onchoose={onlibrarydetails && chooseItem} />
{/if}

{#if hasQuery}
    {#if onlyItems}<CloseMatches search={found} query={filterQuery} />{/if}
    {#if itemsFound.length === 0 && onlyItems && (only === "all" || wallImages.length > 0)}<p class="no-match">{notFound(only === "all" ? "of your items" : "of these items")}</p>{/if}
    {#if itemsFound.length > 0}
      <h2 class="group-head" id="found-items" tabindex="-1">Items ({itemsFound.length})</h2>
      <GalleryWall images={foundImages} why={(im) => whyItemFound(im, filterQuery, found)} {onopenobject} chosen={choosing ? chosen.selection : undefined} onchoose={choosing ? chooseItem : undefined} />
      {#if foundImages.length < itemsFound.length}
        <button type="button" class="all-found" onclick={() => (allFoundFor = filterQuery)}>Show all {itemsFound.length} items</button>
      {/if}
    {/if}
    {#if shownNotes.length > 0 && !onlyItems}
      <h2 class="group-head" id="found-notes" tabindex="-1">Notes ({shownNotes.length})</h2>
      <FoundNotes notes={foundNotes} itemAt={itemIn} query={filterQuery} {onopenobject} />
      {#if foundNotes.length < shownNotes.length}
        <button type="button" class="all-found" onclick={() => (allNotesFor = filterQuery)}>Show all {shownNotes.length} notes</button>
      {/if}
    {/if}
    {#if shownSections.length > 0 && !onlyItems}
      <h2 class="group-head" id="found-sections" tabindex="-1">Sections ({shownSections.length})</h2>
      <FoundNotes sections={allSectionsFor === filterQuery ? shownSections : shownSections.slice(0, FIRST_NOTES)} itemAt={itemIn} query={filterQuery} {onopensection} />
      {#if shownSections.length > FIRST_NOTES && allSectionsFor !== filterQuery}
        <button type="button" class="all-found" onclick={() => (allSectionsFor = filterQuery)}>Show all {shownSections.length} sections</button>
      {/if}
    {/if}
    <p class="aside" role="status">{lookingInNotes ? "Looking in the notes…" : notesFailed ? "The notes could not be read, so they are not searched." : ""}</p>
  {:else}
    {#if exampleExhibits.length > 0 && !onlyItems}
      <!-- Examples shelf (Archie-2308 item 4): a bundled playground, separated from the user's own work.
           Expanded while the user owns nothing (examplesDefaultOpen); otherwise one line, until it is put away. -->
      <section class="examples">
        <button type="button" class="examples-head" onclick={() => (examplesOpen = !examplesOpen)} aria-expanded={examplesOpen}>
          Examples ({galleryView === "wall" ? exampleImages.length : exampleExhibits.length}) <span class="chevron" aria-hidden="true"><Icon of={examplesOpen ? icon.chevronUp : icon.chevronDown} /></span>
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

  {#if order}<order.OrderMark drag={order.moves.drag.now} place={order.moves.place} />{/if}
  <!-- At the foot of the window, because a delete can start at any depth of a long library. -->
  {#snippet importedNote()}
    {#if imported}<UndoNote message={imported.message} onundo={imported.slugs.length > 0 ? undoImported : undefined} ondismiss={() => (imported = null)} />{/if}
  {/snippet}
  <UndoLine note={opening ? undefined : imported && undoTells ? importedNote : undoNote ?? (imported ? importedNote : undefined)} />
  {#if libraryDragOver && !createOpen}
    <p class="drop-words">Drop photos, sound, film or a folder to make a new exhibit. Drop a library file to open it.</p>
  {/if}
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
  h1 { margin: 2px 0 0; font-family: var(--font-title); font-weight: 400; font-size: 2rem; line-height: 1.1; color: var(--ink-canvas-primary); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
  .safety :global(.btn) { min-height: 1.9rem; }

  /* Your-name field (Archie-2bf1) — DetailsEditor's field idiom, one level up (library scope, not a form). */
  .identity-field { display: flex; flex-direction: column; gap: var(--space-1); margin-top: var(--space-4); padding-top: var(--space-4); border-top: 1px solid var(--border-paper); }
  .identity-field .field-hint { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.5; color: var(--ink-paper-secondary); }

  .recents { margin: var(--space-3) 0 0; }
  .recents ul { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-2); }
  .recents li { display: flex; align-items: stretch; }
  .recent { display: flex; flex-direction: column; gap: 2px; text-align: left; cursor: pointer; padding: var(--space-2) var(--space-3); background: var(--surface-canvas-raised); border-radius: var(--radius-sm) 0 0 var(--radius-sm); transition: background 160ms ease; }
  .recent:hover:not(:disabled) { background: var(--surface-canvas-overlay); }
  .r-name { font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-canvas-primary); }
  .r-meta { font-family: var(--font-ui); font-size: var(--text-ui-xs, 0.7rem); color: var(--ink-canvas-secondary); }
  .forget { cursor: pointer; padding: 0 var(--space-2); background: var(--surface-canvas-raised); color: var(--ink-canvas-muted); border: none; border-radius: 0 var(--radius-sm) var(--radius-sm) 0; transition: color 160ms ease; }
  .forget:hover { color: var(--semantic-error); }

  .n { margin-left: 2px; font-size: var(--text-ui-sm); font-weight: 400; font-variant-numeric: tabular-nums; color: var(--ink-canvas-secondary); }

  /* --- An exhibit: its picture, its name, and what it holds. No frame: the picture has its own edge. --- */
  .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(12.5rem, 1fr)); gap: var(--space-6) var(--space-5); }
  .card { position: relative; display: flex; flex-direction: column; gap: var(--space-1); width: 100%; height: 100%; padding: 0; cursor: pointer; text-align: left; color: inherit; background: none; border: 0; border-radius: var(--radius-sm); }
  .card:hover .title { text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.18em; }
  .card.selected .cover { outline: 3px solid var(--accent); outline-offset: 0; border-radius: var(--radius-sm); }
  .cover { display: block; width: 100%; aspect-ratio: 4 / 3; margin-bottom: var(--space-1); background: var(--surface-canvas-overlay); border-radius: var(--radius-sm); }
  .title { font-family: var(--font-heading); word-spacing: 0.08em; font-size: var(--text-lede); font-weight: 400; line-height: 1.2; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
  .meta { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4; color: var(--ink-canvas-secondary); }
  .notes { color: var(--ink-canvas-primary); }
  .checkbox { position: absolute; top: var(--space-2); left: var(--space-2); z-index: 1; width: 1.15rem; height: 1.15rem; border-radius: var(--radius-sm); border: 2px solid var(--border-canvas-emphasis); background: var(--surface-canvas-raised); }
  .checkbox.checked { background: var(--accent); border-color: var(--accent); }
  .checkbox.checked::after { content: ""; position: absolute; inset: 0; color: var(--ink-on-accent); background: currentColor; mask: var(--icon-check) center / 90% no-repeat; }


  .compact { grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: var(--space-4) var(--space-3); }
  .compact .title { font-size: var(--text-note); }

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
  .list .title { font-family: var(--font-ui); font-size: var(--text-note); -webkit-line-clamp: 1; line-clamp: 1; overflow-wrap: normal; word-break: break-all; }
  .list .meta { display: contents; }
  .list .meta > span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
  .list .dot { display: none; }
  .list .notes { grid-area: 1 / 3; }
  .list .count { grid-area: 1 / 4; text-align: right; font-variant-numeric: tabular-nums; }
  .list .when { grid-area: 1 / 5; text-align: right; }

  .lede { margin: 0; max-width: 42rem; font-family: var(--font-ui); font-size: 1.25rem; line-height: 1.6; color: var(--ink-canvas-secondary); }
  .go-on { margin: var(--space-3) 0 0; }
  .go-on button, .sent button { font-family: var(--font-ui); font-size: var(--text-note); text-align: left; overflow-wrap: anywhere; }
  .sent button { margin-right: var(--space-2); }
  p.aside.shows { margin: 0 0 var(--space-4); }
  .sent, .drop-hint, .aside, .no-match, .examples-contract { margin: var(--space-2) 0 0; font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.5; color: var(--ink-canvas-secondary); }
  @media not ((hover: hover) and (pointer: fine)) { .drop-hint { display: none; } } /* a finger has nothing to drop */
  .group-head { margin: 0 0 var(--space-3); font-family: var(--font-ui); font-size: var(--text-note); font-weight: 600; scroll-margin-top: 6rem; }
  .grid:not(:empty) ~ .group-head, .group-head ~ .group-head { margin-top: var(--space-10); }
  .all-found { display: block; margin: var(--space-5) 0 0; min-height: 2rem; padding: 0 var(--space-3); cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-primary); background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); }
  .all-found:hover { background: var(--surface-canvas-overlay); }
  .aside:not(:empty) { margin-top: var(--space-6); }

  .dragging { opacity: 0.4; }
  .order-hint { margin-top: var(--space-6); }

  .examples { margin: var(--space-10) 0 0; }
  .examples-head { padding: 0; cursor: pointer; font-family: var(--font-ui); font-size: var(--text-note); color: var(--ink-canvas-secondary); background: none; border: 0; }
  .examples-head:hover { color: var(--ink-canvas-primary); }
  .hide-examples { margin-left: var(--space-4); font-family: var(--font-ui); font-size: var(--text-ui-sm); }
  .examples-contract { margin-bottom: var(--space-4); }

  @media (max-width: 49rem) {
    .list .card { grid-template-columns: 2.5rem minmax(0, 1fr) auto; column-gap: var(--space-3); }
    .list .notes, .list .when { display: none; }
    .list .count { grid-area: 1 / 3; }
  }
  @media (max-width: 600px) {
    .library { --edge: var(--space-4); }
    header { gap: 0 var(--space-2); padding-top: var(--space-2); }
    .titles { flex-basis: 0; }
    h1 { margin: 0; font-size: 1.75rem; }
    .safety { order: 1; flex: 1 0 100%; min-width: 0; padding: var(--space-1) 0; }
    .safety :global(.save-state) { width: 100%; justify-content: flex-start; }
    /* One narrow column: the picture beside the words, so that a screen shows seven exhibits and not two. */
    .comfortable { grid-template-columns: minmax(0, 1fr); gap: var(--space-3); }
    .comfortable .card { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); grid-template-rows: 1fr auto auto 1fr; column-gap: var(--space-3); }
    .comfortable .cover { grid-row: 1 / -1; margin: 0; }
    .comfortable .title { grid-row: 2; }
    .comfortable .meta { grid-row: 3; }
  }
  .drop-words { position: fixed; inset: auto var(--space-4) var(--space-6); z-index: 22; width: fit-content; max-width: 34rem; margin: 0 auto; padding: var(--space-3) var(--space-5); pointer-events: none; font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.4; text-align: center; color: var(--ink-on-accent); background: var(--accent); border-radius: var(--radius-md); box-shadow: var(--shadow-lift-mid); }
</style>
