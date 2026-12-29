<script lang="ts" module>
  /** The item that was opened last, and how far it was from the top of the window: Back puts it there again. */
  let opened: { slug: string; id: string; top: number } | undefined;
</script>

<script lang="ts">
  import CloseMatches from "@render/svelte/CloseMatches.svelte";
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface canvas
 * @composes CollectionBar, SelectionBar, overview-selection, order-drag, view-prefs, reorder-state
 * @variants grid, list
 * @constraint the page scrolls as a whole; tiles virtualized with content-visibility; spatial-canvas mode retired (SCALE-GALLERY)
 */
  // The exhibit's Items page: every item in reading order, with its number of notes and what it still lacks.
  // Opening one goes to the editor. ADR-0009: the order here is the canonical reading order, so this is a real
  // authoring act and not only a view.
  import { onMount, tick, type Snippet } from "svelte";
  import { type LayoutType, type Section } from "@render/core";
  import type { ObjectMeta } from "./store.js";
  import type { DetailsPatches } from "./details-edits.js";
  import { byDate, dateOf } from "./item-date.js";
  import { addTags, tagsInUse } from "./item-tags.js";
  import { foundLine, searchItems, wordsToFind } from "./found-line.js";
  import { coverOf } from "./gallery-data.js";
  import { moveBlock, moveToPlace, marqueeHits, type ClickMods, type PlateRect } from "./overview-selection.js";
  import { viewPrefs, overviewDensityMetrics } from "./view-prefs.svelte.js";
  import { hintSeen, markHintSeen } from "./canvas-first-use.js";
  import { sectionUse } from "./section-use.js";
  import { HIDE, IS_HIDDEN, SHOW } from "./hidden-items.js";
  import Menu, { type MenuAct } from "./Menu.svelte";
  import CollectionBar from "./CollectionBar.svelte";
  import ExhibitHeader from "./ExhibitHeader.svelte";
  import SelectionBar from "./SelectionBar.svelte";
  import UndoLine from "./UndoLine.svelte";
  import ViewSelect from "./ViewSelect.svelte";
  import { receiveFolderDrop } from "./folder-drop.js";
  import { lacksName, type Lack } from "./item-lacks.js";
  import { createOrderDrag } from "./order-drag.svelte.js";
  import { isReorderable, reorderBlockedMessage, canCommitSort, commitSortBlockedMessage, type OverviewSortMode } from "./reorder-state.js";
  import MediaSign from "./MediaSign.svelte";
  import { mediaWord } from "./media-word.js";
  import type { IngestActivity } from "./ingest-activity.js";
  import ImportNote from "./ImportNote.svelte";
  import Spinner from "./Spinner.svelte";
  import { lazyComponent } from "./lazy.svelte.js";
  import { rightsOf } from "./rights-of.js";
  import type { RightsFieldsPatch } from "./bulk-rights.js";
  import {
    liftRow, moveRow, moveRowTo, indexOfMoving,
    liftAnnouncement, moveAnnouncement, boundaryAnnouncement, dropAnnouncement, cancelAnnouncement,
    type MoveState,
  } from "./overview-move-mode.js";

  type OverviewObject = ObjectMeta;

  let {
    slug,
    title,
    layout,
    objects,
    sections = [],
    noteCount,
    noteCountOf,
    lastAnnotatedOf,
    thumbFor,
    pictureMissing,
    onopenobject,
    oneditobject,
    onaddobject,
    onfiles,
    onback,
    onreorder,
    onstartnarrative,
    selection,
    selectMode,
    onselectmode,
    onselect,
    onmarquee,
    onclear,
    onbulkdelete,
    bulkWarning,
    undoNote,
    review,
    banner,
    onbulkrights,
    onbulkdetails,
    onhide,
    onmoveitems,
    onvisible,
    safety,
    actions,
    search = $bindable(""),
    sortMode = $bindable("reading"),
    lack = $bindable("all"),
    cameFrom,
    scrollTop = 0,
    onscrolled,
    onscrollflush,
    canWrite = true,
    ingest = null,
    freeSpace,
    onimportdismiss,
  }: {
    slug: string;
    title: string;
    layout: LayoutType;
    objects: OverviewObject[];
    /** The exhibit's narrative (ADR-0016), written on its own page. Here: its count, and which section shows an item. */
    sections?: ReadonlyArray<Section>;
    /** All notes of the exhibit. */
    noteCount: number;
    noteCountOf: (objId: string) => number;
    /** Most-recent note timestamp per object (ISO string; "" = none): the recently-annotated sort key. */
    lastAnnotatedOf: (objId: string) => string;
    /** Resolve an object's thumbnail URL ("" if none, or not read yet). */
    thumbFor: (obj: OverviewObject) => string;
    /** The store has no picture for it. */
    pictureMissing: (objId: string) => boolean;
    onopenobject: (objId: string) => void;
    /** Open the App-owned details drawer of an item (Archie-79be) without going into the editor. */
    oneditobject: (objId: string) => void;
    onaddobject: () => void;
    /** Files that were dropped on the page. Absent in a tab that only reads. */
    onfiles?: ((files: File[]) => void) | undefined;
    onback: () => void;
    /** New reading order, by object id, with what moved and the sentence for its Undo. */
    onreorder: (orderedIds: string[], moved: { id: string; message: string }) => void;
    /** Start the narrative on its own page. Shown only when there are 0 sections. */
    onstartnarrative?: () => void;
    /** The App-owned selected object ids. */
    selection: Set<string>;
    /** ON = checkboxes, a click toggles, a drag on the background selects. OFF = a click opens. */
    selectMode: boolean;
    /** Toggle select-mode (App owns it so the Esc ladder can exit it). */
    onselectmode: () => void;
    /** A click that selects (App runs the pure reducer over the visible order). */
    onselect: (id: string, mods: ClickMods) => void;
    /** Select exactly these. */
    onmarquee: (ids: string[]) => void;
    onclear: () => void;
    /** Request bulk delete of the selection (it asks first when a section shows an item of it). */
    onbulkdelete: () => void;
    /** The removal is armed: it takes items out of these sections. Null = not armed. App-owned so keyboard + button share it. */
    bulkWarning: string | null;
    /** What was just removed, moved or changed, with its Undo. */
    undoNote?: Snippet | undefined;
    /** Notes and sections that were changed in two places wait for a choice. */
    review?: { line: string; onopen: () => void } | undefined;
    /** The example's "Keep a copy". */
    banner?: Snippet | undefined;
    /** Give every selected item the same license or credit. */
    onbulkrights: (patch: RightsFieldsPatch) => boolean | void;
    /** Details for many items in one act with one Undo: a patch for each item id, and what the line with Undo says. */
    onbulkdetails?: (patches: DetailsPatches, said?: string) => boolean | void;
    /** Hide these items from visitors, or show them again. */
    onhide: (ids: string[], hide: boolean) => void;
    /** Ask where the selected items go. */
    onmoveitems?: (() => void) | undefined;
    /** Report what is on the screen, in its order, UP to App, so shift-range and ⌘A never take an item that a filter
     *  hides, which a bulk delete would then remove unseen. */
    onvisible: (orderedIds: string[]) => void;
    /** The shared SafetyState indicator (Archie-c76d), in this header's one save slot. */
    safety?: Snippet;
    /** Preview, Publish, Export and Help: the group that ends every header. */
    actions?: Snippet;
    /** The search, the sort and the filter. Bindable, so App keeps them while an item is open in the editor. */
    search?: string;
    sortMode?: OverviewSortMode;
    /** Show only the items that still lack this. */
    lack?: Lack | "all";
    /** The item that the author comes back from. */
    cameFrom?: string | undefined;
    /** How far the page was scrolled when it was left. */
    scrollTop?: number;
    /** Report the live scroll offset, so App can remember it per slug. */
    onscrolled?: (top: number) => void;
    /** The last offset, synchronously on unmount: a report can still be on its way when the page goes. App writes this
     *  UNGUARDED (it fires inside a suspended nav). */
    onscrollflush?: (top: number) => void;
    /** The writer-lock gate (UX-CRITIQUE O1): false = another tab holds editing and the store refuses writes, so every
     *  MUTATING affordance here goes visibly inert. Viewing stays fully live. */
    canWrite?: boolean;
    /** Live ingest feedback, folded by ingest-activity.ts from App's run count + per-item tick + terminal note. */
    ingest?: IngestActivity | null;
    /** Beside a message that the device has no space left. */
    freeSpace?: Snippet | undefined;
    /** Dismiss the settled outcome line. */
    onimportdismiss?: () => void;
  } = $props();

  // App's banner is where editing is taken over; this names that act.
  const READ_ONLY_MSG = "Read-only — take over editing (banner above) to make changes.";

  const byId = $derived(new Map(objects.map((o) => [o.id, o] as const)));
  const nameOf = (id: string) => byId.get(id)?.label.trim() || "The item";
  const hasNarrative = $derived(sections.length > 0);
  const use = $derived(sectionUse(sections));
  const mode = $derived(viewPrefs.overviewMode);
  const metrics = $derived(overviewDensityMetrics(viewPrefs.overviewDensity));

  let items = $state<HTMLElement | null>(null); // the grid or the list: where the arrow keys and a drag look for an item
  let bar = $state<CollectionBar>();
  const fromStart = () => void tick().then(() => bar?.showFromStart());

  // --- What is shown: search, filter and sort make a VIEW, never a new order (SCALE-GALLERY Phase 2). ---
  let failed = $state.raw(new Set<string>()); // pictures that the browser could not load
  const noPicture = (o: OverviewObject) => failed.has(o.id) || pictureMissing(o.id);
  const LACKS: Record<Lack, { has: (o: OverviewObject) => boolean; option: string; none: string }> = {
    notes: { has: (o) => noteCountOf(o.id) === 0, option: "No notes", none: "Every item has notes." },
    name: { has: (o) => lacksName(o.label), option: "No name", none: "Every item has a name." },
    picture: { has: noPicture, option: "Picture does not load", none: "Every picture loads." },
  };
  const lacking = $derived((Object.keys(LACKS) as Lack[]).map((id) => ({ id, option: LACKS[id].option, n: objects.filter(LACKS[id].has).length })));
  const orderIndexOf = $derived(new Map(objects.map((o, i) => [o.id, i])));
  const byName = new Intl.Collator(undefined, { numeric: true }); // "Plate 2" before "Plate 10", as in the library
  const words = $derived(objects.map(wordsToFind));
  const found = $derived(searchItems(words, search));
  const displayObjects = $derived.by(() => {
    let shown = search.trim() ? objects.filter((_, i) => found.finds(words[i]!)) : objects;
    if (lack !== "all") shown = shown.filter(LACKS[lack].has);
    if (sortMode === "name") return [...shown].sort((a, b) => byName.compare(a.label, b.label));
    if (sortMode === "date") return byDate(shown);
    if (sortMode === "recent") return [...shown].sort((a, b) => lastAnnotatedOf(b.id).localeCompare(lastAnnotatedOf(a.id))); // "" (none) sorts last
    return shown; // reading order = canonical
  });
  const searching = $derived(search.trim() !== "");
  /** The picture that the library shows for this exhibit. One item alone is it without saying so. */
  const coverId = $derived(objects.length > 1 ? coverOf({ id: slug, slug, title, layout, objects })?.objectId : undefined);
  const narrowed = $derived(searching || lack !== "all");
  // Without media there is no field and no menu, so what was typed or chosen there must not hide the next media.
  $effect(() => { if (objects.length === 0) { search = ""; lack = "all"; } });
  let lastReported: string[] | null = null; // null: an exhibit with no media still makes its first report
  $effect(() => {
    const ids = displayObjects.map((o) => o.id);
    if (lastReported && ids.length === lastReported.length && ids.every((id, i) => id === lastReported![i])) return;
    lastReported = ids;
    onvisible(ids);
  });

  // --- Order. A drag, the ⠿ grip with the keys, and "Move to place" for what is selected end in the same `reorder`. ---
  // Reordering is honest ONLY in reading order with nothing hidden: a drop on a part of the items would persist an order
  // that the author did not see. So every handler stops on this.
  const reorderable = $derived(canWrite && isReorderable(sortMode, search, lack !== "all"));
  const reorderMessage = $derived(canWrite ? reorderBlockedMessage(sortMode, search, lack !== "all") : READ_ONLY_MSG);
  const ids = $derived(objects.map((o) => o.id));
  const sameOrder = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i]);
  function reorder(next: string[], moving: ReadonlySet<string>) {
    if (sameOrder(ids, next)) return; // no spurious persist + folder mirror
    const at = next.findIndex((id) => moving.has(id)), id = next[at]!;
    onreorder(next, { id, message: `${moving.size === 1 ? `“${nameOf(id)}”` : `${moving.size} items`} moved to place ${at + 1}.` });
  }
  /** What travels: the selection if the item is in it, else only the item. */
  const block = (id: string): ReadonlySet<string> => (selection.has(id) ? selection : new Set([id]));
  const drag = createOrderDrag({
    items: () => items,
    across: () => mode === "grid",
    top: () => bar?.bottom() ?? 0,
    ondrop: (id, before) => reorder(moveBlock(ids, block(id), before), block(id)),
  });
  $effect(() => { if (!reorderable) drag.stop(); });
  $effect(() => drag.stop); // the page goes during a drag
  const dragPlace = $derived.by(() => {
    if (!drag.now) return "";
    const moving = block(drag.now.id), next = moveBlock(ids, moving, drag.now.before);
    return `${moving.size > 1 ? `${moving.size} items to place` : "Place"} ${next.findIndex((id) => moving.has(id)) + 1}`;
  });
  /** By touch a drag starts at the ⠿ grip only: on a tile the finger scrolls. */
  function onTileDown(e: PointerEvent, id: string) {
    e.stopPropagation(); // not a marquee
    if (reorderable && e.pointerType !== "touch") drag.down(e, id);
  }

  let place = $state<number | null>(null);
  function moveSelection(e: SubmitEvent) {
    e.preventDefault();
    if (!place || !reorderable) return;
    const first = moveToPlace(ids, selection, place).find((id) => selection.has(id));
    reorder(moveToPlace(ids, selection, place), selection);
    place = null;
    void tick().then(() => { if (first) itemEl(first)?.scrollIntoView({ block: "center" }); });
  }

  // Archie-3b9f: turn the active sort INTO the reading order.
  const commitSortAvailable = $derived(canWrite && canCommitSort(sortMode, search, lack !== "all"));
  const commitSortReason = $derived(canWrite ? commitSortBlockedMessage(sortMode, search, lack !== "all") : READ_ONLY_MSG);
  const ORDERED_BY: Record<OverviewSortMode, string> = { reading: "reading", name: "their names", date: "their dates", recent: "their newest notes" };
  function commitSortAsReadingOrder(): void {
    if (!commitSortAvailable) return;
    const next = displayObjects.map((o) => o.id);
    if (!sameOrder(ids, next)) onreorder(next, { id: next[0]!, message: `The items are in the order of ${ORDERED_BY[sortMode]}.` });
    sortMode = "reading"; // the view and the canonical order are now the same thing
  }

  // --- The ⠿ grip with the keyboard (Archie-f260, docs/research/a11y-interactions.md §1): Enter lifts the row, arrows
  // move it, Home/End jump, Enter drops, Escape cancels. The list renders the working order while a row is lifted, and
  // only a drop writes. ---
  let lifted = $state<MoveState | null>(null);
  let announce = $state(""); // the live-region text; the region stays mounted, text toggles
  const rows = $derived(lifted ? lifted.order.flatMap((id) => byId.get(id) ?? []) : displayObjects);
  async function keepOnGrip(id: string) {
    await tick();
    const grip = items?.querySelector<HTMLElement>(`[data-grip-id="${CSS.escape(id)}"]`);
    grip?.focus({ preventScroll: true });
    grip?.scrollIntoView({ block: "nearest" });
  }
  function onGripKeyDown(e: KeyboardEvent, id: string) {
    const press = e.key === " " || e.key === "Enter";
    if (!lifted) {
      if (!press || !reorderable) return;
      lifted = liftRow(ids, id);
      if (lifted) announce = liftAnnouncement(nameOf(id), lifted);
    } else if (press) {
      announce = dropAnnouncement(nameOf(id), lifted);
      reorder(lifted.order, new Set([id]));
      lifted = null;
    } else if (e.key === "Escape") {
      cancelLift();
    } else {
      const next = e.key === "ArrowUp" || e.key === "ArrowLeft" ? moveRow(lifted, -1)
        : e.key === "ArrowDown" || e.key === "ArrowRight" ? moveRow(lifted, 1)
        : e.key === "Home" ? moveRowTo(lifted, 0)
        : e.key === "End" ? moveRowTo(lifted, ids.length - 1)
        : null;
      if (!next) return;
      // A move that hit an end did nothing, and the same text again would be silent.
      announce = indexOfMoving(next) === indexOfMoving(lifted) ? boundaryAnnouncement(next) : moveAnnouncement(next);
      lifted = next;
    }
    e.preventDefault();
    e.stopPropagation(); // the arrows of select mode, and the page's own Escape
    void keepOnGrip(id);
  }
  // A row that moves in the page loses the focus for a moment and gets it back. When it does not come back, the
  // author has left, and the lift is given up.
  function onGripBlur(e: FocusEvent) {
    const grip = e.currentTarget;
    setTimeout(() => { if (document.activeElement !== grip) cancelLift(); });
  }
  function cancelLift() {
    if (!lifted) return;
    announce = cancelAnnouncement(nameOf(lifted.movingId), lifted);
    lifted = null;
  }
  // The surface changed underneath it: a silent discard, never a stranded lifted row.
  $effect(() => { if (lifted && (mode !== "list" || !reorderable || !byId.has(lifted.movingId))) lifted = null; });

  // --- Open an item, and come back to it. ---
  let showHint = $state(!hintSeen()); // teaches the open gesture once
  const itemEl = (id: string) => items?.querySelector<HTMLElement>(`[data-plate-id="${CSS.escape(id)}"]`) ?? null;
  function openItem(id: string) {
    if (showHint) { showHint = false; markHintSeen(); }
    opened = { slug, id, top: itemEl(id)?.getBoundingClientRect().top ?? 0 };
    onopenobject(id);
  }
  let lastTop = 0; // shadows the offset: when the page goes, the window has already moved
  function onScroll() { lastTop = scrollY; onscrolled?.(lastTop); }
  onMount(() => () => onscrollflush?.(lastTop));
  // Tracks only `scrollTop`, which App changes when an exhibit is entered, never a scroll of the author.
  $effect(() => {
    const top = scrollTop;
    lastTop = top;
    if (!cameFrom && top === 0 && scrollY === 0) return;
    void goBackTo(top);
  });
  async function goBackTo(top: number) {
    const before = opened?.slug === slug ? opened : undefined;
    // By the item, not only by a number: a tile takes its real height only when it comes into view, so each pass brings
    // tiles into view and the next one corrects for them, until nothing moves. (The visitor's page: ObjectGrid.svelte.)
    for (let pass = 0, still = 0; pass < 12 && still < 2; pass++) {
      await tick();
      if (!items) return; // the author has already gone on
      if (pass === 0) scrollTo(0, top);
      const was = scrollY;
      const same = cameFrom !== undefined && before ? itemEl(before.id) : null;
      if (same) scrollBy(0, same.getBoundingClientRect().top - before!.top);
      const target = (cameFrom === undefined ? null : itemEl(cameFrom)) ?? same;
      // Not in the first pass: a tile that gets the focus before it was drawn stays blank in WebKit when it loses the focus,
      // because WebKit then does not note that the tile is on the screen (content-visibility, seen in WebKitGTK 2.52.6).
      if (pass === 1) target?.focus({ preventScroll: true });
      if (target !== same) target?.scrollIntoView({ block: "nearest" });
      still = Math.abs(scrollY - was) < 1 ? still + 1 : 0;
      await new Promise(requestAnimationFrame);
    }
    lastTop = scrollY;
  }

  // Click routing: ⌘/shift-click selects; a plain click opens. In select-mode a plain click toggles.
  function onPlateClick(e: MouseEvent, id: string) {
    const mods: ClickMods = { meta: e.metaKey || e.ctrlKey, shift: e.shiftKey };
    if (selectMode) onselect(id, { meta: !mods.shift, shift: mods.shift });
    else if (mods.meta || mods.shift) onselect(id, mods);
    else openItem(id);
  }

  // --- Roving tabindex in select mode (docs/research/a11y-interactions.md §1): one Tab stop, arrows move,
  // Shift+Arrow extends. Out of select-mode every item keeps its own tab stop. ---
  let roveId = $state<string | null>(null);
  $effect(() => {
    if (!selectMode) { roveId = null; return; }
    if (roveId && displayObjects.some((o) => o.id === roveId)) return;
    roveId = displayObjects[0]?.id ?? null;
  });
  function onItemsKeyDown(e: KeyboardEvent) {
    if (!selectMode) return;
    const by = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!by || displayObjects.length === 0) return;
    e.preventDefault();
    const at = displayObjects.findIndex((o) => o.id === roveId);
    const next = displayObjects[Math.min(displayObjects.length - 1, Math.max(0, Math.max(0, at) + by))]!.id;
    roveId = next;
    if (e.shiftKey) onselect(next, { meta: false, shift: true });
    itemEl(next)?.focus();
  }

  // --- Marquee: in select mode a drag on the background selects what it touches. Not by touch: there it scrolls. ---
  let marquee = $state<{ x0: number; y0: number; x1: number; y1: number } | null>(null); // in the window
  function onBgPointerDown(e: PointerEvent) {
    if (!selectMode || e.pointerType === "touch" || e.button !== 0) return;
    marquee = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onBgPointerMove(e: PointerEvent) {
    if (marquee) marquee = { ...marquee, x1: e.clientX, y1: e.clientY };
  }
  function onBgPointerUp() {
    const m = marquee; marquee = null;
    if (!m || !items) return;
    if (Math.abs(m.x1 - m.x0) < 4 && Math.abs(m.y1 - m.y0) < 4) { onclear(); return; } // a click, not a drag
    const rects: PlateRect[] = [...items.querySelectorAll<HTMLElement>("[data-plate-id]")].map((el) => {
      const r = el.getBoundingClientRect();
      return { id: el.dataset.plateId!, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    });
    onmarquee(marqueeHits(rects, m));
  }

  const BulkRightsDialogLazy = lazyComponent(() => import("./BulkRightsDialog.svelte"));
  let bulkRightsOpen = $state(false); // transient, like the selection itself
  const AddTagsDialogLazy = lazyComponent(() => import("./AddTagsDialog.svelte"));
  let tagsOpen = $state(false);
  const selected = $derived(objects.filter((o) => selection.has(o.id)));
  function giveTags(tags: string[]) {
    const patches = addTags(selected, tags), n = patches.size;
    if (n > 0 && onbulkdetails?.(patches, `Added ${tags.map((t) => `“${t}”`).join(", ")} to ${n} ${n === 1 ? "item" : "items"}.`) === false) return false;
    tagsOpen = false;
  }

  function hide(on: boolean) {
    onhide(selected.filter((o) => !!o.hidden !== on).map((o) => o.id), on);
  }
  /** What is done to many items less often than a tag. */
  const moreActs = $derived<MenuAct[]>([
    { label: "Rights…", run: () => (bulkRightsOpen = true), disabled: !canWrite },
    ...(onmoveitems ? [{ label: "Move to another exhibit…", run: onmoveitems, disabled: !canWrite }] : []),
    ...(selected.every((o) => o.hidden) ? [] : [{ label: HIDE, run: () => hide(true), disabled: !canWrite }]),
    ...(selected.some((o) => o.hidden) ? [{ label: SHOW, run: () => hide(false), disabled: !canWrite }] : []),
  ]);

  // --- Files dropped on the page go into this exhibit, as they make a new one in the library. ---
  let filesOver = $state(false);
  function onFilesOver(e: DragEvent) {
    if (!onfiles || !e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    filesOver = true;
  }
  function onFilesDrop(e: DragEvent) {
    if (!filesOver) return;
    e.preventDefault();
    filesOver = false;
    void receiveFolderDrop(e, onfiles!);
  }

  // The first import takes away the empty exhibit, and with it the Add media button that had the focus. The
  // bar's Add media is the same button in its new place, so the keyboard goes on from there.
  $effect.pre(() => {
    if (objects.length === 0 || !document.activeElement?.closest(".empty-page")) return;
    void tick().then(() => document.querySelector<HTMLElement>("main .add-media")?.focus());
  });
</script>

<svelte:window onscroll={onScroll} />

<!-- The one filled button of the screen: in the bar, or in the empty exhibit, never in both. -->
{#snippet addMedia()}
  <button type="button" class="add-media" aria-disabled={!canWrite || undefined}
    onclick={() => { if (canWrite) onaddobject(); }}
    title={canWrite ? "Add media to this exhibit" : READ_ONLY_MSG}>Add media</button>
{/snippet}

{#snippet tools()}
  <label class="sort-field">
    <select bind:value={sortMode} onchange={fromStart} aria-label="Sort items">
      <option value="reading">Reading order</option>
      <option value="name">Name</option>
      <option value="date">Date</option>
      <option value="recent">Recently annotated</option>
    </select>
  </label>
  <ViewSelect label="View items as" onview={fromStart} />
  {#if lack !== "all" || lacking.some((l) => l.n > 0)}
    <label class="sort-field">
      <select class="show" class:on={lack !== "all"} bind:value={lack} onchange={fromStart} aria-label="Show items">
        <option value="all">All items</option>
        {#each lacking as l (l.id)}{#if l.n > 0 || lack === l.id}<option value={l.id}>{l.option} ({l.n})</option>{/if}{/each}
      </select>
    </label>
  {/if}
  <!-- Read-only (O1): ENTERING select-mode is inert (its acts are refused), but a tab already IN it when the lock flips
       can still leave it. -->
  <button type="button" aria-pressed={selectMode} aria-disabled={(!canWrite && !selectMode) || undefined}
    onclick={() => { if (canWrite || selectMode) onselectmode(); }}
    title={canWrite || selectMode ? "Select several items to tag, credit, move or remove together" : READ_ONLY_MSG}>{selectMode ? "Done" : "Select"}</button>
{/snippet}

<!-- An import that was started here. In the bar it stays in sight at any depth; the first import has no bar yet. -->
{#snippet importing()}
  {#if ingest}
    <div class="ingest-bar" class:problem={ingest.kind === "done" && !ingest.ok} role={ingest.kind === "done" ? "status" : undefined}>
      {#if ingest.kind === "running"}
        <!-- role="status" on the TEXT only: the live region says the sentence, <progress> has the value. -->
        <p class="ib-line" role="status">
          <span class="ib-what">Importing <strong>{ingest.name}</strong></span>
          <span class="ib-count">{ingest.done} of {ingest.total}</span>
        </p>
        <progress class="ib-track" value={ingest.done} max={ingest.total}></progress>
      {:else if ingest.kind === "preparing"}
        <!-- The total is not known yet, so a spinner and not an empty bar (Tropy's `hasProgressBar = progress > 0`, activity.js:17). -->
        <p class="ib-line" role="status"><Spinner size={13} /> <span class="ib-what">Reading what you added…</span></p>
      {:else}
        <!-- It stays until it is dismissed (a success also goes when the author goes on, App's goOn). -->
        <ImportNote message={ingest.message} ok={ingest.ok} freeSpace={ingest.full && freeSpace} ondismiss={onimportdismiss} {...(ingest.item ? { act: "Open it", onopen: () => onopenobject(ingest.item!) } : {})} />
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet name(o: OverviewObject)}
  {#if lacksName(o.label)}<span class="name none">No name</span>
  {:else if /\s/.test(o.label.trim())}<span class="name" dir="auto">{o.label}</span>
  {:else}<span class="name" dir="auto">{#each o.label.split(/(?<=[_.-])/) as part}{part}<wbr />{/each}</span>{/if}
{/snippet}

<!-- Only what this item has. "No notes" under each of a hundred items says nothing: the Show menu counts them. -->
{#snippet facts(o: OverviewObject)}
  {@const n = noteCountOf(o.id)}
  {#if mediaWord(o.mediaType)}<span class="sr-only">{mediaWord(o.mediaType)}</span>{" "}{/if}
  {#if o.id === coverId}<span class="none" title="The library shows this picture for the exhibit">Cover</span>{" "}{/if}
  {#if o.hidden}<span class="none">{IS_HIDDEN}</span>{" "}{/if}
  {#if n > 0}<span class="notes">{n} {n === 1 ? "note" : "notes"}</span>{" "}{/if}
  {#if sortMode === "date"}{@const date = dateOf(o)}<span class="date" class:none={!date} dir="auto">{date || "No date"}</span>{" "}{/if}
  {#if searching}{@const why = foundLine(o, search, found)}{#if why}<span class="none why" dir="auto">{why}</span>{" "}{/if}{/if}
{/snippet}

{#snippet picture(o: OverviewObject)}
  {@const thumb = thumbFor(o)}
  {#if noPicture(o)}<span class="missing">Picture does not load</span>
  {:else if thumb}<img src={thumb} alt="" loading="lazy" decoding="async" draggable="false" onerror={() => (failed = new Set(failed).add(o.id))} />{#if o.mediaType === "video"}<MediaSign mediaType="video" onPicture />{/if}
  {:else}<MediaSign mediaType={o.mediaType} />{/if}
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<main class="overview" class:files-over={filesOver} ondragover={onFilesOver} ondragleave={(e) => { if (e.target === e.currentTarget) filesOver = false; }} ondrop={onFilesDrop}>
  <!-- One mounted polite live region for the moves of the grip (docs §1): some AT only announce a CHANGE to existing content. -->
  <p class="sr-only" role="status" aria-live="polite">{announce}</p>
  <ExhibitHeader page="items" {slug} {title} itemCount={objects.length} {noteCount} sectionCount={sections.length} {onback} {safety} {actions} />
  {@render banner?.()}
  {#if review}<div class="to-review" role="status"><span>{review.line}</span> <button type="button" class="btn btn-ghost" onclick={review.onopen}>Review</button></div>{/if}

  {#if objects.length === 0}
    {@render importing()}
    <!-- The dashed frame of the viewer's empty hall: one invitation, one action. -->
    {@const coming = !!ingest && ingest.kind !== "done"}
    <div class="empty-page">
      <div>
        {#if !coming}
          <h2>No media yet</h2>
          <p>{canWrite ? "Add images, sound or video from a folder or a link, or add a map." : READ_ONLY_MSG}</p>
        {/if}
        {@render addMedia()}
        {#if onfiles && !coming}<p class="drop-hint">Or drop photos or a folder here.</p>{/if}
      </div>
    </div>
  {:else}
  <div class="page">
    <CollectionBar bind:this={bar} {search} onsearch={(text) => { search = text; fromStart(); }} searchLabel="Search items" placeholder="Search items"
      count={narrowed ? `${displayObjects.length} of ${objects.length}` : ""} selecting={selectMode || selection.size > 0} {tools} main={addMedia}>
      <!-- selectMode OR a live off-mode selection (⌘A / ctrl-click power path): this is the only place of that warning. -->
      {#if selectMode || selection.size > 0}
        <SelectionBar label="Selection actions" count={selection.size} all={displayObjects.length} allChosen={displayObjects.every((o) => selection.has(o.id))}
          onall={() => onmarquee(displayObjects.map((o) => o.id))} {onclear} warning={bulkWarning}>
          {#if objects.length > 1}
            <!-- A place by its number is the way over a long distance, and the way by touch and by keys (WCAG 2.2, 2.5.7). -->
            <form onsubmit={moveSelection}>
              <label><span class="to">Move to place</span><span class="to-short" aria-hidden="true">Place</span> <input type="number" min="1" max={objects.length} bind:value={place} disabled={!reorderable} title={reorderMessage || undefined} /></label>
              <button type="submit" disabled={!reorderable || !place} title={reorderMessage || undefined}>Move</button>
            </form>
          {/if}
          <button type="button" onclick={() => (tagsOpen = true)} disabled={!canWrite}
            title={canWrite ? "Add tags to the selected items" : READ_ONLY_MSG} aria-label="Add tags…"><span class="long">Add tags…</span><span class="short">Tags…</span></button>
          <Menu label="More for the selected items" acts={moreActs}>More <Icon of={icon.chevronDown} /></Menu>
          <button type="button" class="danger" class:confirming={bulkWarning} onclick={onbulkdelete} disabled={!canWrite}
            title={canWrite ? undefined : READ_ONLY_MSG}>{bulkWarning ? `Remove ${selection.size} anyway` : `Remove ${selection.size}`}</button>
        </SelectionBar>
      {/if}
      {@render importing()}
    </CollectionBar>

    <div class="close"><CloseMatches search={{ close: found.close && displayObjects.length > 0 }} query={search} /></div>
    {#if displayObjects.length === 0}
      <p class="above-media">
        {#if searching}No items match “{search.trim()}”.
        {:else if lack !== "all"}{LACKS[lack].none} <button type="button" class="text-link" onclick={() => (lack = "all")}>Show all items</button>{/if}
      </p>
    {:else if reorderMessage || sortMode !== "reading" || (showHint && !selectMode)}
      <div class="above-media">
        <p>{reorderMessage || "Click an item to open it and add notes."}</p>
        <!-- Disabled with the reason, not hidden, so that "why can't I?" has an answer where it is asked. -->
        {#if sortMode !== "reading"}
          <button type="button" class="text-link" disabled={!commitSortAvailable} title={commitSortReason} onclick={commitSortAsReadingOrder}>Set as reading order</button>
        {/if}
      </div>
    {/if}

    {#if mode === "grid"}
      <!-- role="group" (NOT application): docs/research/a11y-interactions.md condemns role="application" here. The marquee
           has a keyboard equivalent (Shift+Arrow on the tiles). -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="grid {viewPrefs.overviewDensity}" role="group" aria-label="Items — reading order" bind:this={items}
        style:--tile-w={metrics.minCol} style:--tile-h={metrics.intrinsic}
        onpointerdown={onBgPointerDown} onpointermove={onBgPointerMove} onpointerup={onBgPointerUp} onpointercancel={() => (marquee = null)}>
        {#each displayObjects as o (o.id)}
          <div class="tile" data-row={o.id} class:dragging={drag.now?.id === o.id} class:selected={selection.has(o.id)}>
            <button class="plate" data-plate-id={o.id} title={o.label}
              onpointerdown={(e) => onTileDown(e, o.id)}
              onclick={(e) => onPlateClick(e, o.id)}
              ondblclick={() => openItem(o.id)}
              onfocus={() => { if (selectMode) roveId = o.id; }}
              onkeydown={onItemsKeyDown}
              tabindex={selectMode ? (o.id === roveId ? 0 : -1) : undefined}
              aria-pressed={selectMode ? selection.has(o.id) : undefined}>
              {#if selectMode}<span class="checkbox" class:checked={selection.has(o.id)} aria-hidden="true"></span>{/if}
              <span class="frame">{@render picture(o)}</span>
              <!-- With a narrative, a bare number here would read as a section number, so it gives way to one. -->
              <span class="caption" class:title={/\s/.test(o.label.trim())}>{#if !hasNarrative}<span class="order">{(orderIndexOf.get(o.id) ?? 0) + 1}</span>{" "}{/if}{@render name(o)}</span>
              {" "}<span class="facts">{@render facts(o)}{#if use.has(o.id)}{" "}<span class="use">{use.get(o.id)}</span>{/if}</span>
            </button>
            <!-- A SIBLING of the open button (no button in a button). The label carries the item, so that a page full of
                 pencils stays distinguishable to screen-reader users (Archie-3e0a / Archie-ebf4). -->
            <button class="details-pencil" title="Details" aria-label={`Details — ${o.label}`} onpointerdown={(e) => e.stopPropagation()} onclick={() => oneditobject(o.id)}><Icon of={icon.pencil} /></button>
          </div>
        {/each}
      </div>
      {#if marquee}
        <div class="marquee" aria-hidden="true" style:left="{Math.min(marquee.x0, marquee.x1)}px" style:top="{Math.min(marquee.y0, marquee.y1)}px"
          style:width="{Math.abs(marquee.x1 - marquee.x0)}px" style:height="{Math.abs(marquee.y1 - marquee.y0)}px"></div>
      {/if}
    {:else if displayObjects.length > 0}
      <!-- The APG Grid triple (docs/research/a11y-interactions.md §1): rows with controls in them are a Grid, not a Listbox. -->
      <div class="list" class:selecting={selectMode} role="grid" aria-label="Items — reading order" aria-multiselectable={selectMode ? true : undefined} tabindex="-1"
        bind:this={items} onkeydown={onItemsKeyDown}>
        {#each rows as o (o.id)}
          <div class="row" role="row" tabindex="-1" data-row={o.id} class:dragging={drag.now?.id === o.id} class:selected={selection.has(o.id)}
            class:moving={lifted?.movingId === o.id} aria-selected={selectMode ? selection.has(o.id) : undefined}>
            <span role="gridcell" class="cell-grip">
              <button type="button" class="grip" class:off={!reorderable} data-grip-id={o.id}
                onpointerdown={(e) => { if (reorderable && !lifted) drag.down(e, o.id); }}
                onkeydown={(e) => onGripKeyDown(e, o.id)} onblur={onGripBlur}
                aria-roledescription="Reorder handle" aria-pressed={lifted?.movingId === o.id} aria-disabled={!reorderable || undefined}
                title={reorderable ? "Drag, or press Enter to move with the keyboard" : reorderMessage}
                aria-label={lifted?.movingId === o.id
                  ? `Moving ${o.label} — arrow keys to move, Enter to drop, Escape to cancel`
                  : `Reorder ${o.label}`}><Icon of={icon.grip} /></button>
            </span>
            <span role="gridcell" class="cell-main">
              <button class="open" data-plate-id={o.id} title={o.label}
                onclick={(e) => onPlateClick(e, o.id)} ondblclick={() => openItem(o.id)}
                onfocus={() => { if (selectMode) roveId = o.id; }}
                tabindex={selectMode ? (o.id === roveId ? 0 : -1) : undefined}
                aria-pressed={selectMode ? selection.has(o.id) : undefined}>
                {#if selectMode}<span class="checkbox" class:checked={selection.has(o.id)} aria-hidden="true"></span>{/if}
                <span class="order">{(orderIndexOf.get(o.id) ?? 0) + 1}</span>
                <span class="frame">{@render picture(o)}</span>
                {@render name(o)}
                {#if hasNarrative}<span class="use">{use.get(o.id) ?? ""}</span>{/if}
                <span class="facts">{@render facts(o)}</span>
              </button>
            </span>
            <span role="gridcell" class="cell-edit">
              <button class="details-pencil" title="Details" aria-label={`Details — ${o.label}`} onclick={() => oneditobject(o.id)}><Icon of={icon.pencil} /></button>
            </span>
          </div>
        {/each}
      </div>
    {/if}

    <!-- What can be done next, after the items and not before them. -->
    {#if !narrowed && ingest?.kind !== "running" && canWrite && sortMode === "reading"}
      <div class="below-media">
        {#if objects.length > 1}<p>Drag {mode === "grid" ? "an item" : "a row by its handle"} to set the reading order, or select it and give its place.</p>{/if}
        {#if !hasNarrative}
          <p>Guide visitors through the media with your writing. <button type="button" class="text-link" onclick={() => onstartnarrative?.()}>Start the narrative</button></p>
        {/if}
      </div>
    {/if}
  </div>
  {/if}

  {#if drag.now}
    <div class="drop-mark" aria-hidden="true" style:left="{drag.now.mark.left}px" style:top="{drag.now.mark.top}px" style:width="{drag.now.mark.width}px" style:height="{drag.now.mark.height}px"></div>
    <div class="drag-label" aria-hidden="true" style:left="{drag.now.x + 14}px" style:top="{drag.now.y + 14}px">{dragPlace}</div>
  {/if}
  <UndoLine note={undoNote} />
  {#if bulkRightsOpen && canWrite && BulkRightsDialogLazy.current}
    <BulkRightsDialogLazy.current
      selected={selected.map(rightsOf)}
      noun="item"
      onapply={onbulkrights}
      onclose={() => (bulkRightsOpen = false)}
    />
  {/if}
  {#if tagsOpen && canWrite && AddTagsDialogLazy.current}
    <AddTagsDialogLazy.current count={selected.length} known={tagsInUse(objects)} onapply={giveTags} onclose={() => (tagsOpen = false)} />
  {/if}
</main>

<style>
  .overview { display: flex; flex-direction: column; min-height: 100vh; width: 100%; box-sizing: border-box; background: var(--surface-canvas); color: var(--ink-canvas-primary); --edge: var(--space-6); }
  .files-over { outline: 2px dashed var(--accent); outline-offset: calc(-1 * var(--space-3)); }
  .page { flex: 1; padding: 0 var(--edge) var(--space-12); }

  /* min-height is the TALLEST state (the two-row running one), so the media below do not jog between the states. */
  .ingest-bar { display: flex; flex-direction: column; justify-content: center; gap: var(--space-2); min-height: 3.25rem; padding: var(--space-2) var(--space-3); box-shadow: inset 3px 0 0 var(--accent); }
  .ingest-bar[role="status"] { box-shadow: inset 3px 0 0 var(--border-canvas-emphasis); }
  .ingest-bar.problem { box-shadow: inset 3px 0 0 var(--semantic-warning); }
  .ib-line { display: flex; align-items: center; gap: var(--space-3); margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4; }
  /* The filename is the flexible part and can be arbitrarily long; the count must never wrap or shift. */
  .ib-what { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .ib-count { flex: none; font-family: var(--font-ui); font-variant-numeric: tabular-nums; font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
  /* appearance:none + BOTH engine pseudo-elements: a native <progress> ignores background/color on the element itself. */
  .ib-track { appearance: none; -webkit-appearance: none; display: block; width: 100%; height: 4px; border: none; border-radius: var(--radius-sm); background: var(--accent-muted); color: var(--accent); }
  .ib-track::-webkit-progress-bar { background: var(--accent-muted); border-radius: var(--radius-sm); }
  .ib-track::-webkit-progress-value { background: var(--accent); border-radius: var(--radius-sm); transition: width 200ms ease; }
  .ib-track::-moz-progress-bar { background: var(--accent); border-radius: var(--radius-sm); }
  @media (prefers-reduced-motion: reduce) { .ib-track::-webkit-progress-value { transition: none; } }

  .above-media, .below-media { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-1) var(--space-4); font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.5; color: var(--ink-canvas-secondary); }
  .above-media { margin: calc(-1 * var(--space-2)) 0 var(--space-3); overflow-wrap: anywhere; }
  .below-media { justify-content: space-between; margin-top: var(--space-8); }
  .above-media p, .below-media p { margin: 0; }
  .to-review { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); padding: var(--space-2) var(--edge); background: var(--surface-canvas-raised); border-bottom: 1px solid var(--border-canvas); font-family: var(--font-ui); font-size: var(--text-ui-sm); }
  .empty-page .add-media { height: 2.5rem; padding: 0 var(--space-6); cursor: pointer; font-family: var(--font-ui); font-size: var(--text-note); font-weight: 600; background: var(--accent); color: var(--ink-on-accent); border: 0; border-radius: var(--radius-sm); }
  .empty-page .add-media:hover:not([aria-disabled]) { background: var(--accent-hover); }
  .empty-page .add-media[aria-disabled] { opacity: 0.45; cursor: default; }
  @media not ((hover: hover) and (pointer: fine)) { .empty-page .drop-hint { display: none; } } /* a finger has nothing to drop */

  .show { max-width: 9rem; } /* its longest option is much longer than the one that is mostly there */
  form { position: relative; display: inline-flex; align-items: center; gap: var(--space-2); font-family: var(--font-ui); font-size: var(--text-ui-sm); }
  form label { white-space: nowrap; }
  form input { box-sizing: border-box; width: 4.5rem; height: 2rem; padding: 0 var(--space-2); font: inherit; font-variant-numeric: tabular-nums; color: var(--ink-canvas-primary); background: var(--surface-canvas-raised); border: 1px solid var(--border-control); border-radius: var(--radius-sm); }

  /* --- An item: its picture, its name, and its notes. No frame: the picture has its own edge, as in the library. --- */
  /* Of equal width, so that the row is full. --tile-w and --tile-h (view-prefs) go together: the height is the estimate
     for a tile that was not drawn yet. content-visibility skips the layout and paint of what is off the screen; it also
     clips at the tile's edge, so the margin lets the ring show. */
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--tile-w), 1fr)); gap: var(--space-5) var(--space-4); align-items: start; }
  .grid.compact { gap: var(--space-4) var(--space-3); }
  .tile { position: relative; content-visibility: auto; contain-intrinsic-size: auto var(--tile-h); overflow-clip-margin: 5px; }
  .plate { position: relative; display: flex; flex-direction: column; gap: 2px; width: 100%; padding: 0; cursor: pointer; text-align: left; color: inherit; background: none; border: 0; border-radius: var(--radius-sm); -webkit-user-drag: none; user-select: none; }
  .plate:hover .name, .open:hover .name { text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.18em; }
  .frame { position: relative; display: flex; align-items: center; justify-content: center; flex: none; aspect-ratio: 4 / 3; overflow: hidden; background: var(--surface-canvas-overlay); border-radius: var(--radius-sm); }
  .frame img { width: 100%; height: 100%; object-fit: cover; }
  .missing { padding: var(--space-2); text-align: center; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.3; color: var(--ink-canvas-secondary); }
  /* A file name is whole, because look-alikes often differ at the end only. A written title stops after three lines. */
  .caption { margin-top: var(--space-1); font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.3; overflow-wrap: anywhere; }
  .title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; }
  .order { font-family: var(--font-ui); font-size: var(--text-ui-sm); font-variant-numeric: tabular-nums; color: var(--ink-canvas-secondary); }
  .facts { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); min-height: 1.75rem; align-items: center; padding-right: 2rem; }
  .notes, .date, .use { font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-primary); }
  .none { font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
  .why { max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .name.none { font-style: italic; }
  .compact .caption { font-size: var(--text-ui-sm); }
  /* Quiet: a sign without a box, on the line of the notes. The hit area is larger than the sign. */
  .details-pencil { background: none; border-color: transparent; }
  .details-pencil:hover { border-color: var(--accent); }
  .details-pencil::after { content: ""; position: absolute; inset: -0.45rem; }
  .tile .details-pencil { position: absolute; right: 0; bottom: 0; }

  .selected .plate .frame { outline: 3px solid var(--accent); }
  .checkbox { position: absolute; top: var(--space-2); left: var(--space-2); z-index: 1; width: 1.15rem; height: 1.15rem; border-radius: var(--radius-sm); border: 2px solid var(--border-canvas-emphasis); background: var(--surface-canvas-raised); }
  .checkbox.checked { background: var(--accent); border-color: var(--accent); }
  .checkbox.checked::after { content: ""; position: absolute; inset: 0; color: var(--ink-on-accent); background: currentColor; mask: var(--icon-check) center / 90% no-repeat; }

  /* --- List: one line for each item, the same line as in the library. --- */
  .row { position: relative; display: flex; align-items: stretch; min-height: 2.875rem; border-bottom: 1px solid var(--border-canvas); content-visibility: auto; contain-intrinsic-size: auto 2.875rem; overflow-clip-margin: 4px; }
  .row:hover { background: var(--surface-canvas-raised); }
  .row.selected { background: var(--accent-muted); }
  .row.moving { outline: 2px solid var(--accent); outline-offset: -2px; }
  .cell-main { display: flex; flex: 1; min-width: 0; }
  .cell-grip, .cell-edit { display: flex; flex: none; align-items: center; }
  .cell-edit { position: relative; padding: 0 var(--space-2); }
  .cell-edit .details-pencil { position: relative; }
  .grip { width: 2rem; align-self: stretch; padding: 0; cursor: grab; touch-action: none; user-select: none; font-size: 1.15rem; line-height: 1; color: var(--ink-canvas-secondary); background: none; border: 0; }
  .grip:hover { color: var(--ink-canvas-primary); }
  .grip[aria-pressed="true"] { color: var(--accent); }
  .grip.off { opacity: 0.3; cursor: default; }
  .open { position: relative; flex: 1; min-width: 0; display: flex; align-items: center; gap: var(--space-4); padding: var(--space-1) 0; cursor: pointer; text-align: left; color: inherit; background: none; border: 0; }
  .open:focus-visible { outline-offset: -2px; } /* outside, the next row covers it */
  .open .order { flex: none; min-width: 2.25rem; text-align: right; }
  .open .frame { width: 2.5rem; }
  .open .frame :global(.word) { display: none; } /* no room */
  .open .frame :global(.on-picture) { font-size: 0.7rem; inset: auto auto 2px 2px; }
  .open .missing { padding: 0; font-size: 0; }
  .open .missing::before { content: ""; width: 1rem; height: 1rem; background: currentColor; mask: var(--icon-close) center / contain no-repeat; }
  .open .name { flex: 1; min-width: 0; font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.25; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  .open .name.none { font-size: var(--text-ui-sm); }
  .open .use { flex: none; width: 9rem; }
  .open .facts { flex: none; width: 13rem; min-height: 0; padding: 0; justify-content: flex-end; font-variant-numeric: tabular-nums; }
  .selecting .open { padding-left: 1.75rem; }
  .open .checkbox { top: calc(50% - 0.575rem); left: 0.25rem; }

  /* --- A drag: what moves is dim, a mark shows where it lands, and its new number goes with the pointer. --- */
  .dragging { opacity: 0.4; }
  .drop-mark { position: fixed; z-index: 11; pointer-events: none; background: var(--accent); border-radius: var(--radius); }
  .drag-label { position: fixed; z-index: 30; pointer-events: none; padding: var(--space-1) var(--space-3); font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--ink-on-accent); background: var(--accent); border-radius: var(--radius-sm); }
  .marquee { position: fixed; z-index: 5; pointer-events: none; border: 1px solid var(--accent); background: var(--accent-muted); border-radius: var(--radius); }

  @media (pointer: coarse) { .grip { width: 2.75rem; } }
  .to-short, .short { display: none; }
  @media (max-width: 49rem) {
    /* The facts below the name, so that a name has the width of the row. */
    .open { display: grid; grid-template-columns: 1.5rem 2.5rem minmax(0, 1fr); gap: 0 var(--space-3); }
    .open .order, .open .frame { grid-row: 1 / 3; }
    .open .name { grid-column: 3; align-self: end; }
    .open .order { min-width: 1.5rem; }
    .open .use { display: none; }
    .open .facts { grid-column: 3; align-self: start; width: auto; justify-content: flex-start; }
    .open .name { -webkit-line-clamp: 3; line-clamp: 3; }
    form { gap: var(--space-1); }
    form input { width: 2.9rem; padding: 0 var(--space-1); }
    /* All acts in one row. The button next to it says the rest. */
    form .to { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    form .to-short, .short { display: inline; }
    .long { display: none; }
  }
  @media (max-width: 600px) {
    .overview { --edge: var(--space-4); }
    .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4) var(--space-3); }
    .tile { contain-intrinsic-size: auto 12.5rem; }
    .grid.compact { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .compact .tile { contain-intrinsic-size: auto 10rem; }
  }
</style>
