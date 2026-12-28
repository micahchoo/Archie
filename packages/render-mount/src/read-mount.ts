// createReadOnlyMount — the READ-ONLY OSD mount (ADR-0019: read-only, NO Annotorious/PixiJS, NO
// unsafe-eval), for the embed and for the Viewer. It KEEPS OpenSeadragon (deep-zoom tiles) but does NOT
// import/call createOSDAnnotator, so @annotorious/* + pixi are ABSENT from this module's import graph
// (read-mount-no-eval.test.ts). The marks are the DOM-SVG layer of read-overlay.ts. The camera (view.ts), the
// OSD construction (osd-open.ts), the frame, the ring and the navigator dots are the SAME modules the drawing
// mount uses: the two mounts agree by construction.
//
// This module keeps its two differentiators: the `drawer: "canvas"` choice and the decode-cap guard on open
// (guardOpenedImageSource, threaded as the open hook). The wiring of selection stays in the PURE
// `wireReadOnlySurface` seam the test drives without a live OSD.

import OpenSeadragon from "openseadragon";
import { resolveTileSource, selectorOf, wholeObjectFlagOf } from "@render/core";
import type { TileSourceDescriptor, W3CAnnotation, AnnotationLike } from "@render/core";
import { openOsdViewer } from "./osd-open.js";
import { createReadOnlyOverlay, type StyleFor } from "./read-overlay.js";
import { createFrameOverlay } from "./frame-overlay.js";
import { createSelectionHalo } from "./selection-halo.js";
import { createNavigatorDots } from "./navigator-dots.js";
import { followSmall, watchPicture, type SmallPicture } from "./picture.js";
import { createView, type View } from "./view.js";
import { guardImageDimensions, MAX_DECODE_DIM, type ImageGuardResult } from "./image-cap.js";
import type { OverlayViewerLike } from "./overlay-core.js";
import type { OverlayShape } from "./overlay-shape.js";
import type { FrameOverlay, ReadSurface, SelectionId } from "./surface.js";

export interface ReadOnlyMountOptions {
 /** Cancel a pending open. The caller owns the returned surface once mounted. */
 signal?: AbortSignal;
 /** Image URL or IIIF source to LOAD (classified by resolveTileSource — ADR-0004). */
 source: string;
 /** Structured tile-source descriptor (an xyz map / dzi pyramid) — classifies the surface (DESIGN.md). */
 tileSource?: TileSourceDescriptor;
 /** Fired on user selection. */
 onSelect?: (id: SelectionId | null) => void;
 /** The marks' style from the first draw on, with the note itself (its emphasis) at hand. `setStyle` replaces it. */
 styleFor?: StyleFor;
 /** What a user's selection does to the camera: fit the note (default), or nothing, when the host moves it. */
 fitOnSelect?: boolean;
 /** Who draws the frame of a note on the whole image. By default the mount does, for the last such note in the
  *  list; `true` leaves it to the host's `setFrame`. */
 hostFrame?: boolean;
 /** Show the OSD locator mini-map (worklist 1.1). "zoomed": only while the picture is larger than its frame, because
  *  the map covers a corner and says nothing about a picture that is all in view. */
 locator?: boolean | "zoomed";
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
 * PURE wiring of selection (no OSD construction): the overlay reports what the user chose, the halo rings it
 * (Archie-52a0), the subscribers hear it, and the camera fits it (ADR-0006 nav contract). `getAnnotations` is
 * the live annotation list, the one source of truth for a note's region.
 */
export function wireReadOnlySurface(
 view: Pick<View, "fitNote">,
 overlay: ReadOnlyOverlayLike,
 getAnnotations: () => W3CAnnotation[],
 halo: SelectionHaloLike,
 opts: {
  colourOf?: (id: SelectionId) => string | undefined;
  fitOnSelect?: boolean;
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

 // The single entry point of a USER's selection. A mark reaches it through the overlay; the frame of a note
 // on the whole image reaches it directly. Both tell the SAME subscribers, so the note opens identically.
 const emitSelect = (id: SelectionId | null): void => {
  // A tap beside every mark closes the note whose mark is open. A note on the whole image has no mark: that
  // tap is ON what the note is about.
  if (id === null && !ringed) return;
  selectedId = id;
  paintHalo();
  for (const cb of selectSubs) cb(id);
  if (id !== null && opts.fitOnSelect !== false) view.fitNote(getAnnotations() as unknown as AnnotationLike[], id);
 };
 overlay.onSelect(emitSelect);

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
  emitSelect,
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

 const { viewer, tileSources } = await openOsdViewer(container, ts, {
  ...(opts.signal ? { signal: opts.signal } : {}),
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

 if (opts.signal?.aborted) {
  viewer.destroy();
  opts.signal.throwIfAborted();
 }

 if (opts.small) {
  followSmall(viewer, tileSources as Parameters<typeof followSmall>[1], { fits, onPicture: opts.onPicture ?? (() => {}), onSmall: opts.onSmall ?? (() => {}) });
 } else if (opts.onPicture) watchPicture(viewer, opts.onPicture);

 const view = createView(viewer, container, ts);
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
   ...(opts.styleFor ? { styleFor: opts.styleFor } : {}),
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
 if (map && opts.locator === "zoomed") {
  // From where the ratio reads "1.1×": a note on nearly the whole image moves the camera by a hair.
  const showMap = (): void => { map.style.visibility = view.zoomRatio() >= 1.05 ? "" : "hidden"; };
  view.onChange(showMap);
  showMap();
 }

 // The surface's one source of truth for the annotation list.
 let current: W3CAnnotation[] = [];
 let styleFor = opts.styleFor;
 const navigatorDots = createNavigatorDots(viewer, () => current as unknown as AnnotationLike[]);

 const surface = wireReadOnlySurface(view, overlay, () => current, halo, {
  colourOf(id) {
   const note = current.find((a) => (a as AnnotationLike).id === id);
   return note && styleFor?.(id, note)?.stroke;
  },
  ...(opts.fitOnSelect === undefined ? {} : { fitOnSelect: opts.fitOnSelect }),
  ringWhole(id) {
   const note = current.find((a) => (a as AnnotationLike).id === id);
   const whole = framed?.note === id || (opts.hostFrame && note && selectorOf(note as AnnotationLike) === null);
   const item = viewer.world.getItemAt(0);
   if (whole && item) halo.show(wholeImageRing(item.getContentSize()), framed?.note === id ? framed.colour : note && styleFor?.(id, note)?.stroke);
  },
 });
 if (opts.onSelect) surface.onSelect(opts.onSelect);

 let disposed = false;
 return {
  setAnnotations(annotations: W3CAnnotation[]): void {
   current = annotations;
   const { regions, wholeObjects } = opts.hostFrame ? { regions: annotations.filter((a) => selectorOf(a as AnnotationLike) !== null), wholeObjects: [] } : partitionWholeObject(annotations);
   surface.setAnnotations(regions);
   navigatorDots.render();
   if (opts.hostFrame) return;
   // An object may carry several whole-object notes (ADR-0018), and there is one frame: the LAST one has it.
   // All stay in the host's list. `currentColor` is the host's accent, as for a mark without a style.
   const whole = wholeObjects.at(-1) as AnnotationLike | undefined;
   if (whole) frame.draw({ colour: "currentColor", onActivate: () => surface.emitSelect(String(whole.id ?? "")) });
   else frame.clear();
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
  markerScreenRects: (ids) => view.screenRects(current as unknown as AnnotationLike[], ids),
  onViewportChange: view.onChange,
  getZoomRatio: view.zoomRatio,
  onSelect: surface.onSelect,
  destroy(): void {
   if (disposed) return;
   disposed = true;
   surface.destroy();
   frame.clear();
   navigatorDots.clear();
   viewer.destroy();
  },
 };
}
