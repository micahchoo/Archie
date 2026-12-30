<script lang="ts">
  // A picture or a map, with the notes on it in the panel beside it. Read-only: it shows the published form
  // (toHeadsPage) as any consumer would. ExhibitView says which item, and which notes.
  import Canvas from "@render/svelte/ReadCanvas.svelte";
  import Status from "@render/svelte/Status.svelte";
  import type { FrameOverlay, MarkerStyle } from "@render/svelte";
  import { commentOfAnnotation, arrivalPulseIntensity, withArrivalPulse, withXywhHead, withZoomBand, zoomBand, type AObject, type MarkerStyleSpec, type Reading, type RightsFields, type W3CAnnotation } from "@render/core";
  import { focusedIn } from "../lib/focus.js";
  import { noteGroups, opensTogether } from "../note-list.js";
  import { createNoteSurface } from "../note-surface.svelte.js";
  import { useReader } from "../reader.svelte.js";
  import type { ReadingSession } from "../reading-session.svelte.js";
  import { isRemoteSource } from "../resource-policy.js";
  import { notInFile } from "../status-copy.js";
  import type { Steps } from "./CanvasStepper.svelte";
  import MarksToggle from "./MarksToggle.svelte";
  import ItemFacts from "./ItemFacts.svelte";
  import NoteControls from "./NoteControls.svelte";
  import NoteLightbox from "./NoteLightbox.svelte";
  import NoteList from "./NoteList.svelte";
  import Panel, { type HiddenPanel } from "./Panel.svelte";
  import PanelHead from "./PanelHead.svelte";

  let { slug, object, canvasId, annotations, session, readings = [], rights, items, arriving = false, initialSelected = null, initialRegion = null, onlocus, onsettled, onup, onopenfinder, onzoom, onhidden }: {
    slug: string;
    object: AObject;
    canvasId: string;
    annotations: W3CAnnotation[];
    /** The exhibit's reading state: which notes are shown, and how their marks look. */
    session: ReadingSession;
    readings?: Reading[];
    /** The item's own credit, licence and facts. */
    rights?: RightsFields | undefined;
    /** Where the item is among its siblings. Null: it has none. */
    items?: Steps | null;
    /** Opened from a page that is gone: see PanelHead. */
    arriving?: boolean;
    /** The note that a link or the finder leads to. A later value is a new arrival. */
    initialSelected?: string | null;
    /** The part of the picture in a note's link (`?xywh=`). The camera frames it and not the note's whole mark. */
    initialRegion?: string | null;
    /** What is open here, for the address: the note's published id. */
    onlocus?: (l: { noteId: string | null; xywh: string | null }) => void;
    /** The picture has opened, or has failed: what waits for it can go on. Can be called more than once. */
    onsettled?: (() => void) | undefined;
    /** Out of the item. Omitted for a single one. */
    onup?: (() => void) | undefined;
    /** A tag was clicked: search for it. */
    onopenfinder?: (tag: string) => void;
    onzoom?: (ratio: number, onMap: boolean) => void;
    onhidden?: (panel: HiddenPanel | null) => void;
  } = $props();
  const reader = useReader();

  const groups = $derived(noteGroups(annotations, readings, session.chosen));
  // svelte-ignore state_referenced_locally -- the first note; the effect with `prevInitialSelected` takes later ones
  const surface = createNoteSurface({
    annotations: () => annotations,
    listed: () => opensTogether(groups),
    textOf: commentOfAnnotation,
    eyebrow: () => object.label,
    get onopenfinder() { return onopenfinder; },
    initialSelected,
  });
  // Open stays open from item to item: to compare one field across items is the reason to open it.
  let factsOpen = $state(false);
  let zoomRatio = $state(1);

  // A link's part of the picture belongs to its own note only.
  $effect(() => {
    onlocus?.({ noteId: surface.selected, xywh: surface.selected !== null && surface.selected === initialSelected ? initialRegion : null });
  });

  // Deep-link sub-region (4.2): the camera target fragment for Canvas's `focus`. The route gives the raw
  // xywh VALUE (no `xywh=` prefix); fitRegion's parser needs the prefixed form, so add it when absent. A
  // `percent:` value parses to null in fitRegion → a safe no-op (the note's own bounds then drive the
  // camera), so an unsupported region never breaks the landing. null = no region cite.
  const focusRegion = $derived(initialRegion ? withXywhHead(initialRegion) : null);

  // Worklist 1.3 (arrival moment): on first paint — and again when the carousel lands on another
  // object — the marks briefly emphasize, then settle to their quiet resting weight. Answers "where
  // do I start, what's here?" and gives touch readers (no hover-discovery) a way in.
  //
  // Archie-a6fb: it goes through the SAME style channel the reading colours ride, not through CSS: a decaying pulse intensity (arrivalPulseIntensity) drives withArrivalPulse over the base styleOf,
  // re-minting the styleOf identity each frame so Canvas re-applies it (setStyle) and the sweep shows.
  let pulseIntensity = $state(0);
  let pulseRaf = 0;
  // Respect prefers-reduced-motion: no sweep, marks sit at their resting weight.
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  function pulseMarks() {
    if (reduceMotion) return;
    cancelAnimationFrame(pulseRaf);
    const start = performance.now();
    pulseIntensity = 1; // peak now, so the reveal lands on the same frame as arrival
    const step = () => {
      const k = arrivalPulseIntensity(performance.now() - start);
      pulseIntensity = k;
      pulseRaf = k > 0 ? requestAnimationFrame(step) : 0;
    };
    pulseRaf = requestAnimationFrame(step);
  }
  $effect(() => () => cancelAnimationFrame(pulseRaf)); // teardown on destroy

  // The pulse must start when the MARKS ARE ACTUALLY PAINTED, not when this island mounts: the OSD
  // surface resolves only after the (often remote IIIF) image `open` completes, which for the seed's
  // Yale folios routinely outlasts the ~1.4s pulse — firing at mount would decay the whole sweep
  // before setStyle can ever apply it (the reveal would be invisible on exactly the app's primary
  // content). So each object landing ARMS the pulse, and Canvas's `onpicture` — there is a picture to
  // see, small or not, with the marks on it — DISARMS it and starts the sweep.
  let armArrival = false;
  function onCanvasZoom(r: number) {
    zoomRatio = r;
    onzoom?.(r, !!object.tileSource);
  }

  // Scale-aware weight (Archie-c1d9 inherited decision): the coarse zoom band, memoized BY VALUE so it
  // only re-mints the styleOf identity when the band actually crosses far↔mid↔near (not every zoom
  // frame) — same shape as studio's zoomBandNow.
  const band = $derived(zoomBand(zoomRatio));
  // Wrap the session's style with the scale-aware weight AND the transient arrival
  // emphasis — one style channel, layered: withZoomBand is the RESTING modulation (far → heavier stroke
  // for presence at fit-width, near → recede), withArrivalPulse the transient on top. The pulse
  // makes the line heavier and leaves the fill as it was: the picture is never tinted. At rest (intensity
  // 0, mid band) it returns the base styleOf UNCHANGED so the identity stays stable between arrivals.
  const pulsedStyleOf = $derived.by<(id: string) => MarkerStyle | undefined>(() => {
    const base = session.readingStyleOf(object.id);
    const k = pulseIntensity;
    const b = band;
    if (k <= 0 && b === "mid") return base; // no modulation active — keep the stable identity
    return (id: string) => {
      const s = base(id);
      if (!s) return s;
      const scaled = withZoomBand(s as MarkerStyleSpec, b);
      return k > 0 ? { ...withArrivalPulse(scaled, k), fillOpacity: scaled.fillOpacity } : scaled;
    };
  });

  // Reset selection when the object ACTUALLY changes (grid → different object) — but not on the
  // first run, so a deep-link's initialSelected survives mount.
  let prevCanvas: string | undefined;
  $effect(() => {
    const c = canvasId;
    if (prevCanvas !== undefined && prevCanvas !== c) surface.reset();
    prevCanvas = c;
    armArrival = true; // every landing (first paint or carousel switch) arms the reveal; the
                       // canvas-ready onzoom below fires it once marks are actually on screen
  });

  // Re-selection seam (A0): when ExhibitView's arriveAtNote re-fires on an ALREADY-mounted Reader
  // (search jump Q-4, keyboard index Q-5), `initialSelected` changes to a new note — `selected` was
  // only seeded once at $state init, so without this the re-selection did nothing. Track the previous
  // value and adopt a new non-null target; `selected` is bound into Canvas (zoomOnSelect), so the
  // camera fits the new mark just as it does on a marker click. Null clears (e.g. arrival dismissed)
  // are NOT forced here — the object-change effect owns clearing, so this only drives positive jumps.
  // svelte-ignore state_referenced_locally -- deliberately the initial value: this is the previous-value
  // tracker the $effect below compares against; seeding it reactively would defeat the comparison.
  let prevInitialSelected: string | null = initialSelected;
  $effect(() => {
    const next = initialSelected;
    // membership guard (review): only adopt a target that exists in THIS object's notes — defends a
    // stale initialSelected on a manual carousel switch, and keeps the cross-object jump correct
    // regardless of effect order (object-change clears, this re-selects the now-present note).
    if (next !== null && next !== prevInitialSelected && annotations.some((a) => a.id === next)) surface.selected = next;
    prevInitialSelected = next;
  });

  // 7e1f: the canvas-wide frame overlay — its corners activate (select) the framed note, reusing the
  // same `selected` path a marker click uses. The framed mark's own overlay rect is suppressed below
  // (filtered out of the canvas annotations) so the whole-object border isn't double-drawn.
  // V46 (Archie-52a0): the frame SURVIVES Hide-all, deliberately. It is the canvas's only named tab
  // stop ("View whole object", frame-overlay.ts) — hiding it left a keyboard reader with no way onto
  // the canvas at all. Declutter means "hide the REGION marks", not "remove the keyboard
  // infrastructure"; the dashed border is a hairline and costs the decluttered view almost nothing.
  const frame = $derived(session.frameFor(object.id, object.width, object.height));
  const canvasFrame = $derived<FrameOverlay | null>(
    frame ? { colour: frame.colour, note: frame.markId, onActivate: () => (surface.selected = frame.markId) } : null,
  );
  // The notes list + detail (`current`) keep the FULL array — only the canvas drops the framed rect.
  // Hide-all: the canvas shows ONLY the selected note's mark (or nothing), decluttering the basemap
  // while a list pick still reveals its single pin (the camera fit then centres it).
  const canvasAnnotations = $derived.by(() => {
    if (session.notesHidden) { const sel = annotations.find((a) => a.id === surface.selected); return sel ? [sel] : []; }
    return frame ? annotations.filter((a) => a.id !== frame.markId) : annotations;
  });

  // V26/V25 (Archie-3d55) — an Escape LADDER. OpenSeadragon has the arrow keys, to pan the picture.
  // The rungs, innermost first. Each step is the smallest one that changes something, so a reader
  // holding Escape walks out rather than teleporting:
  //   1. a note is open           → close it
  //   2. focus is inside the canvas → leave the canvas (V25's other half: arrows are OSD's while
  //      focus is there, and the reader had no announced way to take them back)
  //   3. otherwise                → up a level, to the exhibit
  function onkey(e: KeyboardEvent) {
    if (surface.lightbox) return; // it has its own Escape
    if (e.key !== "Escape") return;
    if (surface.selected !== null) { surface.close(); e.preventDefault(); return; }
    const active = mainEl && focusedIn(mainEl);
    if (active?.closest(".openseadragon-container")) {
      // Hand focus back to the reader's own frame rather than to <body>: blurring to nothing is how
      // a keyboard reader loses their place entirely.
      mainEl?.focus({ preventScroll: true });
      e.preventDefault();
      return;
    }
    if (onup) { onup(); e.preventDefault(); }
  }

  // Escape's landing place (V25) — the canvas frame itself, so a keyboard reader leaving OSD does not
  // blur to <body>.
  let mainEl = $state<HTMLElement | undefined>(undefined);
  let canvas = $state<Canvas>();
  /** For the − and + in the bar above. */
  export const zoomIn = (): void => canvas?.zoomIn();
  export const zoomOut = (): void => canvas?.zoomOut();
</script>

<svelte:window onkeydown={reader.keys(onkey)} />

{#snippet marks()}<MarksToggle {session} />{/snippet}

<div class="reader" class:stacked={reader.stacked}>
  <!-- Escape leaves the canvas for this element, so it takes focus but is no tab stop (V25). -->
  <main bind:this={mainEl} tabindex="-1">
    <!-- The viewer opens its picture once, so another item needs a new one. -->
    {#key canvasId}
      {#if reader.resources.offline && isRemoteSource(object)}<Status text={notInFile(object.tileSource ? "map" : "image")} />{:else}<Canvas bind:this={canvas} source={object.source} tileSource={object.tileSource} small={reader.thumbWidths.small(slug, object)} annotations={canvasAnnotations} styleOf={pulsedStyleOf} frame={canvasFrame} focus={focusRegion} zoomOnSelect locator pageScroll={reader.pageScroll} bind:selected={surface.selected} onzoom={onCanvasZoom} {onsettled} onpicture={(here) => { if (here && armArrival) { armArrival = false; pulseMarks(); } }} />{/if}
    {/key}
  </main>
  <Panel {slug} label="notes" note={surface.selected} steps={items} {onhidden}>
    <PanelHead title={object.label} {items} {surface} notes={annotations.length} elsewhere={session.noneHere(object.id)} {arriving} marks={annotations.length > 0 ? marks : undefined}>
      {#snippet controls()}<NoteControls {session} {surface} {readings} {groups} objectId={object.id} />{/snippet}
    </PanelHead>
    <NoteList {groups} {surface} {readings} item={object} onnotehover={(id) => (session.hoverNote = id)} />
    <!-- Keyed as the canvas is: a long value opened on one item must not be open on the next. -->
    {#key canvasId}
      <ItemFacts what={object.tileSource?.kind === "xyz" ? "map" : "image"} summary={object.summary} {rights} bind:open={factsOpen} />
    {/key}
  </Panel>
</div>
{#if surface.lightbox}<NoteLightbox {...surface.lightbox} onclose={surface.closeLightbox} />{/if}

<style>
  .reader { display: flex; height: 100%; min-height: 0; background: var(--surface-canvas); }
  main { position: relative; flex: 1 1 auto; min-width: 0; min-height: 0; background: var(--surface-canvas); }
</style>
