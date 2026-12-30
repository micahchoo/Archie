<script lang="ts">
  // Thin Svelte 5 shell over a mounted image (ADR-0002 / Q-2): everything a canvas needs to SHOW notes. Who
  // draws the marks is the `mount` prop, and there is one component for each answer: ReadCanvas.svelte (the
  // Viewer: DOM SVG) and Canvas.svelte (Studio: Annotorious, with the drawing on top). Import those, not this:
  // the split is what keeps the drawing engine out of the Viewer.
  // Binding LOGIC lives in createCanvasController + createDotLayer (headless-tested); this component only wires
  // the surface to $state and lifecycle callbacks.
  // NOT in the tsc/test gate (real OSD render = browser verification).
  import { onMount, onDestroy } from "svelte";
  import { rectCenter, type FrameOverlay, type MarkerStyle, type HeldBack, type PageGestures, type ReadSurface, type ScreenRect, type SmallPicture } from "@render/mount/read";
  import { dotsVisibleForBand, PIN_RADIUS, keptByHost, resolveTileSource, shownKeys, whyNotLoaded, type MarkerPin, type W3CAnnotation, type TileSourceDescriptor, type ZoomBand } from "@render/core";
  import Status from "./Status.svelte";
  import NoteMark from "./NoteMark.svelte";
  import { mapCredit } from "./map-credit.js";
  import { createCanvasController, createDotLayer, pinPlaces, type CanvasController, type DotLayer } from "./controller.js";

  let {
    mount,
    keepView,
    zoomOnSelect = false,
    locator = false,
    source,
    tileSource,
    small,
    annotations = [],
    selected = $bindable<string | null>(null),
    focus = null,
    rectIds,
    onmarkerrects,
    styleOf,
    frame,
    onzoom,
    onsettled,
    onpicture,
    dots,
    pageScroll = false,
  }: {
    /** Opens the media in the element and gives the surface that draws the notes. */
    mount: (el: HTMLElement, opts: { source: string; tileSource?: TileSourceDescriptor; locator?: boolean; small?: SmallPicture; page: PageGestures; onPicture: (arrived: boolean, again?: () => void) => void; onSmall: (here: boolean) => void; onLost: () => void; numberAt: (x: number, y: number) => string | null }) => Promise<ReadSurface>;
    /** True while a change of `selected` must not move the view. */
    keepView?: () => boolean;
    /** Reader UX: clicking a marker on the canvas zooms to it (controller option). */
    zoomOnSelect?: boolean;
    /** Worklist 1.1: show the locator mini-map (OSD navigator) — viewport-within-image. */
    locator?: boolean;
    source: string;
    /** A structured tile-source descriptor (geo-annotation extension) — when set, mounts a slippy-map
     *  basemap surface instead of the `source` image/IIIF string. */
    tileSource?: TileSourceDescriptor;
    /** A small copy of the picture that the browser probably has: it is in the picture's place until that is drawn.
     *  Not for a map. */
    small?: SmallPicture | undefined;
    annotations?: W3CAnnotation[];
    selected?: string | null;
    /** A region fragment to fit the viewport to, independent of selection — a narrative Section's camera
     *  target (ADR-0005). `xywh=...` fits the region; `t=...` no-ops on this spatial canvas. */
    focus?: string | null;
    /** Worklist 2.1 (marginalia): which markers to stream rects for (usually every listed note). */
    rectIds?: string[];
    /** Batched rect stream — ALL `rectIds` rects per viewport frame (rAF-throttled), the
     *  marginalia rail's input. Unresolvable ids map to null. */
    onmarkerrects?: (rects: Record<string, { left: number; top: number; right: number; bottom: number } | null>) => void;
    /** Per-marker style by annotation id — colours a marker by its Reading (ADR-0007). Undefined = default. */
    styleOf?: (id: string) => MarkerStyle | undefined;
    /** A canvas-wide coverage border framing the whole object (7e1f). null clears; undefined = leave as-is. */
    frame?: FrameOverlay | null;
    /** Live zoom-magnitude readout (Archie-93fd scale cue) — fired once the surface is ready and again
     *  on every viewport change, with the SAME raw ratio (current zoom / home zoom) that zoomBand
     *  (@render/core) bands.
     *  The host formats it with `zoomLabel` (@render/core) and renders its own chrome — this
     *  component stays free of app-specific chrome placement (studio's a9fc "nothing floats over the
     *  artefact" vs. the viewer's canvas-corner overlays are contradictory idioms; see App.svelte /
     *  Reader.svelte for where each surface actually renders the cue). */
    onzoom?: (ratio: number) => void;
    /** The picture has arrived or has failed, for a host that waits for it. Can be called more than once. */
    onsettled?: (() => void) | undefined;
    /** Whether there is a picture to see, the small copy included. A host that draws over the picture must not draw over what the canvas says
     *  in its place. */
    onpicture?: (here: boolean) => void;
    /** LOD reading aid (Archie-c1d9): a location dot per note. At the FAR band a small dot is drawn at
     *  each marker's on-screen centre (a region outline is near-invisible at fit-width); the dots hide in
     *  mid/near where the real marks carry the signal. The SAME set is plotted inside the OSD navigator
     *  (locator) as note-position dots. `colour` = the note's Reading hue; `label` = its accessible name
     *  (the note's prose snippet). Undefined/empty = no dot layer. Clicking a dot selects (bind:selected).
     *  With a `pin`, the note has its number at its mark instead, at every zoom. */
    dots?: { id: string; colour: string; label: string; pin?: MarkerPin | undefined }[];
    /** The wheel and one finger move the page around the picture, and a line says how to move the picture. Only the
     *  read-only mount knows this. */
    pageScroll?: boolean;
  } = $props();

  let heldBack = $state<HeldBack>("wheel");
  let hinting = $state(false);
  let hintEnds: ReturnType<typeof setTimeout> | undefined;
  function hint(by: HeldBack) {
    heldBack = by;
    hinting = true;
    clearTimeout(hintEnds);
    hintEnds = setTimeout(() => { hinting = false; }, 1500);
  }

  // Batched stream for the marginalia column (worklist 2.1) — rAF-throttled so a pan emits at most
  // one batched read per frame regardless of how often OSD fires update-viewport.
  let rectsRaf = 0;
  function emitRects() {
    if (!surface || !onmarkerrects || !rectIds || rectsRaf) return;
    rectsRaf = requestAnimationFrame(() => {
      rectsRaf = 0;
      if (surface && onmarkerrects && rectIds) onmarkerrects(surface.markerScreenRects(rectIds));
    });
  }
  // Scale cue (Archie-93fd) — OSD re-derives the ratio itself (getZoomRatio), so this just re-reads,
  // same shape as emitRects. Not rAF-throttled: it's a single division, and the host only ever renders
  // the ROUNDED text (formatZoomRatio), so an extra call between two identical-looking frames is free.
  function emitZoom() {
    if (surface && onzoom) onzoom(surface.getZoomRatio());
  }

  // Far-band dots (Archie-c1d9): createDotLayer (controller.ts) solves them; only the rendered $state lives here.
  //
  // These dots ARE the marker-level a11y contract now (Archie-3e12): each is a real, positioned,
  // clickable <button> carrying the note's aria-label (its prose snippet) but tabindex="-1" — OUT of
  // the tab order. Annotorious 3 paints marks to WebGL, so there a mark has no node of its own to label. The
  // INDEX (note cards / section beats) remains the PRIMARY keyboard surface — dots are a mouse
  // hit-target + a screen-reader label at fit-width, not a tab maze through off-screen marks.
  let dotBand = $state<ZoomBand>("far");
  let dotRects = $state<Record<string, ScreenRect | null>>({});
  let dotOrigin = $state.raw({ left: 0, top: 0 }); // of the canvas, in the same coordinates as `dotRects`
  const pinAt = $derived(pinPlaces(dots ?? [], dotRects, dotOrigin, selected));
  let dotLayer: DotLayer | undefined;
  let offDots: (() => void) | undefined;
  // Navigator note-dots (Archie-c1d9): plotted inside the OSD navigator by the mount (setNavigatorDots),
  // which owns that DOM. Only the id+colour cross the seam; the mount resolves each note's image-space
  // position and maps it into navigator px. No-op when the locator is off.
  function syncNavDots() {
    if (surface) surface.setNavigatorDots(dots && locator ? dots.map((d) => ({ id: d.id, colour: d.colour })) : []);
  }

  const ZOOM_KEY = shownKeys("⌘") === "⌘" ? "press ⌘" : "hold Ctrl";

  let sheet: HTMLDivElement;
  /** The browser lays the page out again for paper. The camera and the marks were counted for the size on the screen, so
   *  on paper all of it is that size still, drawn smaller. */
  function holdSize() {
    // `@property` below is for a page. In <archie-viewer> the browser reads it nowhere, so it is said here.
    for (const name of ["--paper-w", "--paper-h"]) try { CSS.registerProperty({ name, syntax: "<length>", inherits: false, initialValue: "1px" }); } catch { /* it is there already */ }
    const { width, height } = sheet.getBoundingClientRect();
    if (!width || !height) return;
    sheet.parentElement!.style.setProperty("--screen-w", String(width));
    sheet.parentElement!.style.setProperty("--screen-h", String(height));
  }

  let el: HTMLDivElement;
  let surface: ReadSurface | undefined;
  /** What is on screen now, as an `xywh=...` for `focus`. Null when that is the whole media. */
  export const viewRegion = (): string | null => surface?.viewRegion() ?? null;
  /** One step nearer, or back. */
  export const zoomIn = (): void => surface?.zoomIn();
  export const zoomOut = (): void => surface?.zoomOut();
  let controller: CanvasController | undefined;
  let offViewport: (() => void) | undefined; // unsubscribe from OSD pan/zoom (marginalia rects, zoom cue, dots)
  // Set in onDestroy. The mount is async, so a {#key canvasId} remount can unmount THIS instance before
  // the mount resolves — at which point `controller` (the normal teardown, controller.destroy() →
  // surface.destroy()) is still undefined, so onDestroy's controller?.destroy() no-ops and the
  // eventually-resolved surface (its OSD viewer AND any native-fetched image blob) would orphan. The
  // onMount continuation checks this flag and tears the surface down itself.
  let destroyed = false;
  let status = $state<"loading" | "ready" | "error">("loading");
  // An open viewer is blank until the first part of the picture is here.
  let picture = $state<"waiting" | "here" | "failed">("waiting");
  let smallHere = $state(false);
  const seen = $derived(status === "ready" && (smallHere || picture === "here"));
  $effect(() => onpicture?.(seen));
  const what = $derived(tileSource ? "map" : "image");
  const credit = $derived(mapCredit(tileSource));
  let failure = $state("");
  async function sayWhy() {
    const known = whyNotLoaded(what, source, "img-src", "connect-src");
    failure = known ?? `This ${what} couldn’t be loaded. The file may be missing, or the site that holds it may not answer.`;
    if (known || tileSource) return;
    const of = resolveTileSource(source); // the viewer reads the picture, so its site has to let it (`crossOriginPolicy`)
    failure = await keptByHost(what, of.kind === "iiif" ? of.infoUrl : source) ?? failure;
  }

  let askAgain: (() => void) | undefined; // for the parts of a view that somebody went to: the view stays
  function tryAgain() {
    if (!askAgain) return open();
    picture = "waiting";
    askAgain();
  }
  // The browser's word for a network proves nothing (HTML, 8.9.1.4), so it only starts an attempt.
  const onOnline = () => { if (status === "error" || picture === "failed") void tryAgain(); };

  onMount(open);
  async function open() {
    close(); // "Try again" can follow a viewer that did open
    status = "loading";
    picture = "waiting";
    askAgain = undefined;
    smallHere = false;
    try {
      surface = await mount(el, { source, ...(tileSource ? { tileSource } : {}), ...(locator ? { locator } : {}), ...(small ? { small } : {}),
        page: { shared: () => pageScroll, onHeldBack: hint },
        onPicture: (arrived, again) => { askAgain = again; if (!arrived) sayWhy(); picture = arrived ? "here" : "failed"; onsettled?.(); },
        onSmall: (here) => { smallHere = here; if (!here) place(); },
        numberAt: (x, y) => [...pinAt].findLast(([, at]) => Math.hypot(at.x - (x - dotOrigin.left), at.y - (y - dotOrigin.top)) <= PIN_RADIUS)?.[0] ?? null,
        // Not at once: the viewer is still at work when it tells this, and `close` destroys it.
        onLost: () => setTimeout(() => { if (surface !== undefined && surface === opened) { close(); fail(); } }),
      });
      const opened = surface;
      if (destroyed) { surface.destroy(); surface = undefined; return; } // unmounted mid-mount (remount race) — tear down here; onDestroy's controller was still undefined
      if (styleOf) surface.setStyle(styleOf);
      controller = createCanvasController(surface, { zoomOnSurfaceSelect: zoomOnSelect });
      controller.onSelectChange((id) => {
        selected = id;
      });
      // Far-band dot solver: solved frames (band + rects) flow into the template's $state.
      dotLayer = createDotLayer(surface, () => dots);
      offDots = dotLayer.onSolve(({ band, rects }) => { dotBand = band; dotRects = rects; dotOrigin = el.getBoundingClientRect(); });
      place();
      // Re-read everything that depends on the viewport as it moves: marginalia rects, zoom cue, far-band dots.
      offViewport = surface.onViewportChange(() => { emitRects(); emitZoom(); dotLayer?.requestSolve(); });
      emitRects();
      emitZoom();
      syncNavDots();
      dotLayer.requestSolve();
      status = "ready";
    } catch (e) {
      if (destroyed) return; // the visitor left while it opened, and that took its file away: nothing failed
      console.error("Archie: the canvas could not open —", e);
      fail();
    }
  }
  function fail() {
    sayWhy();
    status = "error";
    onsettled?.();
  }
  /** Put on the picture what lies on it, and the camera where it belongs. */
  function place() {
    if (!surface || !controller) return;
    surface.setAnnotations(annotations);
    if (frame !== undefined) surface.setFrame(frame);
    if (selected !== null) controller.select(selected);
    // Mount-gap catch-up for the focus region (a narrative Section.start, ADR-0005): the focus
    // $effect below only fires on focus CHANGES, but a REMOUNT (switching objects via {#key canvasId}) sets
    // `focus` BEFORE this async mount resolves — surface was undefined when the effect first ran, and it
    // is not reactive, so it never re-fires. Fit it once here, or a cross-object navigate (studio's
    // narrative card → another object, and the viewer's cross-object section) never frames its region.
    if (focus) surface.fitRegion(focus);
  }

  // Read the reactive props FIRST, before any `surface?.`/`if (surface)` guard — otherwise the
  // optional-chain short-circuits on the (async) initially-undefined surface and the effect never
  // subscribes to the prop, so it never re-runs when the prop changes (Svelte 5 dep-tracking gotcha).
  $effect(() => { const a = annotations; if (surface) { surface.setAnnotations(a); } });
  $effect(() => { void rectIds; void annotations; if (surface) emitRects(); });
  // Far-band dots ride the marker rect stream; re-solve when the dot set or annotations change.
  $effect(() => { void dots; void annotations; if (surface) dotLayer?.requestSolve(); });
  // Navigator note-dots: re-sync when the dot set (or locator) changes — the mount reconciles the DOM.
  $effect(() => { void dots; void locator; if (surface) syncNavDots(); });
  $effect(() => { const sf = styleOf; if (surface) surface.setStyle(sf); });
  // Coverage border (7e1f) — read `frame` first (dep-tracking gotcha); undefined = leave as-is, null clears.
  $effect(() => { const fr = frame; if (surface && fr !== undefined) surface.setFrame(fr); });
  $effect(() => { const s = selected; if (controller && s !== controller.selected) controller.select(s, { fit: !keepView?.() }); });
  // A Section's camera target (not an annotation) → fit the region. Read `focus` first (dep-tracking gotcha).
  $effect(() => { const f = focus; if (f && surface) surface.fitRegion(f); });

  function close() {
    if (rectsRaf) cancelAnimationFrame(rectsRaf);
    rectsRaf = 0;
    offDots?.(); dotLayer?.destroy(); offViewport?.(); controller?.destroy();
    offDots = dotLayer = offViewport = controller = surface = undefined;
  }
  onDestroy(() => { destroyed = true; clearTimeout(hintEnds); close(); });
</script>

<svelte:window onbeforeprint={holdSize} ononline={onOnline} />

<div class="archie-canvas-wrap">
<div class="sheet" bind:this={sheet}>
  <div bind:this={el} class="archie-canvas" class:page-scroll={pageScroll}></div>
  <!-- LOD far-band dots (Archie-c1d9): a location dot per note at fit-width, hidden in mid/near.
       Each dot is placed by itself at the marker's centre (from
       markerScreenRects), so there is NO covering layer to intercept
       pointer events between dots. Real, clickable, aria-labelled buttons — the marker-level a11y home. -->
  {#if dots && dots.length > 0 && status === "ready"}
    {@const far = dotsVisibleForBand(dotBand)}
    {#each dots as d (d.id)}
      {@const r = dotRects[d.id]}
      {@const at = pinAt.get(d.id)}
      {#if d.pin && at}
        <button type="button" class="marker-pin" style={`left:${at.x}px;top:${at.y}px`} aria-label={d.label} tabindex="-1" onclick={() => (selected = d.id)}>
          <NoteMark look={{ colour: d.colour, shape: d.pin.shape }} text={d.pin.text} />
        </button>
      {:else if r && far && !d.pin}
        {@const c = rectCenter(r)}
        <button
          type="button"
          class="marker-dot"
          style={`left:${c.x - dotOrigin.left}px;top:${c.y - dotOrigin.top}px;--dot-colour:${d.colour}`}
          aria-label={d.label}
          tabindex="-1"
          onclick={() => (selected = d.id)}
        ></button>
      {/if}
    {/each}
  {/if}
  {#if pageScroll}
    <!-- Not for a screen reader: whoever does not see the picture does not move it with a wheel or a finger. -->
    <div class="gesture-hint" class:shown={hinting} aria-hidden="true"><p>{heldBack === "touch" ? `Use two fingers to move the ${tileSource ? "map" : "picture"}` : `To zoom, ${ZOOM_KEY} and scroll`}</p></div>
  {/if}
  {#if credit.length > 0 && status !== "error"}
    <!-- Every map of every page is drawn here, and its licence asks for this on it, always and without a click. At the
         left: the small map has the right corner. -->
    <p class="map-credit" dir="auto">{#each credit as { text, href }, i (i)}{#if href}<a class="text-link" {href} target="_blank" rel="noopener noreferrer">{text}</a>{:else}{text}{/if}{/each}</p>
  {/if}
  {#if status === "error"}
    <div class="overlay"><Status error text={failure} action={{ label: "Try again", run: tryAgain }} /></div>
  {:else if picture === "waiting"}
    <!-- Once the viewer is open the notes can be used, so this takes no clicks. With the small copy in view it is a
         note in the corner: the same words in the same element, so a screen reader hears nothing new. -->
    <div class="overlay" class:through={status === "ready"} class:quiet={smallHere}><Status text={`Loading the ${what}…`} /></div>
  {:else if picture === "failed"}
    <!-- The canvas stays: its notes still work, and a part can still arrive at another zoom. -->
    <div class="above"><Status error strip text={failure} action={{ label: "Try again", run: tryAgain }} /></div>
  {/if}
</div>
</div>

<style>
  .archie-canvas-wrap { position: relative; width: 100%; height: 100%; }
  .sheet { width: 100%; height: 100%; }
  .archie-canvas { width: 100%; height: 100%; }
  /* OpenSeadragon writes `none` on both, and the browser takes what all of them allow. */
  .archie-canvas.page-scroll :global(:is(.openseadragon-container, .openseadragon-canvas)) { touch-action: pan-x pan-y !important; }
  .archie-canvas.page-scroll :global(.navigator *) { touch-action: none !important; }
  .gesture-hint {
    position: absolute; inset: 0; z-index: 36; display: grid; place-items: center; padding: var(--space-4); pointer-events: none;
    opacity: 0; transition: opacity 400ms ease; background: color-mix(in srgb, var(--surface-canvas) 45%, transparent);
  }
  .gesture-hint.shown { opacity: 1; transition-duration: 120ms; }
  .gesture-hint p {
    margin: 0; padding: var(--space-2) var(--space-4); border-radius: var(--radius); text-align: center;
    font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4; color: var(--ink-canvas-primary); background: var(--surface-canvas-raised);
  }
  @media (prefers-reduced-motion: reduce) { .gesture-hint { transition: none; } }
  @media print { .gesture-hint { display: none; } }
  /* LOD far-band dot (Archie-c1d9): a small, quiet location mark — filled with the note's Reading hue,
     a hairline ring for contrast on any tile, centred on its marker. Positioned in the canvas and not
     `fixed`, which would count from any parent that is a container; only the dot itself is a pointer target (no covering layer). No label. */
  .marker-dot {
    position: absolute;
    width: 9px; height: 9px; padding: 0;
    transform: translate(-50%, -50%);
    border-radius: 50%;
    background: var(--dot-colour, #3a8c5d);
    border: 1px solid rgba(0, 0, 0, 0.55);
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.35);
    cursor: pointer;
    z-index: 35; /* above canvas overlays (25/30), below the studio modal scrim band (40) — review nit */
    opacity: 0.9;
    transition: transform 120ms ease, opacity 120ms ease;
  }
  .marker-pin { position: absolute; z-index: 35; display: grid; place-items: center; width: 28px; height: 29px; padding: 0; transform: translate(-50%, -50%); background: none; border: none; cursor: pointer; }
  .marker-pin:focus-visible { outline: 2px solid var(--accent, #d98a2b); }
  .marker-dot:hover { opacity: 1; transform: translate(-50%, -50%) scale(1.25); }
  .marker-dot:focus-visible { outline: 2px solid var(--accent, #d98a2b); outline-offset: 2px; }
  @media (prefers-reduced-motion: reduce) { .marker-dot { transition: none; } }
  /* Its own plate, and not a veil: the map under it can be of any colour. Above the picture, below the marks. */
  .map-credit {
    position: absolute; left: 0; bottom: 0; z-index: 25; box-sizing: border-box; max-width: 80%; margin: 0; padding: 2px var(--space-2);
    font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.4; overflow-wrap: anywhere;
    color: var(--ink-canvas-primary); background: var(--surface-canvas-raised);
  }
  .overlay { position: absolute; inset: 0; }
  .through { pointer-events: none; }
  /* Not for a picture that is here in a moment: that would be a flash. */
  .quiet { inset: auto auto var(--space-3) var(--space-3); animation: appear 200ms 400ms both; }
  .quiet :global(.status) { height: auto; padding: var(--space-1) var(--space-3); border-radius: 999px; font-size: var(--text-note); }
  @keyframes appear { from { opacity: 0; } }
  .above { position: absolute; inset: 0 0 auto; }
  @media print {
    .archie-canvas-wrap { container-type: size; overflow: hidden; }
    /* As `object-fit: contain`. The tangent of an arctangent is how CSS divides a length by a length. */
    .sheet {
      --paper-w: 100cqw; --paper-h: 100cqh; --w: calc(var(--screen-w) * 1px); --h: calc(var(--screen-h) * 1px);
      --smaller: min(tan(atan2(var(--paper-w), var(--w, var(--paper-w)))), tan(atan2(var(--paper-h), var(--h, var(--paper-h)))));
      position: absolute; left: 0; top: 0; width: var(--w, 100%); height: var(--h, 100%); transform-origin: 0 0;
      transform: translateX(calc((100cqw - var(--w, 100cqw) * var(--smaller)) / 2)) scale(var(--smaller));
    }
  }
  /* Firefox divides only lengths that are counted in one unit, and a property with a type is counted in px. */
  @property --paper-w { syntax: "<length>"; inherits: false; initial-value: 1px; }
  @property --paper-h { syntax: "<length>"; inherits: false; initial-value: 1px; }
</style>
