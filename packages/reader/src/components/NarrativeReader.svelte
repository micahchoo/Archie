<script lang="ts">
  // Narrative layout (ADR-0005 — the "third-layer" model). A prose-spine of ordered Sections
  // beside the canvas. Reading is prose-led: the ACTIVE section DRIVES the canvas — it switches to that
  // section's `objectId` object and fits its `start` region (a media fragment) — NOT coupled to annotation
  // order. A section on a recording has the recording's stage in the picture's place. The panel shows the
  // sections, or the notes on the item of the active one; an open note is read there, and closing it leads back
  // to the same place in the sections.
  import Canvas from "@render/svelte/ReadCanvas.svelte";
  import Status from "@render/svelte/Status.svelte";
  import type { MarkerStyle, FrameOverlay } from "@render/svelte";
  import { flushSync, onDestroy, tick, untrack } from "svelte";
  import { formatMoment, parseMediaFragment, resolveTileSource, transcriptTextOf, withXywhHead, withZoomBand, zoomBand, type MarkerStyleSpec, type AObject, type Reading, type RightsFields, type W3CAnnotation, type Section } from "@render/core";
  import { createFetchAhead } from "../fetch-ahead.js";
  import { arrive, focusedIn, originOf } from "../lib/focus.js";
  import { noteGroups, noteMarks, opensTogether, recordingGroups } from "../note-list.js";
  import { ownerObjectOf, arrivalSectionIndex } from "../narrative-landing.js";
  import { narrativeSeekOf } from "../narrative-av.js";
  import { createNoteSurface } from "../note-surface.svelte.js";
  import { useReader } from "../reader.svelte.js";
  import type { ReadingSession } from "../reading-session.svelte.js";
  import { isRemoteSource } from "../resource-policy.js";
  import { createScrollIntent } from "../scroll-intent.js";
  import { onResized, type Resized } from "../lib/resized.js";
  import { notInFile } from "../status-copy.js";
  import { navTold } from "../product-copy.js";
  import CanvasStepper, { type Steps } from "./CanvasStepper.svelte";
  import Credit from "./Credit.svelte";
  import MarksToggle from "./MarksToggle.svelte";
  import MediaStage from "./MediaStage.svelte";
  import NoteControls from "./NoteControls.svelte";
  import NoteLightbox from "./NoteLightbox.svelte";
  import NoteList from "./NoteList.svelte";
  import Notice from "./Notice.svelte";
  import Panel, { type HiddenPanel } from "./Panel.svelte";
  import ProseCites from "./ProseCites.svelte";
  import { lazyComponent } from "../lib/lazy.svelte.js";

  let { slug = "", objects = [], annotationsByObject = {}, readingAnnotationsByObject = {}, session, sections = [], title = "", rights, itemRights, readings = [], initialSelected = null, initialRegion = null, initialSection = null, arriving = false, onlocus, onup, onopenfinder, onzoom, onhidden }: {
    slug?: string;
    objects: AObject[];
    annotationsByObject?: Record<string, W3CAnnotation[]>;
    /** Per object id → per reading id → that reading's notes (ADR-0007). */
    readingAnnotationsByObject?: Record<string, Record<string, W3CAnnotation[]>>;
    /** The exhibit's reading state: which notes are shown, and how their marks look. */
    session: ReadingSession;
    sections?: Section[];
    title?: string;
    /** The exhibit's credit, licence and facts. */
    rights?: RightsFields;
    /** The same of one item. */
    itemRights?: ((objectId: string) => RightsFields) | undefined;
    readings?: Reading[];
    /** The note that a link or the finder leads to: land on the section whose item has it. */
    initialSelected?: string | null;
    /** The part of the picture in a note's link, for the arrival only. */
    initialRegion?: string | null;
    /** The section in a link. It wins over the note's own. */
    initialSection?: number | null;
    /** The visitor came from a place that is gone: the keyboard continues at the name of this one, or of the section. */
    arriving?: boolean;
    /** What is open here, for the address: the active section, and a note if one is open. */
    onlocus?: (l: { sectionId: string | null; noteId: string | null; xywh: string | null }) => void;
    /** Where Escape leads when nothing is open: the exhibit's items. */
    onup?: (() => void) | undefined;
    onopenfinder?: (tag: string) => void;
    onzoom?: (ratio: number, onMap: boolean) => void;
    onhidden?: (panel: HiddenPanel | null) => void;
  } = $props();
  const reader = useReader();
  // A credit is a IIIF requiredStatement, so an item's own must be displayed with the item. It is under the first section
  // about it. Not under each: most stories have one source. And not under the open one only: the words would move.
  const credits = $derived.by(() => {
    const says = (r: RightsFields | undefined) => JSON.stringify([r?.requiredStatement ?? null, r?.rights ?? null]);
    const nothing = says(undefined);
    let last = says(rights);
    return sections.map((s) => {
      const own = itemRights?.(s.objectId), words = says(own);
      if (words === nothing || words === last) return undefined;
      last = words;
      return own;
    });
  });
  let panelHidden = $state(false);

  // Deep-link arrival → land on the right section. An explicit section cite (4.6) wins; else land on the
  // section whose object OWNS the note. The owner search now scans BASE + per-reading pages (4.9) via the
  // shared resolver — a note that lives ONLY on a reading overlay used to fall to section 0.
  // svelte-ignore state_referenced_locally -- initial-capture is deliberate: the object list is stable
  // for a mounted narrative (ExhibitView remounts the reader per exhibit); these ids seed arrival only.
  const objectIds = objects.map((o) => o.id);
  const arrivalSection = (() => {
    if (initialSection !== null) return initialSection;
    return arrivalSectionIndex(initialSelected, objectIds, sections, { annotationsByObject, readingAnnotationsByObject });
  })();

  let activeIndex = $state(arrivalSection);
  // svelte-ignore state_referenced_locally -- the first note; the effect with `prevInitialSelected` takes later ones
  const surface = createNoteSurface({
    annotations: () => activeNotes,
    get listed() { return isAV ? undefined : () => opensTogether(groups); },
    textOf: transcriptTextOf,
    eyebrow: () => `${activeSection?.title ?? title}${multiObject && activeObject ? ` · ${activeObject.label}` : ""}`,
    get onopenfinder() { return onopenfinder; },
    onSelect: (id) => stage?.playNote(id),
    initialSelected,
  });
  // svelte-ignore state_referenced_locally -- this is a one-shot cold-arrival seed; later route changes
  // are handled by ExhibitView remounting the narrative reader.
  let arrivalRegionActive = $state(Boolean(initialRegion));
  // A link to a note shows the note: the section's own part of the picture waits for the next section.
  // svelte-ignore state_referenced_locally -- as above
  let arrivedAtNote = $state(initialSelected != null);
  const arrivalFocus = $derived(initialRegion ? withXywhHead(initialRegion) : null);
  // Selection lives on the shared note surface (`surface.selected`, seeded from `initialSelected` by
  // the factory — same initial-capture contract as the old `$state(initialSelected)`; later changes
  // are adopted by the re-selection seam (A0) $effect below via prevInitialSelected). A clicked marker
  // (highlight) is distinct from the active section.
  // Scale cue (Archie-93fd): current zoom / home zoom, streamed live from Canvas's onzoom. Defaults
  // to 1 (home/fit) — the value it settles back to once the canvas mounts and reports its own home.
  // Only meaningful for the spatial (non-AV) branch — see the `{#if !isAV}` guard below.
  let zoomRatio = $state(1);

  // ── The image follows along: ONE coupling, run in both directions (Archie-0d6c) ─────────────────
  //
  // The spine is a single scrollable column of beats; the canvas follows `activeSection.start` through
  // the existing declarative `focus` prop. So the whole feature is: keep `activeIndex` and the column's
  // scroll position agreeing with each other, whichever one the reader moved.
  //
  // PRIOR ART, and exactly what each citation does and does not support:
  //
  //  - `scrollama` (corpus, README:5) — "IntersectionObserver in favor of scroll events". That is the
  //    citation for the API CHOICE and nothing else: don't hand-roll scroll math, don't bind `scroll`.
  //    It does NOT support the guard below; scrollama never scrolls the page itself (`grep scrollIntoView
  //    src/` is empty — it only ever READS `scrollTop`), so it has no two-directions problem to solve.
  //  - `quire` `_assets/javascript/application/intersection-observer-factory.js` — the observer's exact
  //    shape, ported: `root` = the scrolling content column, `rootMargin: '-50% 0% -50% 0%'` collapsing
  //    that root to a horizontal CENTRE LINE, `threshold: 0`, and a callback that acts only on
  //    `entry.isIntersecting`. A zero-height root is what makes "the active beat" unambiguous: at most
  //    one beat can cross the line, so there is no tie to break and no ratio to rank.
  //  - `quire` `canvas-panel.js` `goToFigureState` — the one-function shape for the activate direction.
  //    ONE function owns the whole transition (state, then scroll, then address), and both the click
  //    handler and the observer callback route through it, so the two directions cannot each hold half
  //    the state. `goToSection` is that function here.
  //
  // THE GUARD BELOW IS ORIGINAL DESIGN WITH NO CORPUS PRECEDENT — stated, not dressed up.
  // A programmatic scroll re-enters the observer and reports the beats it sweeps past, so an activation
  // can bounce the reader onto a neighbour. No corpus system solves this; all three DODGE it, and it is
  // worth being precise about how, because "quire does it too" would be a false comfort:
  //   - scrollama never scrolls at all (`grep scrollIntoView src/` is empty; it only reads `scrollTop`).
  //   - quire's `canvas-panel.js:259` really does call `goToFigureState` (`:68`) — and its
  //     `scrollToHash` (`:118`) — from inside an IntersectionObserver callback, with no suppression of
  //     any kind. But it CANNOT re-enter: its observer root is `.quire-entry__content`
  //     (`intersection-observer-factory.js:12`) while `scroll-to-hash.js:21-28` scrolls the DOCUMENT.
  //     An IntersectionObserver measures the target's geometry RELATIVE TO ITS ROOT, and a document
  //     scroll translates root and target by the same delta — so the measurement is invariant under the
  //     scroll its own callback triggers. Structurally immune, not solved.
  //   - annomea/anvil have no scroll-coupled surface at all.
  // Here the observer's root IS the scroller we scroll, so the re-entry is real. So this is ours:
  //
  // The guard's mechanism and rationale (arrival not timer, the 2px band, the 1500ms ceiling) live in
  // `scroll-intent.ts`; `scrollIntent` below is this component's wiring of it.
  //
  // What the guard is and is NOT gated by, measured rather than assumed: deleting the observer's
  // `if (scrollIntent.active()) return;` does NOT change where a section cite lands (the arrival scroll
  // is instant, so the observer's first delivery already sees the settled column). What the guard
  // holds is the JOURNEY: without it a smooth sweep across several beats fires a full section change
  // for each one it passes, closing the open note and swapping the canvas's object per beat.
  // `narrative-coupling.spec.ts`'s "does not bounce the reader through the beats in between" records
  // that, and reddens on removal.
  let asideEl = $state<HTMLElement | undefined>(undefined);
  let beatEls: (HTMLElement | undefined)[] = [];
  /** Set by the observer effect: disconnect and re-observe, forcing a fresh delivery against the
   *  column's current position. The backstop's way of asking "so where are we actually?". */
  let resyncObserver: (() => void) | undefined;

  const scrollIntent = createScrollIntent({
    readScrollTop: () => asideEl?.scrollTop ?? 0,
    scrollTo: (top, behavior) => asideEl?.scrollTo({ top, behavior }),
    observe: () => resyncObserver?.(),
  });

  /** The scrollTop that puts `li` across the column's centre line, clamped to what the column can reach.
   *  Read from live rects rather than `offsetTop`: the `<li>`'s offsetParent is `.narrative` (the aside
   *  is not positioned), so `offsetTop` is measured against the wrong box entirely. */
  function centreTopFor(el: HTMLElement, li: HTMLElement): number {
    const c = el.getBoundingClientRect();
    const b = li.getBoundingClientRect();
    // A beat taller than the column starts under the pinned toggle: centred, its first lines are cut off.
    const bar = el.querySelector(".panes")?.getBoundingClientRect().height ?? 0;
    const delta = b.height > c.height - bar ? b.top - (c.top + bar) : b.top + b.height / 2 - (c.top + c.height / 2);
    return Math.max(0, Math.min(el.scrollTop + delta, el.scrollHeight - el.clientHeight));
  }

  /**
   * The beat at a column END, or null in between.
   *
   * MEASURED HOLE in the centre-line rule, closed here rather than by moving the line (2026-07-26,
   * `voynich-reading`, 1280x720): the column's header — eyebrow, title, hint, credit, pane toggle, on
   * top of the `--pane-top` reservation — pushes the first beat's box to 400–819px in a 720px column,
   * so at `scrollTop: 0` the centre line at 360 sits ABOVE it. Symmetrically, the V87 finder-pill
   * reservation at the foot leaves the last beat ending 98px clear of the scroll floor, so at maximum
   * scroll the line at 1985 sits above its top at 2017. Both ends therefore have NO beat on the line,
   * and the observer is structurally silent there — nothing crosses, so nothing is reported.
   *
   * Scrolled hard against an end, the beat at that end is the one being read. Two boundary predicates
   * say so. This is not the hand-rolled scroll math scrollama warns against — there is no offset
   * arithmetic and no ranking; it is the two positions where "which beat crosses the line" has no
   * answer at all.
   */
  function beatAtColumnEnd(): number | null {
    const el = asideEl;
    if (!el || sections.length === 0) return null;
    if (el.scrollTop <= 1) return 0;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) return sections.length - 1;
    return null;
  }

  /** Each scroll of the column asks one question of a live intent — are we there yet? — and hands the
   *  column back the moment the answer is yes, or the moment the intent has outlived its deadline.
   *  `onScroll()` (which consults the deadline) is what notices arrival; testing whether the intent
   *  was armed here instead was the structural half of the backstop hole (this path never noticed the
   *  ceiling at all). With no intent live, this is also where the two column ends are resolved. */
  let size: Resized | undefined;
  function onColumnScroll() {
    if (size?.look()) return; // the text moved, and nobody scrolled
    if (scrollIntent.onScroll()) return; // a live intent still travelling — the observer stays muted
    if (scrollIntent.holds()) return; // it arrived; the section it was asked for stands, even at an end
    const end = beatAtColumnEnd();
    if (end !== null && end !== activeIndex) goToSection(end, { scroll: false });
    lineIn = readLine();
  }

  /** How far down in the open section the column's centre line is, once the visitor has scrolled: 0 is its top, 1 its foot.
   *  Undefined: the section is where `centreTopFor` puts it. A part and not pixels, because another width gives another height. */
  let lineIn: number | undefined;
  function readLine(): number | undefined {
    const c = asideEl?.getBoundingClientRect(), b = beatEls[activeIndex]?.getBoundingClientRect();
    return c && b && (c.top + c.height / 2 - b.top) / b.height;
  }
  /** Put the open section back: after the column got another size, and when it comes back from under the notes. */
  function putBack() {
    const li = beatEls[activeIndex], el = asideEl, line = readLine();
    if (!li || !el || line === undefined) return;
    const top = lineIn === undefined ? centreTopFor(el, li) : el.scrollTop + (lineIn - line) * li.getBoundingClientRect().height;
    scrollIntent.arm(Math.max(0, Math.min(top, el.scrollHeight - el.clientHeight)), "auto");
  }

  /** A direct scroll INPUT from the reader abandons the intent — a human who reaches for the column
   *  mid-animation wins immediately, whether or not the programmatic scroll ever arrived. Why it must
   *  STOP THE MACHINE (cancel the animation), not just drop the token, and why `pointerdown` earns its
   *  place in the input list — measured bounces, recorded in scroll-intent.ts's `input()`. */
  function onColumnInput(e: Event) {
    if ((e as KeyboardEvent).key in PAGE_KEYS) return; // `onpage` takes it, from where the column is going
    scrollIntent.input();
  }

  const PAGE_KEYS: Record<string, 1 | -1> = { PageDown: 1, PageUp: -1 };
  /** Page Down and Page Up, which a hand-held presenter sends: on through what the open section still hides, and then to
   *  the next one. By itself the browser goes on by the height of the column, past sections that are shorter, and only when
   *  the column has the focus. On the way back a long section begins at its foot.
   *  PRIOR ART: reveal.js and ArcGIS StoryMaps' briefings take the two keys for one slide each; reveal.js can keep to keys
   *  while it has the focus (`keyboardCondition`), as `reader.keys` does in the page of somebody else. WCAG 2.1.4 is about
   *  keys that write a character, and these two write none. */
  function onpage(e: KeyboardEvent) {
    const by = PAGE_KEYS[e.key], el = asideEl;
    if (!by || !el || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || shownPane !== "sections" || surface.lightbox) return;
    if (originOf(e)?.closest('input, select, textarea, [role="dialog"], [role="slider"], .all-rows')) return;
    const hides = panelHidden ? 0 : hiddenPart(by);
    if (hides > 2) scrollInSection(by * Math.min(hides, stepOf(el)), reducedMotion() ? "auto" : "smooth");
    else if (sections[activeIndex + by]) {
      goToSection(activeIndex + by);
      if (by < 0 && !panelHidden) { const rest = hiddenPart(1); if (rest > 2) scrollInSection(rest, reducedMotion() ? "auto" : "smooth"); }
    } else return; // what is before the first section and after the last is the column's own
    e.preventDefault();
  }
  /** The part of the column that shows sections: not what the pinned toggle covers. */
  function viewOf(el: HTMLElement) {
    const { top, bottom } = el.getBoundingClientRect(), head = el.querySelector(".panes")?.getBoundingClientRect().height ?? 0;
    return { top: top + head, bottom, height: bottom - top - head };
  }
  /** One press: nearly the whole view. More than a line stays, because the edge can cut one, and each line must come whole. */
  function stepOf(el: HTMLElement): number {
    const { height } = viewOf(el);
    return Math.max(height / 2, Math.min(height * 0.9, height - 3 * parseFloat(getComputedStyle(el).fontSize)));
  }
  /** How much of the open section is below the column, or above it, once the column has stopped. */
  function hiddenPart(side: 1 | -1): number {
    const el = asideEl!, li = beatEls[activeIndex];
    if (!li) return 0;
    const view = viewOf(el), b = li.getBoundingClientRect(), on = scrollIntent.goal() - el.scrollTop;
    return side > 0 ? b.bottom - on - view.bottom : view.top - (b.top - on);
  }
  function scrollInSection(by: number, behavior: ScrollBehavior) {
    const el = asideEl!, top = Math.max(0, Math.min(scrollIntent.goal() + by, el.scrollHeight - el.clientHeight));
    const c = el.getBoundingClientRect(), b = beatEls[activeIndex]!.getBoundingClientRect();
    lineIn = (c.top + c.height / 2 - b.top + top - el.scrollTop) / b.height;
    scrollIntent.arm(top, behavior);
  }

  /** Scroll beat `i` onto the column's centre line, under an intent that mutes the observer until the
   *  column gets there. A scroll with nowhere to go arms no intent — there is nothing to suppress.
   *  The centre-line math stays here (live rects); the intent itself is the machine's (`arm`). */
  function scrollToBeat(i: number, behavior: ScrollBehavior) {
    const li = beatEls[i];
    const el = asideEl;
    if (!li || !el) return;
    lineIn = undefined;
    scrollIntent.arm(centreTopFor(el, li), behavior);
  }

  const reducedMotion = () =>
    typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Re-selection seam (A0): when ExhibitView's arriveAtNote re-fires on an ALREADY-mounted narrative
  // (search jump Q-4, keyboard index Q-5), `initialSelected` changes to a new note. `selected` and
  // `activeIndex` were only seeded once at init, so without this the re-selection did nothing. Track the
  // previous value; on a new non-null target, select it AND jump to the section whose object owns it
  // (mirrors arrivalSection).
  // svelte-ignore state_referenced_locally -- deliberately the initial value: the previous-value tracker
  // the $effect below compares against; seeding it reactively would defeat the comparison.
  let prevInitialSelected: string | null = initialSelected;
  $effect(() => {
    const next = initialSelected;
    if (next !== null && next !== prevInitialSelected) {
      surface.selected = next;
      // Owner search scans BASE + per-reading pages (4.9) — a reading-only note now lands on its section.
      const ownerId = ownerObjectOf(next, objectIds, { annotationsByObject, readingAnnotationsByObject });
      const idx = sections.findIndex((s) => s.objectId === ownerId);
      // Both halves, as everywhere else now: the camera goes to the note, and the prose comes with it. Without the scroll the reader landed on the right image beside the wrong beat.
      // NOT via `goToSection` — that clears `selected`, and this seam has just set it.
      if (idx >= 0) { arrivalRegionActive = false; arrivedAtNote = true; activeIndex = idx; scrollToBeat(idx, "auto"); }
    }
    prevInitialSelected = next;
  });

  const activeSection = $derived(sections[activeIndex]);

  // V101/V84 (Archie-99b1): publish the deepest rung upward so the address can follow. V84 IS this:
  // the spine carried no address, so stepping out to the index and back lost your place entirely.
  // The section is the narrative's own unit of navigation, so it is the rung here — an object id
  // would be the wrong grain (the spine may revisit one object across several sections).
  $effect(() => {
    // The region rides along only while its own note is the open one (same rule as Reader.svelte).
    const onRegion = arrivalRegionActive && surface.selected === initialSelected;
    onlocus?.({ sectionId: activeSection?.id ?? null, noteId: surface.selected, xywh: onRegion ? initialRegion : null });
  });
  const activeObject = $derived.by(() => {
    // A section whose objectId no longer resolves (its object was deleted in Studio without the section
    // being pruned) must NOT silently fall back to objects[0] — that pairs the WRONG image with this
    // section's prose. Undefined → the render gate surfaces a broken-reference state. Only the no-section
    // case keeps the objects[0] default.
    if (!activeSection) return objects[0];
    return objects.find((o) => o.id === activeSection.objectId);
  });
  const isAV = $derived(activeObject?.mediaType === "sound" || activeObject?.mediaType === "video");
  const activeSeek = $derived(narrativeSeekOf(activeSection?.start));
  const activeNotes = $derived(activeObject ? session.annotationsOf(activeObject.id) : []);
  const groups = $derived(isAV ? recordingGroups(activeNotes, readings, session.chosen) : noteGroups(activeNotes, readings, session.chosen));
  // Scale-aware weight (Archie-c1d9 inherited decision, parity with Reader): wrap the reading styleOf
  // with withZoomBand off the coarse band (memoized BY VALUE so the styleOf identity only re-mints on a
  // band crossing, not every zoom frame). No arrival pulse here — the narrative has no arrival moment.
  const band = $derived(zoomBand(zoomRatio));
  const activeStyleOf = $derived.by<((id: string) => MarkerStyle | undefined) | undefined>(() => {
    const base = activeObject ? session.readingStyleOf(activeObject.id) : undefined;
    const b = band;
    if (!base || b === "mid") return base; // mid = the authored resting weight; keep the stable identity
    return (id: string) => {
      const s = base(id);
      return s ? withZoomBand(s as MarkerStyleSpec, b) : s;
    };
  });
  // 7e1f coverage border (parity with Reader.svelte): the whole-object mark for the ACTIVE object, if any.
  // Without this a selectorless (ADR-0018) whole-object note has no marker (read-overlay skips it — no
  // geometry to draw) AND no sidebar entry (the aside here is the section spine, not a note list) — so it
  // was unreachable in the narrative. The frame's border activates the same `selected` path a marker does.
  const activeFrame = $derived(activeObject ? session.frameFor(activeObject.id, activeObject.width, activeObject.height) : null);
  // V46 (Archie-52a0): survives Hide-all — same reasoning as Reader.svelte's canvasFrame. The frame
  // is the canvas's only named tab stop; declutter hides REGION marks, not keyboard infrastructure.
  const canvasFrame = $derived<FrameOverlay | null>(
    activeFrame ? { colour: activeFrame.colour, note: activeFrame.markId, onActivate: () => (surface.selected = activeFrame.markId) } : null,
  );
  const multiObject = $derived(new Set(sections.map((s) => s.objectId)).size > 1);
  let told = $state(""); // for a screen reader; a visitor who scrolls reads the words as they come
  // THE one function that owns a section transition — quire's `goToFigureState` shape (canvas-panel.js:68).
  // Every door into a new section goes through here: a spine click, the canvas stepper, the observer.
  // That is the point of the shape: with two entry points each doing half the work, the scroll direction
  // and the activate direction each held part of the state and disagreed (V82 — a cite landed the camera
  // and stranded the prose off-screen).
  //
  // Changing section closes the open note.
  //
  // `scroll: false` is for the one caller that MUST NOT scroll: the observer, which is reporting where
  // the reader has already scrolled to. Scrolling back at them would be the fight this whole seam exists
  // to prevent — and the intent guard would not even catch it, because the intent would be honest.
  function goToSection(i: number, opts: { scroll?: boolean } = {}) {
    if (i < 0 || i >= sections.length) return;
    arrivalRegionActive = arrivedAtNote = false;
    activeIndex = i;
    stepped = true;
    surface.reset();
    told = opts.scroll === false ? "" : navTold(i, sections.length, "section", sections[i]!.title);
    if (opts.scroll !== false) scrollToBeat(i, reducedMotion() ? "auto" : "smooth");
  }

  // Scroll → camera (V81). quire's `intersection-observer-factory.js`, ported: the column as root, a
  // -50%/-50% margin collapsing it to a centre line, threshold 0, act on `isIntersecting`.
  //
  // Rewired (not just re-targeted) whenever the observed set changes — the `<ol>` only exists in the
  // sections pane, and it is unmounted/remounted by the pane toggle and by collapsing the aside. The
  // effect reads exactly those four things and `untrack`s `activeIndex`, because re-running on every
  // activation would tear down and rebuild the observer inside its own callback.
  //
  // The re-sync at the end is load-bearing on ARRIVAL, not just on a pane toggle: a section cite mounts
  // the spine scrolled to the TOP with `activeIndex` already at the cited beat, so the observer's very
  // first callback would report beat 0 and overwrite the cite. Setting the intent synchronously here,
  // before any callback can be delivered, is what makes the cite stick.
  $effect(() => {
    const root = asideEl;
    const pane = shownPane;
    const n = sections.length;
    const collapsed = panelHidden;
    if (!root || pane !== "sections" || collapsed || n === 0) return;

    const io = new IntersectionObserver((entries) => {
      if (size?.look() || scrollIntent.active() || scrollIntent.holds()) return; // ← the guard; see the block comment above
      // AN END OF THE COLUMN OUTRANKS THE LINE, at both entry points, or the two disagree and the
      // observer wins the argument. Measured (2026-07-26, `voynich-reading`): scrolled hard to the
      // foot, the line sits on beat 4 of 6 while the reader is plainly at beat 5. The scroll handler
      // set 5, the observer's crossing report for beat 4 landed a frame later, and the last beat was
      // unreachable by scrolling. One rule, checked first in both places.
      const end = beatAtColumnEnd();
      if (end !== null) {
        if (end !== activeIndex) goToSection(end, { scroll: false });
        return;
      }
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const i = beatEls.indexOf(e.target as HTMLElement);
        if (i >= 0 && i !== activeIndex) { goToSection(i, { scroll: false }); lineIn = readLine(); }
      }
    }, { root, rootMargin: "-50% 0px -50% 0px", threshold: 0 });

    const observeAll = () => { for (const li of beatEls.slice(0, n)) if (li) io.observe(li); };
    observeAll();
    // Re-observing re-delivers each target's CURRENT state, which is how the backstop asks where the
    // column actually ended up without duplicating the centre-line rule outside the observer.
    resyncObserver = () => { io.disconnect(); observeAll(); };

    // The column's listeners belong to the coupling, not to the `<aside>`'s markup: they carry no
    // interaction a reader has to reach, they are meaningless while the sections pane is unmounted,
    // and writing them as attributes made svelte-check's a11y rule (correctly) flag a non-interactive
    // element with mouse and keyboard handlers. Wired and torn down with the observer they belong to.
    root.addEventListener("scroll", onColumnScroll, { passive: true });
    const INPUTS = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
    for (const ev of INPUTS) root.addEventListener(ev, onColumnInput, { passive: true });
    // A click on a section's text goes to the section, as its heading does. A link in it too, before it leads away:
    // Back then returns to this section.
    const onText = (e: MouseEvent) => {
      const at = originOf(e);
      const i = beatEls.findIndex((li) => li && at && li.contains(at));
      if (i >= 0 && i !== activeIndex && !at!.closest("h2 button") && getSelection()?.isCollapsed !== false) goToSection(i);
    };
    root.addEventListener("click", onText);

    untrack(putBack);
    size = onResized([root, beatEls[0]!.parentElement!], putBack);

    return () => {
      io.disconnect();
      size?.stop();
      resyncObserver = undefined;
      root.removeEventListener("scroll", onColumnScroll);
      for (const ev of INPUTS) root.removeEventListener(ev, onColumnInput);
      root.removeEventListener("click", onText);
      scrollIntent.dispose();
    };
  });

  $effect(() => { if (isAV) onzoom?.(1, false); }); // a recording has no zoom to tell

  const steps = $derived<Steps | null>(sections.length < 2 ? null : {
    unit: "section", index: activeIndex, total: sections.length,
    prevLabel: sections[activeIndex - 1]?.title, nextLabel: sections[activeIndex + 1]?.title,
    onstep: (delta) => goToSection(activeIndex + delta),
  });

  // The visitor's choice of what the panel shows. An open note is read in the notes, whatever the choice is.
  let pane = $state<"sections" | "notes">("sections");
  const shownPane = $derived(surface.current ? "notes" : pane);
  function show(next: "sections" | "notes") {
    pane = next;
    if (next === "sections") surface.close();
  }

  // Hide-all: the canvas shows only the selected note's mark (or nothing) — declutter the basemap while a
  // marker pick still surfaces its single pin. The spine + popup keep the full active-notes set. The framed
  // note's own rect is dropped too (mirrors Reader.svelte's canvasAnnotations) — its coverage border IS its
  // mark, so drawing the underlying shape as well would double it.
  const canvasNotes = $derived.by(() => {
    if (session.notesHidden) { const sel = activeNotes.find((a) => a.id === surface.selected); return sel ? [sel] : []; }
    return activeFrame ? activeNotes.filter((a) => a.id !== activeFrame.markId) : activeNotes;
  });
  let stage = $state<MediaStage>();
  let now = $state<string | null>(null);
  // The same Escape ladder as in Reader.svelte (V26/V25).
  function onkey(e: KeyboardEvent) {
    if (surface.lightbox) return;
    if (e.key !== "Escape") return;
    if (surface.selected !== null) { surface.close(); e.preventDefault(); return; }
    const active = mainEl && focusedIn(mainEl);
    if (active?.closest(".openseadragon-container")) {
      mainEl?.focus({ preventScroll: true });
      e.preventDefault();
      return;
    }
    if (onup) { onup(); e.preventDefault(); }
  }

  // The picture of the next section comes while the visitor reads this one, once this one's is sharp. Only a single picture
  // from the library's own address: another website can count its visitors. In a page that holds more, a visitor who only
  // scrolls past pays for nothing.
  const fetchAhead = createFetchAhead();
  let settled = $state<string>(), stepped = $state(false);
  const nextPicture = $derived.by(() => {
    const line = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    const next = objects.find((o) => o.id === sections[activeIndex + 1]?.objectId);
    if (!next || settled !== activeObject?.id || !(reader.host.whole || stepped) || line?.saveData || line?.effectiveType?.includes("2g")) return;
    if (next.source === activeObject?.source || !reader.resources.allows(next.source)) return;
    const { protocol, origin } = new URL(next.source, location.href); // a `blob:` has the origin of its page
    if (/^http/.test(protocol) && origin === new URL(reader.source ?? "", location.href).origin && resolveTileSource(next.tileSource ?? next.source).kind === "image") return next.source;
  });
  // The stop is not this effect's clean-up: that would also stop the picture that the visitor steps to.
  $effect(() => fetchAhead(nextPicture, activeObject?.source));
  onDestroy(() => fetchAhead(undefined, undefined));

  // On paper each section has its own picture, and the canvas, which shows only the section of now, is not there. Nobody
  // else needs that code, so it comes when this picture is settled. The pictures themselves come only when somebody prints.
  const StoryPictureLazy = lazyComponent(() => import("./StoryPicture.svelte"));
  let printing = $state(false); // set with flushSync: a script that prints gives no later moment

  // Chromium prints two seconds after it has asked for the pictures, with those that have come. On a slow line that is one or two.
  // So Ctrl+P waits for all of them first, and says so. A picture that fails holds nothing up, and after 30 s it prints
  // what is there. When all are there, or the visitor prints from the browser's menu, the browser does it by itself.
  // PRIOR ART: PDF.js takes Ctrl+P too, says "Preparing document for printing…" and prints when its pages are drawn.
  let printNow = $state.raw<() => void>();
  async function printWhole(e: KeyboardEvent) {
    if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "p") return;
    if (printNow) { e.preventDefault(); printNow(); return; }
    if (!reader.host.whole || window.top !== window || shownPane !== "sections") return;
    const missing = () => [...(asideEl?.querySelectorAll<HTMLImageElement>("figure img") ?? [])].filter((img) => !img.complete);
    if (StoryPictureLazy.failed || (asideEl?.querySelector("figure") && !missing().length)) return;
    e.preventDefault();
    const enough = new Promise<void>((go) => { printNow = go; });
    const limit = setTimeout(printNow!, 30_000);
    printing = true;
    await Promise.race([enough, StoryPictureLazy.preload()]);
    await tick();
    await Promise.race([enough, Promise.all(missing().map((img) => new Promise((done) => { img.onload = img.onerror = done; })))]);
    clearTimeout(limit);
    printNow = undefined;
    await tick();
    if (!gone) window.print();
  }
  let gone = false;
  onDestroy(() => (gone = true));

  let mainEl = $state<HTMLElement | undefined>(undefined);
  let canvas = $state<Canvas>();
  /** For the − and + in the bar above. */
  export const zoomIn = (): void => canvas?.zoomIn();
  export const zoomOut = (): void => canvas?.zoomOut();
</script>

<svelte:window onkeydown={reader.keys((e) => { onkey(e); onpage(e); void printWhole(e); })} onbeforeprint={() => flushSync(() => (printing = true))} />

{#if printNow}<Notice text="Getting the pictures of the narrative. Then it prints." action={{ label: "Print now", run: printNow }} />{/if}
<div class="narrative" class:stacked={reader.stacked} class:in-sections={shownPane === "sections" && !panelHidden}>
  <!-- Escape leaves the canvas for this element, so it takes focus but is no tab stop (V25). -->
  <main bind:this={mainEl} tabindex="-1">
    {#if activeSection && !activeObject}
      <!-- Not another item in its place: that would put the wrong picture beside these words. -->
      <p class="missing">{activeSection.objectId ? "This section points to an item that’s no longer in the exhibit." : "This section has no picture."}</p>
    {:else if activeObject}
      <!-- The viewer opens its picture once, so another item needs a new one. -->
      {#key activeObject.id}
        {#if isAV}
          <MediaStage bind:this={stage} bind:now object={activeObject} annotations={activeNotes} marks={noteMarks(groups, readings)} {surface} {initialSelected} initialSeek={arrivedAtNote ? undefined : activeSeek} />
        {:else if reader.resources.offline && isRemoteSource(activeObject)}
          <Status text={notInFile(activeObject.tileSource ? "map" : "image")} />
        {:else}
          <Canvas
            bind:this={canvas}
            source={activeObject.source}
            tileSource={activeObject.tileSource}
            small={reader.thumbWidths.small(slug, activeObject)}
            annotations={canvasNotes}
            styleOf={activeStyleOf}
            frame={canvasFrame}
            focus={arrivalRegionActive && arrivalFocus ? arrivalFocus : arrivedAtNote ? null : (activeSection?.start ?? null)}
            locator
            pageScroll={reader.pageScroll}
            bind:selected={surface.selected}
            onzoom={(r) => { zoomRatio = r; onzoom?.(r, !!activeObject.tileSource); }}
            onsettled={() => (settled = activeObject?.id)}
          />
        {/if}
      {/key}
    {/if}
  </main>
  <p class="told" role="status">{told}</p>
  <!-- The panel is the element that scrolls, so it is the observer's root. The effect above adds its listeners. -->
  <Panel {slug} label="narrative" note={surface.selected} {steps} bind:el={asideEl} bind:hidden={panelHidden} {onhidden}>
    <!-- Before the title. What stands over it scrolls away at the first step, and takes the steps from under the finger. -->
    <div class="panes">
      <div class="choice" role="group" aria-label="Show sections or notes">
        <button type="button" aria-pressed={shownPane === "sections"} onclick={() => show("sections")}>Sections</button>
        <button type="button" aria-pressed={shownPane === "notes"} onclick={() => show("notes")}>Notes{#if activeNotes.length > 0}{" "}{activeNotes.length}{/if}</button>
      </div>
      {#if shownPane === "sections" && steps}
        <CanvasStepper {...steps} />
      {:else if shownPane === "notes" && surface.place}
        <CanvasStepper unit="note" {...surface.place} onstep={surface.step} />
      {/if}
    </div>
    <h1 dir="auto" use:arrive={arriving && initialSection === null}>{title}</h1>
    {#if shownPane === "sections"}
      <ol class="sections">
        {#each sections as s, i (s.id)}
          {@const object = objects.find((o) => o.id === s.objectId)}
          {@const item = multiObject ? (object?.label ?? "") : ""}
          {@const time = parseMediaFragment(s.start ?? "").time}
          <li bind:this={beatEls[i]} class:active={i === activeIndex}>
            <h2><button type="button" use:arrive={arriving && i === initialSection} aria-current={i === activeIndex ? "true" : undefined} onclick={() => goToSection(i)}><span class="number">{i + 1}</span> <bdi>{s.title}</bdi></button></h2>
            {#if (settled !== undefined || isAV || printing) && object && StoryPictureLazy.current}<StoryPictureLazy.current {slug} {object} start={s.start} {printing} />{/if}
            {#if item && !item.toLowerCase().includes(s.title.toLowerCase())}<p class="item" dir="auto">{item}</p>{/if}
            {#if time}<p class="item">{formatMoment(time)}</p>{/if}
            <div class="prose prose-body" dir="auto"><ProseCites text={s.prose ?? ""} /></div>
            {#if credits[i]}<p class="item-credit"><Credit rights={credits[i]} /></p>{/if}
          </li>
        {/each}
      </ol>
    {:else if activeObject}
      <div class="on">
        {#if multiObject}<p class="item" dir="auto">{activeObject.label}</p>{/if}
        {#if !isAV && activeNotes.length > 0}<MarksToggle {session} />{/if}
      </div>
      <NoteControls {session} {surface} {readings} {groups} objectId={activeObject.id} />
      {#if activeNotes.length === 0}<p class="none">{session.noneHere(activeObject.id) ?? "No notes on this item"}.</p>{/if}
      <NoteList {groups} {surface} {readings} item={activeObject} {now} onnotehover={(id) => (session.hoverNote = id)} />
    {/if}
    <section class="facts-row">
      <!-- The other facts are on the About page. -->
      <p class="credit-row"><Credit {rights} tone="paper" /></p>
    </section>
  </Panel>
</div>
{#if surface.lightbox}<NoteLightbox {...surface.lightbox} onclose={surface.closeLightbox} />{/if}

<style>
  .narrative { display: flex; height: 100%; min-height: 0; background: var(--surface-canvas); }
  main { position: relative; flex: 1 1 auto; min-width: 0; min-height: 0; background: var(--surface-canvas); }
  .missing { display: grid; place-items: center; height: 100%; margin: 0; padding: var(--space-6); box-sizing: border-box; text-align: center; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }

  h1 { margin: 0; padding: var(--space-4) 0 var(--space-1); font-family: var(--font-heading); word-spacing: 0.08em; font-size: 1.25rem; font-weight: 400; line-height: 1.3; overflow-wrap: anywhere; }
  /* Always in view: without it, whoever has read far down cannot reach the notes (Archie-1474). */
  .panes {
    position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 var(--space-2);
    min-height: 40px; margin: 0 calc(-1 * var(--panel-inset)); padding: 0 var(--panel-inset);
    background: var(--surface-paper); border-bottom: 1px solid var(--border-paper);
  }
  .choice { display: flex; gap: var(--space-4); }
  .choice button {
    min-height: 40px; padding: 0; border: none; border-bottom: 2px solid transparent; background: none; cursor: pointer; white-space: nowrap;
    font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary);
  }
  .choice button:hover { color: var(--ink-paper-primary); }
  .choice button[aria-pressed="true"] { border-bottom-color: var(--accent); color: var(--ink-paper-primary); font-weight: 600; }
  /* The system's colours make a transparent line visible, so every one would look chosen. */
  @media (forced-colors: active) {
    .choice button:not([aria-pressed="true"]) { border-bottom-color: Canvas; }
    .sections li:not(.active) { border-left-color: Canvas; }
  }

  .sections { list-style: none; margin: 0; padding: 0; }
  .sections li { margin: 0 calc(-1 * var(--panel-inset)); padding: var(--space-4) var(--panel-inset); border-left: 3px solid transparent; }
  .sections li.active { border-left-color: var(--accent); }
  h2 { margin: 0 0 var(--space-1); }
  h2 button { min-height: 28px; padding: 0; border: none; background: none; cursor: pointer; text-align: left; font-family: var(--font-heading); word-spacing: 0.08em; font-size: var(--text-lede); font-weight: 400; line-height: 1.35; color: inherit; }
  h2 button:hover { color: var(--accent-2-paper); }
  .number { font-weight: 400; font-variant-numeric: tabular-nums; color: var(--ink-paper-secondary); }
  .item { margin: 0 0 var(--space-1); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
  .on { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding-top: var(--space-1); }
  .on .item { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
  .prose { font-family: var(--font-reading); font-size: var(--text-note); line-height: 1.65; }
  .item-credit { margin: var(--space-2) 0 0; }
  .none { margin: var(--space-3) 0; font-family: var(--font-ui); color: var(--ink-paper-secondary); }
  .facts-row { padding-top: var(--space-4); border-top: 1px solid var(--border-paper); }
  .credit-row { margin: 0 0 var(--space-3); }

  /* Little height: the words come first. The bar above has the exhibit's name. */
  @container reader (max-height: 480px) {
    h1 { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); }
    .sections li { padding-block: var(--space-3); }
  }
  /* The open picture, then all the words under it. */
  @media print {
    .panes { display: none; }
    h2 { break-after: avoid; }
    .in-sections > main { position: absolute; height: 0; overflow: hidden; visibility: hidden; } /* it keeps its size, for the screen after this */
    .sections li.active { border-left-color: transparent; }
    .sections :global(figure ~ .item) { display: none; } /* the figure has the name and the time */
  }
</style>
