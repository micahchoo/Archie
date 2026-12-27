// createReadOnlyMount — the READ-ONLY OSD mount (ADR-0019: read-only, NO Annotorious/PixiJS, NO
// unsafe-eval). It KEEPS OpenSeadragon (deep-zoom tiles) but does NOT import/call createOSDAnnotator,
// so @annotorious/* + pixi are ABSENT from this module's import graph (the keystone premise; P0-10
// proves it statically). The annotator's per-shape rendering + hit-test is replaced by the DOM-SVG
// `createReadOnlyOverlay` (read-overlay.ts). fitBounds routes through the SAME pure dispatchFitBounds
// oracle createMount uses (the gate-pinned rect+polygon→bbox path) — NOT a new fit computation.
//
// Phase 6: OSD construction + the open-await now come from the ONE shared openOsdViewer (osd-open.ts)
// — parity with createMount by construction. This module keeps only its two differentiators: the
// `drawer: "canvas"` choice and the decode-cap guard on open (guardOpenedImageSource, threaded as the
// open hook). The overlay-wiring stays factored into the PURE `wireReadOnlySurface(viewport, overlay,
// getAnnotations)` seam the test drives without a live OSD (mirrors how gate.test.ts mocks the
// viewport, not OSD).

import { resolveTileSource, selectorOf, wholeObjectFlagOf } from "@render/core";
import type { TileSourceDescriptor, W3CAnnotation, AnnotationLike, W3CSelector } from "@render/core";
import { dispatchFitBounds, applyFitBounds, openedContentSize, type ContentSize, type ViewportLike } from "./fitbounds.js";
import { openOsdViewer } from "./osd-open.js";
import { createReadOnlyOverlay, type LabelFor, type StyleFor } from "./read-overlay.js";
import { createFrameOverlay } from "./frame-overlay.js";
import { createSelectionHalo } from "./selection-halo.js";
import type { OverlayViewerLike } from "./overlay-core.js";
import type { SelectionId } from "./surface.js";
import { guardImageDimensions, MAX_DECODE_DIM, type ImageGuardResult } from "./image-cap.js";

/**
 * The read-only subset of MountSurface: load/select annotations, fit a region, subscribe to selection,
 * tear down. NO setDrawingEnabled/onCreate/onUpdate/onDelete/draw-tools (ADR-0019: editing stays in Studio).
 */
export interface ReadOnlyMountSurface {
 /** Load (replace) the WADM annotations rendered on the surface. */
 setAnnotations(annotations: W3CAnnotation[]): void;
 /** Programmatically select a target (visual state), or clear with null. */
 setSelected(id: SelectionId | null): void;
 /** Zoom/pan so the target's region fills the viewport (handles polygon→bbox via the shared oracle). */
 fitBounds(id: SelectionId): void;
 /** Zoom/pan to an arbitrary REGION fragment that is NOT an annotation — a Section's camera target
  *  (ADR-0005 `Section.start`) or an explicit `?xywh` cite (Archie-69a7). `xywh=...` fits the region;
  *  a temporal `t=...` no-ops here (a spatial canvas can't fit time — same contract as the editor
  *  MountSurface.fitRegion, surface.ts). */
 fitRegion(fragment: string): void;
 /** Subscribe to user selection on the surface. Returns an unsubscribe fn. */
 onSelect(cb: (id: SelectionId | null) => void): () => void;
 /** Tear down the OSD viewer + overlay and release listeners. */
 destroy(): void;
}

export interface ReadOnlyMountOptions {
 /** Cancel a pending open. The caller owns the returned surface once mounted. */
 signal?: AbortSignal;
 /** Image URL or IIIF source to LOAD (classified by resolveTileSource — ADR-0004). */
 source: string;
 /** Structured tile-source descriptor (an xyz map / dzi pyramid) — classifies the surface (DESIGN.md). */
 tileSource?: TileSourceDescriptor;
 /** Fired on user selection. */
 onSelect?: (id: SelectionId | null) => void;
/** Accessible-name source for an overlay shape (P0-6). */
labelFor?: LabelFor;
/** Per-annotation style resolver (Phase 7 — the reading-marks post-pass seam). Threaded into the
 *  overlay's style channel so every drawn mark is coloured AT DRAW TIME; absent → the overlay's
 *  default styling (every existing caller's visual, unchanged). */
styleFor?: StyleFor;
/** Show the OSD locator mini-map (worklist 1.1). */
locator?: boolean;
/** True, once: the first part of the picture arrived. False, before that: every part that the view asked for
 *  has failed. (A later part can still arrive.) The open comes earlier than both: a tiled source opens
 *  on its description alone, with nothing yet to draw. */
onPicture?: (arrived: boolean) => void;
}

/** The read subset of the overlay this surface drives — kept minimal so the seam is test-injectable. */
export interface ReadOnlyOverlayLike {
 setAnnotations(annotations: W3CAnnotation[]): void;
 onSelect(cb: (id: string | null) => void): () => void;
 clear(): void;
}

/** The selection-halo subset this surface drives (Archie-52a0). Minimal for the same reason as the
 *  overlay type above — the wiring seam is unit-tested with fakes, never a live OSD. Optional at the wiring
 *  seam so every existing 4-arg caller (and its tests) keeps compiling; the live mount always
 *  passes one. */
export interface SelectionHaloLike {
 showFor(annotations: readonly AnnotationLike[], id: string, colour?: string): boolean;
 hide(): void;
}

/**
 * PURE partition of a published note list into the REGION shapes the SVG overlay draws and the
 * WHOLE-OBJECT notes the frame draws. A note is whole-object when it has NO renderable region
 * geometry — either a bare-canvas-target / null selector (`selectorOf == null`, the voynich/o1 case)
 * OR the authored `archie:wholeObject: true` override (`wholeObjectFlagOf`). read-overlay skips a
 * note with no region geometry, so the caller draws these as a clickable frame (mirrors the editor's
 * frameFor partition).
 */
export function partitionWholeObject(annotations: W3CAnnotation[]): {
 regions: W3CAnnotation[];
 wholeObjects: W3CAnnotation[];
} {
 const regions: W3CAnnotation[] = [];
 const wholeObjects: W3CAnnotation[] = [];
 for (const ann of annotations) {
  const isWhole = selectorOf(ann as AnnotationLike) === null || wholeObjectFlagOf(ann);
  (isWhole ? wholeObjects : regions).push(ann);
 }
 return { regions, wholeObjects };
}

/**
 * PURE overlay-wiring seam (no OSD construction): wire a viewport + a read-only overlay into the
 * ReadOnlyMountSurface contract. `getAnnotations` is the live annotation list (the surface's one source
 * of truth) — fitBounds resolves the id against it through the SAME dispatchFitBounds oracle createMount
 * uses. Selection round-trips overlay → subscribers AND select-then-fits (ADR-0006 nav contract).
 * Test-driven directly (no live OSD), mirroring gate.test.ts's mock-viewport idiom.
 */
export function wireReadOnlySurface(
 viewport: ViewportLike,
 overlay: ReadOnlyOverlayLike,
 getAnnotations: () => W3CAnnotation[],
 halo?: SelectionHaloLike,
 /** Size of the opened image: a region that runs off it is fitted to the part that exists. */
 contentSize?: () => ContentSize | undefined,
): ReadOnlyMountSurface & { emitSelect(id: SelectionId | null): void } {
 const selectSubs = new Set<(id: SelectionId | null) => void>();
 let selectedId: SelectionId | null = null;

 // Archie-52a0 — the ring that answers "which mark is open". It is the SAME overlay the editor
 // mount draws, so the two renderers agree by construction.
 // No colour is passed: the embed's regions stroke with `currentColor` and there is no per-mark
 // colour in JS to read, so the halo takes its neutral white-on-dark-shadow default.
 const paintHalo = (id: SelectionId | null): void => {
  if (!halo) return;
  if (id === null) halo.hide();
  else halo.showFor(getAnnotations() as unknown as AnnotationLike[], id);
 };

 const fitBounds = (id: SelectionId): void => {
  dispatchFitBounds(viewport, getAnnotations(), id, {}, contentSize?.());
 };

 // Fit an arbitrary region fragment (a Section's camera target / an explicit ?xywh cite — NOT an
 // annotation). Same oracle as fitBounds, but the selector is built from the fragment directly,
 // exactly as the editor's image path does (mount.ts fitRegion). `t=...` → fitBoundsRect null → no-op.
 const fitRegion = (fragment: string): void => {
  const selector = { type: "FragmentSelector", value: fragment } as W3CSelector;
  applyFitBounds(viewport, selector, {}, contentSize?.());
 };

 // The single selection entry point: notify subscribers AND select-then-fit (the nav contract). A
 // region shape click reaches it via overlay.onSelect; a whole-object FRAME click reaches it via the
 // exposed `emitSelect` — both route through the SAME subscriber set, so the element note-card opens
 // identically. A whole-object note has no region → fitBounds is a no-op (dispatchFitBounds finds the
 // record but its null selector yields no rect), which is correct: nothing to frame.
 const emitSelect = (id: SelectionId | null): void => {
  selectedId = id;
  paintHalo(id);
  for (const cb of selectSubs) cb(id);
  if (id !== null) fitBounds(id);
 };

 // The overlay is the hit-test source for region shapes: a shape click or key activation flows
 // here. One subscription to the overlay.
 overlay.onSelect(emitSelect);

 return {
  setAnnotations(annotations: W3CAnnotation[]): void {
   overlay.setAnnotations(annotations);
   // The shapes were just rebuilt from scratch (read-overlay clears then redraws), so a ring drawn
   // against the OLD set is anchored to nothing. Repaint against the new one.
   paintHalo(selectedId);
  },
  setSelected(id: SelectionId | null): void {
   selectedId = id;
   paintHalo(id);
  },
  fitBounds,
  fitRegion,
  emitSelect,
  onSelect(cb: (id: SelectionId | null) => void): () => void {
   selectSubs.add(cb);
   return () => selectSubs.delete(cb);
  },
  destroy(): void {
   overlay.clear();
   halo?.hide();
  },
 };
}

/** An opened OSD world item — exposes getContentSize() returning the source pixel dims (a Point). */
export interface OpenedSourceLike {
 getContentSize(): { x: number; y: number };
}

/**
 * PURE decode-cap seam: once OSD reports an opened source's content size, decide whether the bitmap
 * is safe to decode. Tiled sources (dzi/xyz/iiif) are pyramids → NEVER capped; a non-tiled
 * `{ type:"image" }` source decodes its WHOLE bitmap at once, so a declared longer edge over
 * MAX_DECODE_DIM is rejected (the mount degrades to an error rather than crashing). Unknown dims (0)
 * pass — degrade-upward (ADR-0021). Drives `guardImageDimensions` with the opened item's dims.
 */
export function guardOpenedImageSource(item: OpenedSourceLike, tiled: boolean): ImageGuardResult {
 const size = item.getContentSize();
 return guardImageDimensions({ tiled, width: size.x, height: size.y });
}

/**
 * Mount a read-only OSD deep-zoom surface with a DOM-SVG overlay over `container`. Resolves once the
 * image has opened. Constructs OSD through the SAME shared openOsdViewer (osd-open.ts) createMount
 * uses — parity by construction — with its two differentiators: the 2D canvas drawer and the
 * decode-cap guard on open. Then instantiates `createReadOnlyOverlay(viewer)` INSTEAD of the
 * Annotorious annotator (the editor's post-open wiring is omitted).
 */
export async function createReadOnlyMount(
 container: HTMLElement,
 opts: ReadOnlyMountOptions,
): Promise<ReadOnlyMountSurface> {
 const ts = resolveTileSource(opts.tileSource ?? opts.source);

 // A non-tiled `{ type:"image" }` source decodes its WHOLE bitmap into webview memory; tiled
 // sources (dzi/xyz/iiif) are pyramids and are never capped (image-cap.ts).
 const tiled = ts.kind !== "image";

 const { viewer } = await openOsdViewer(container, ts, {
  ...(opts.signal ? { signal: opts.signal } : {}),
  // OSD 5 CanvasDrawer (not the default WebGL drawer): each WebGL drawer holds a scarce WebGL
  // context, and several embeds on one page exhaust the browser's context cap ("WebGL context lost"
  // on recipes/08). The 2D canvas drawer has no such cap. The SVG region overlay + whole-object
  // frame are DOM addOverlay layers (drawer-independent), so they still position over the canvas.
  drawer: "canvas",
  ...(opts.locator ? { locator: opts.locator } : {}),
  logPrefix: "[@render/mount] read-only",
  // Decode-cap guard: once OSD reports the source dims, reject an oversized non-tiled bitmap
  // BEFORE it is decoded for display — degrade to an error rather than crashing the webview.
  onOpen(viewer, reject) {
   const item = viewer.world.getItemAt(0) as unknown as OpenedSourceLike | undefined;
   if (item) {
    const guard = guardOpenedImageSource(item, tiled);
    if (!guard.ok) {
     console.error(
      `[@render/mount] read-only source exceeds decode cap (${guard.declared.width}×${guard.declared.height} > ${MAX_DECODE_DIM}px); skipping.`,
     );
     reject(new Error("Couldn't load this media item."));
     return;
    }
   }
  },
 });

 if (opts.signal?.aborted) {
  viewer.destroy();
  opts.signal.throwIfAborted();
 }

 const { onPicture } = opts;
 if (onPicture) {
  // OSD calls a view "fully loaded" when it has nothing more to ask for, and it does not ask again for a
  // part that failed.
  const image = viewer.world.getItemAt(0);
  let failed = false;
  const settled = (e: { fullyLoaded?: boolean }): void => { if (e.fullyLoaded && failed) onPicture(false); };
  viewer.addOnceHandler("tile-load-failed", () => { failed = true; });
  image.addHandler("fully-loaded-change", settled);
  viewer.addOnceHandler("tile-loaded", () => {
   image.removeHandler("fully-loaded-change", settled);
   onPicture(true);
  });
 }

 // The DOM-SVG overlay replaces the Annotorious annotator (no @annotorious/* / pixi here). Both the
 // region overlay AND the whole-object frame are DOM addOverlay layers — drawer-independent, so they
 // position over the canvas drawer's pixels exactly as they did over the WebGL drawer.
 const overlay = createReadOnlyOverlay(
  viewer as unknown as OverlayViewerLike,
  {
   ...(opts.labelFor ? { labelFor: opts.labelFor } : {}),
   ...(opts.styleFor ? { styleFor: opts.styleFor } : {}),
   onRove(id, mark) {
    const at = mark.getBoundingClientRect(), frame = container.getBoundingClientRect();
    const inside = at.left >= frame.left && at.right <= frame.right && at.top >= frame.top && at.bottom <= frame.bottom;
    if (!inside) surface.fitBounds(id);
   },
  },
 );
 // The clickable object-spanning frame for WHOLE-OBJECT notes, which have no region geometry; its
 // click routes the id through the same onSelect path region shapes use.
 const frame = createFrameOverlay(viewer as unknown as OverlayViewerLike);
 // The selection ring (Archie-52a0) — a third DOM addOverlay layer, drawer-independent like the
 // other two, and the SAME module the editor mount draws so both renderers agree.
 const halo: SelectionHaloLike = createSelectionHalo(
  viewer as unknown as OverlayViewerLike,
 );

 // The surface's one source of truth for the annotation list (fitBounds resolves ids against it).
 let current: W3CAnnotation[] = [];

 const surface = wireReadOnlySurface(
  viewer.viewport as unknown as ViewportLike,
  overlay,
  () => current,
  halo,
  () => openedContentSize(viewer),
 );

 if (opts.onSelect) surface.onSelect(opts.onSelect);

 /** Split the list: region shapes → the SVG overlay; whole-object notes → clickable frames whose
  *  onActivate emits that record id through the SAME onSelect path region clicks use. An object may
  *  carry multiple whole-object notes (a bare-canvas note AND a region-with-wholeObject-override note,
  *  per ADR-0018). The frame is a single object-spanning border (frame-overlay.ts draw replaces), so
  *  the LAST whole-object note wins the frame click; ALL remain in the annotations list for sidebar
  *  listing and fitBounds. The full viewer (Reader.svelte) keeps all in list/detail identically. */
 const applyAnnotations = (annotations: W3CAnnotation[]): void => {
  const { regions, wholeObjects } = partitionWholeObject(annotations);
  surface.setAnnotations(regions);
  const whole = wholeObjects.at(-1);
  if (!whole) {
   frame.clear();
   return;
  }
  const id = String((whole as AnnotationLike).id ?? "");
  // currentColor inherits the host's accent (same as the region shapes' stroke), since the read
  // path has no Reading-colour registry the editor's frameFor draws from.
  frame.draw({ colour: "currentColor", onActivate: () => surface.emitSelect(id) });
 };

 return {
  setAnnotations(annotations: W3CAnnotation[]): void {
   current = annotations;
   applyAnnotations(annotations);
  },
  setSelected: surface.setSelected,
  fitBounds: surface.fitBounds,
  fitRegion: surface.fitRegion,
  onSelect: surface.onSelect,
  destroy(): void {
   surface.destroy();
   frame.clear();
   try { viewer.destroy(); } catch { /* already destroyed */ }
  },
 };
}
