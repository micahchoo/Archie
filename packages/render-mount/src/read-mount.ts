// createReadOnlyMount — the READ-ONLY OSD mount (ADR-0019: read-only, NO Annotorious/PixiJS, NO
// unsafe-eval), for the reader: in the Viewer, on a published site and in <archie-viewer>. It KEEPS OpenSeadragon (deep-zoom tiles) but does NOT
// import/call createOSDAnnotator, so @annotorious/* + pixi are ABSENT from this module's import graph
// (read-mount-no-eval.test.ts). The marks are the DOM-SVG layer of read-overlay.ts. The camera (view.ts), the
// OSD construction (osd-open.ts), the frame, the ring and the navigator dots are the SAME modules the drawing
// mount uses: the two mounts agree by construction.
//
// This module keeps its two differentiators: the `drawer: "canvas"` choice and the decode-cap guard on open
// (guardOpenedImageSource, threaded as the open hook). The wiring of selection stays in the PURE
// `wireReadOnlySurface` seam the test drives without a live OSD.

import OpenSeadragon from "openseadragon";
import { resolveTileSource, selectorOf } from "@render/core";
import type { TileSourceDescriptor, W3CAnnotation, AnnotationLike } from "@render/core";
import { openOsdViewer } from "./osd-open.js";
import { createReadOnlyOverlay, type StyleFor } from "./read-overlay.js";
import { createFrameOverlay } from "./frame-overlay.js";
import { createSelectionHalo } from "./selection-halo.js";
import { createNavigatorDots } from "./navigator-dots.js";
import { followSmall, watchPicture, type SmallPicture } from "./picture.js";
import { sharePageGestures, type PageGestures } from "./page-gestures.js";
import { createView } from "./view.js";
import { guardImageDimensions, MAX_DECODE_DIM, type ImageGuardResult } from "./image-cap.js";
import type { OverlayViewerLike } from "./overlay-core.js";
import { openedContentSize } from "./fitbounds.js";
import { inPixels, type OverlayShape } from "./overlay-shape.js";
import type { FrameOverlay, ReadSurface, SelectionId } from "./surface.js";

export interface ReadOnlyMountOptions {
 /** Image URL or IIIF source to LOAD (classified by resolveTileSource — ADR-0004). */
 source: string;
 /** Structured tile-source descriptor (an xyz map / dzi pyramid) — classifies the surface (DESIGN.md). */
 tileSource?: TileSourceDescriptor;
 /** Show the locator mini-map while the picture is larger than its frame: the map covers a corner, and says nothing
  *  about a picture that is all in view. */
 locator?: boolean;
 /** True, once: the first part of the picture arrived. False, before that: every part that the view asked for
  *  has failed. (A later part can still arrive.) The open comes earlier than both: a tiled source opens
  *  on its description alone, with nothing yet to draw. */
 onPicture?: (arrived: boolean) => void;
 /** A small copy of the picture, shown in its place until it is drawn. The mount then resolves at once, and what
  *  goes wrong with the picture later is `onPicture(false)`. Not for a map. */
 small?: SmallPicture;
 /** The small copy can be seen (true), or was taken away because the picture has another size (false): then draw
  *  the notes and move the camera again. */
 onSmall?: (here: boolean) => void;
 /** For a page that scrolls around the picture. Without it every gesture is the picture's. */
 page?: PageGestures;
}

/** The parts the wiring drives — minimal, so the seam is unit-tested with fakes, never a live OSD. */
export interface ReadOnlyOverlayLike {
 setAnnotations(annotations: W3CAnnotation[]): void;
 onSelect(cb: (id: string | null) => void): () => void;
 clear(): void;
}
export interface SelectionHaloLike {
 showFor(annotations: readonly AnnotationLike[], id: string, colour?: string): boolean;
 hide(): void;
}

/** The ring of a note about the whole image. It lies on the frame of frame-overlay.ts, which has the same inset: at the
 *  image's own edge, the edge of the canvas would cut half of it off. */
export function wholeImageRing(size: { x: number; y: number }): OverlayShape {
 const inset = 0.007;
 return { kind: "rect", box: { x: size.x * inset, y: size.y * inset, w: size.x * (1 - 2 * inset), h: size.y * (1 - 2 * inset) } };
}

/**
 * PURE wiring of selection (no OSD construction): the overlay reports what the user chose, the halo rings it
 * (Archie-52a0), and the subscribers hear it. The host moves the camera. `getAnnotations` is the live annotation
 * list, the one source of truth for a note's region.
 */
export function wireReadOnlySurface(
 overlay: ReadOnlyOverlayLike,
 getAnnotations: () => W3CAnnotation[],
 halo: SelectionHaloLike,
 opts: {
  colourOf?: (id: SelectionId) => string | undefined;
  /** Ring the whole image, if this note is about all of it. */
  ringWhole?: (id: SelectionId) => void;
 } = {},
) {
 const selectSubs = new Set<(id: SelectionId | null) => void>();
 let selectedId: SelectionId | null = null;
 let ringed = false;

 // The colour of the mark itself: the ring takes an ink that stands out against it.
 const paintHalo = (): void => {
  ringed = selectedId !== null && halo.showFor(getAnnotations() as unknown as AnnotationLike[], selectedId, opts.colourOf?.(selectedId));
  if (selectedId === null) halo.hide();
  else if (!ringed) opts.ringWhole?.(selectedId);
 };

 overlay.onSelect((id) => {
  // A tap beside every mark closes the note whose mark is open. A note on the whole image has no mark: that
  // tap is ON what the note is about.
  if (id === null && !ringed) return;
  selectedId = id;
  paintHalo();
  for (const cb of selectSubs) cb(id);
 });

 return {
  setAnnotations(annotations: W3CAnnotation[]): void {
   overlay.setAnnotations(annotations);
   paintHalo(); // the ring is anchored to a geometry that may have just been replaced or removed
  },
  setSelected(id: SelectionId | null): void {
   selectedId = id;
   paintHalo();
  },
  paintHalo,
  onSelect(cb: (id: SelectionId | null) => void): () => void {
   selectSubs.add(cb);
   return () => selectSubs.delete(cb);
  },
  destroy(): void {
   selectSubs.clear();
   overlay.clear();
   halo.hide();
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
 * Mount a read-only OSD deep-zoom surface with DOM-SVG marks over `container`. Resolves once the image has
 * opened.
 */
export async function createReadOnlyMount(
 container: HTMLElement,
 opts: ReadOnlyMountOptions,
): Promise<ReadSurface> {
 const ts = resolveTileSource(opts.tileSource ?? opts.source);

 // A non-tiled `{ type:"image" }` source decodes its WHOLE bitmap into webview memory; tiled
 // sources (dzi/xyz/iiif) are pyramids and are never capped (image-cap.ts).
 const tiled = ts.kind !== "image";

 // Decode-cap guard: once OSD reports the source dims, reject an oversized non-tiled bitmap
 // BEFORE it is decoded for display — degrade to an error rather than crashing the webview.
 const fits = (item: OpenedSourceLike): boolean => {
  const guard = guardOpenedImageSource(item, tiled);
  if (!guard.ok) {
   console.error(
    `[@render/mount] read-only source exceeds decode cap (${guard.declared.width}×${guard.declared.height} > ${MAX_DECODE_DIM}px); skipping.`,
   );
  }
  return guard.ok;
 };

 const { viewer, sources } = await openOsdViewer(container, ts, {
  // OSD 5 CanvasDrawer (not the default WebGL drawer): each WebGL drawer holds a scarce WebGL
  // context, and several embeds on one page exhaust the browser's context cap ("WebGL context lost"
  // on recipes/08). The 2D canvas drawer has no such cap. The SVG region overlay + whole-object
  // frame are DOM addOverlay layers (drawer-independent), so they still position over the canvas.
  drawer: "canvas",
  ...(opts.locator ? { locator: true } : {}),
  ...(opts.small ? { small: opts.small } : {}),
  logPrefix: "[@render/mount] read-only",
  onOpen(viewer, reject) {
   const item = viewer.world.getItemAt(0) as unknown as OpenedSourceLike | undefined;
   if (item && !fits(item)) reject(new Error("Couldn't load this media item."));
  },
 });

 if (opts.small) {
  followSmall(viewer, sources, { fits, onPicture: opts.onPicture ?? (() => {}), onSmall: opts.onSmall ?? (() => {}) });
 } else if (opts.onPicture) watchPicture(viewer, opts.onPicture);

 const view = createView(viewer, container, ts);
 const unshare = opts.page && sharePageGestures(viewer, opts.page);
 const overlay = createReadOnlyOverlay(
  {
   element: viewer.canvas as HTMLElement,
   toScreen(x, y) {
    const p = viewer.viewport.imageToViewerElementCoordinates(new OpenSeadragon.Point(x, y));
    // OSD mirrors the picture after this conversion (its "f" key).
    return { x: viewer.viewport.getFlip() ? viewer.viewport.getContainerSize().x - p.x : p.x, y: p.y };
   },
   onChange: view.onChange,
   onTap(cb) {
    // OSD captures the pointer at the press, so no mark ever gets a `click` of its own. Its press and release
    // still tell a tap from a drag, and a drag that starts on a mark pans the picture. No limit on the time:
    // a slow press is a press.
    let from: OpenSeadragon.Point | undefined;
    viewer.addHandler("canvas-press", (e) => { from = e.position; });
    viewer.addHandler("canvas-release", (e) => {
     const tapped = from !== undefined && from.distanceTo(e.position) < 5;
     from = undefined;
     if (tapped) cb(e.position, (e.originalEvent as PointerEvent).pointerType === "touch" ? 10 : 2);
    });
   },
  },
  {
   onRove(id, mark) {
    const at = mark.getBoundingClientRect(), frame = container.getBoundingClientRect();
    const inside = at.left >= frame.left && at.right <= frame.right && at.top >= frame.top && at.bottom <= frame.bottom;
    if (!inside) view.fitNote(current as unknown as AnnotationLike[], id);
   },
  },
 );
 // The frame, the ring: DOM addOverlay layers, drawer-independent.
 const frame = createFrameOverlay(viewer as unknown as OverlayViewerLike);
 const halo = createSelectionHalo(viewer as unknown as OverlayViewerLike);
 let framed: FrameOverlay | null = null;

 const map = (viewer as unknown as { navigator?: { element?: HTMLElement } }).navigator?.element;
 if (map) {
  // From where the ratio reads "1.1×": a note on nearly the whole image moves the camera by a hair.
  const showMap = (): void => { map.style.visibility = view.zoomRatio() >= 1.05 ? "" : "hidden"; };
  view.onChange(showMap);
  showMap();
 }

 // The surface's one source of truth for the annotation list.
 let current: W3CAnnotation[] = [];
 let styleFor: StyleFor | undefined;
 const navigatorDots = createNavigatorDots(viewer, () => current as unknown as AnnotationLike[]);

 const surface = wireReadOnlySurface(overlay, () => current, halo, {
  colourOf(id) {
   const note = current.find((a) => (a as AnnotationLike).id === id);
   return note && styleFor?.(id, note)?.stroke;
  },
  ringWhole(id) {
   const note = current.find((a) => (a as AnnotationLike).id === id);
   const whole = framed?.note === id || (note !== undefined && selectorOf(note as AnnotationLike) === null);
   const item = viewer.world.getItemAt(0);
   if (whole && item) halo.show(wholeImageRing(item.getContentSize()), framed?.note === id ? framed.colour : note && styleFor?.(id, note)?.stroke);
  },
 });

 let disposed = false;
 return {
  setAnnotations(annotations: W3CAnnotation[]): void {
   // A map is a cut of the world: percent of the world is not the place that was meant.
   const size = ts.kind === "xyz" ? undefined : openedContentSize(viewer);
   current = annotations.map((a) => inPixels(a, size));
   surface.setAnnotations(current.filter((a) => selectorOf(a as AnnotationLike) !== null)); // the host's `setFrame` shows the others
   navigatorDots.render();
  },
  setStyle(next): void {
   styleFor = next;
   overlay.setStyle(next);
   surface.paintHalo();
  },
  setSelected: surface.setSelected,
  setFrame(next): void {
   framed = next;
   if (next) frame.draw(next);
   else frame.clear();
   surface.paintHalo();
  },
  setNavigatorDots: navigatorDots.set,
  fitBounds: (id) => view.fitNote(current as unknown as AnnotationLike[], id),
  fitRegion: view.fitRegion,
  viewRegion: view.viewRegion,
  zoomIn: view.zoomIn,
  zoomOut: view.zoomOut,
  markerScreenRects: (ids) => view.screenRects(current as unknown as AnnotationLike[], ids),
  onViewportChange: view.onChange,
  getZoomRatio: view.zoomRatio,
  onSelect: surface.onSelect,
  destroy(): void {
   if (disposed) return;
   disposed = true;
   unshare?.();
   surface.destroy();
   frame.clear();
   navigatorDots.clear();
   viewer.destroy();
  },
 };
}
