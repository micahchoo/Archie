// The camera over ONE opened image or map, the same for both mounts: the drawing one (mount.ts) and the
// read-only one (read-mount.ts). What the camera shows and how it moves does not depend on who draws the marks.

import OpenSeadragon from "openseadragon";
import { regionPixelRect, selectorBBox, selectorOf, zoomBand, type AnnotationLike, type Box, type TileSource, type W3CSelector } from "@render/core";
import { applyFitBounds, clampViewportToRegion, dispatchFitBounds, openedContentSize, seenRegion, type ClampViewportLike, type ContentSize, type FitOptions, type ViewportLike } from "./fitbounds.js";
import type { ScreenRect } from "./marker-dots.js";

export interface View {
  /** Current zoom / home zoom: the ratio that `zoomBand` bands. NaN is possible before the first layout. */
  zoomRatio(): number;
  /** Show the whole media. */
  fitAll(): void;
  /** One step nearer, or back, around the middle of the view. A step back stops at the whole media. */
  zoomIn(): void;
  zoomOut(): void;
  /** Fit the mark of one note. A note without a region moves nothing. */
  fitNote(annotations: readonly AnnotationLike[], id: string): void;
  /** Fit a region fragment that is not a note. A temporal `t=` moves nothing. */
  fitRegion(fragment: string): void;
  /** What is on screen now, as a fragment for `fitRegion`. Null when that is the whole media. */
  viewRegion(): string | null;
  /** The marks' rectangles on the page (for `position: fixed`). An id with no region maps to null. */
  screenRects(annotations: readonly AnnotationLike[], ids: readonly string[]): Record<string, ScreenRect | null>;
  /** Called in each frame in which the view was drawn. Returns an unsubscribe function. */
  onChange(cb: () => void): () => void;
}

/** The visitor asked for no motion. Asked at each move: the choice can change while a picture is open. */
const still = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** One press of − or +: the step of OSD's own zoom buttons (`zoomPerClick`). */
const ZOOM_STEP = 2;

export function createView(viewer: OpenSeadragon.Viewer, container: HTMLElement, ts: TileSource, noteMargin?: number): View {
  const viewport = viewer.viewport;

  // Bounded Map extent (ADR-0015, Option A): the tile source is the whole world; constrain the VIEWPORT to
  // the authored region so the reader opens framed and can't pan/zoom out past `bounds`. World pixels are
  // bounds-independent, so annotation pixel selectors never move when the extent changes.
  // In VIEWPORT coords (null = unbounded image/world map → plain fit). A fit gets the same region, so a note
  // lands inside it in one motion; the settle clamp alone used to pull the camera off a note just fitted.
  let mapRegion: Box | null = null, mapPixels: Box | null = null;
  let mapFloor: number | null = null; // the zoom that shows the whole region
  if (ts.kind === "xyz" && ts.bounds) {
    const r = mapPixels = regionPixelRect(ts); // region rectangle in WORLD image pixels
    const rect = viewport.imageToViewportRectangle(new OpenSeadragon.Rect(r.x, r.y, r.w, r.h));
    const region = mapRegion = { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
    viewport.fitBounds(rect, true); // open framed on the region
    const minZoom = mapFloor = viewport.getZoom(true); // the region-fit zoom = the floor for zooming out
    // Once a gesture settles, floor the zoom and nudge the centre back. It acts only when out of bounds, so it
    // converges (no event loop).
    viewer.addHandler("animation-finish", () =>
      clampViewportToRegion(viewport as unknown as ClampViewportLike, region, minZoom),
    );
  }

  const wholeZoom = (): number => mapFloor ?? viewport.getHomeZoom();
  const zoomRatio = (): number => viewport.getZoom(true) / viewport.getHomeZoom();

  // Worklist 1.1 (scale-aware marks): stamp the coarse zoom band on the container so CSS can read it.
  const updateZoomBand = (): void => {
    const band = zoomBand(zoomRatio());
    if (container.dataset.archieZoom !== band) container.dataset.archieZoom = band;
  };
  viewer.addHandler("zoom", updateZoomBand);
  updateZoomBand();

  const fitAll = (): void => {
    if (mapRegion) viewport.fitBounds(new OpenSeadragon.Rect(mapRegion.x, mapRegion.y, mapRegion.w, mapRegion.h), still());
    else viewport.goHome(still());
  };

  // As OSD's own zoom buttons do it (viewer.js, doSingleZoomIn), with the visitor's choice about motion. But a step back
  // ends at the whole picture: below that there is nothing more to see, and a bounded map would jump back.
  const zoomStep = (factor: number): void => {
    if (factor < 1 && viewport.getZoom() * factor <= wholeZoom()) return fitAll();
    viewport.zoomBy(factor, undefined, still());
    viewport.applyConstraints(still());
  };

  // Quick path to fit (zoom level 0): five consecutive zoom-OUT wheel notches snap the viewport home.
  // OSD's canvas-scroll `scroll` is the wheel delta (positive = zoom in, negative = zoom out; it normalizes
  // rapid devices via minScrollDeltaTime, so one event ≈ one notch). A zoom-IN notch breaks the streak, so
  // it only fires on a deliberate run of scroll-outs. For a bounded map, "home" is the authored region.
  let outNotches = 0;
  viewer.addHandler("canvas-scroll", (e: { scroll?: number }) => {
    if ((e.scroll ?? 0) >= 0) { outNotches = 0; return; } // zoom-in (or a no-op) resets the streak
    if (++outNotches < 5) return;
    outNotches = 0;
    fitAll();
  });

  // A bounded map keeps the view inside its region, edge to edge; an image keeps it inside the image itself.
  const fitArgs = (): [FitOptions, ContentSize | undefined] =>
    mapRegion ? [{ region: mapRegion, margin: 0, still: still() }, undefined] : [{ still: still() }, openedContentSize(viewer)];
  const target = viewport as unknown as ViewportLike;

  return {
    zoomRatio,
    fitAll,
    zoomIn: () => zoomStep(ZOOM_STEP),
    zoomOut: () => zoomStep(1 / ZOOM_STEP),
    fitNote(annotations, id) {
      const [how, content] = fitArgs();
      dispatchFitBounds(target, annotations, id, noteMargin === undefined ? how : { ...how, margin: noteMargin }, content);
    },
    fitRegion(fragment) {
      const selector = { type: "FragmentSelector", value: fragment } as W3CSelector, box = selectorBBox(selector), m = mapPixels;
      // A region larger than the map is all of it. An image is cut to its size for that; on a map the middle of such a
      // region is a place that does not exist, and what an author marks there is stored with it.
      if (box && m && box.x <= m.x && box.y <= m.y && box.x + box.w >= m.x + m.w && box.y + box.h >= m.y + m.h) return fitAll();
      applyFitBounds(target, selector, ...fitArgs());
    },
    viewRegion() {
      const content = openedContentSize(viewer);
      if (!content) return null;
      const seen = viewport.viewportToImageRectangle(viewport.getBounds(true));
      return seenRegion({ x: seen.x, y: seen.y, w: seen.width, h: seen.height }, content);
    },
    screenRects(annotations, ids) {
      // ONE offset read + ONE pass over the notes for ALL requested marks: this runs per frame (worklist 2.1).
      const out: Record<string, ScreenRect | null> = {};
      for (const id of ids) out[id] = null;
      if (ids.length === 0) return out;
      const o = viewer.element.getBoundingClientRect();
      for (const a of annotations) {
        if (a.id === undefined || !(a.id in out)) continue;
        const selector = selectorOf(a);
        const box = selector && selectorBBox(selector);
        if (!box) continue;
        const tl = viewport.imageToViewerElementCoordinates(new OpenSeadragon.Point(box.x, box.y));
        const br = viewport.imageToViewerElementCoordinates(new OpenSeadragon.Point(box.x + box.w, box.y + box.h));
        out[a.id] = { left: tl.x + o.left, top: tl.y + o.top, right: br.x + o.left, bottom: br.y + o.top };
      }
      return out;
    },
    onChange(cb) {
      viewer.addHandler("update-viewport", cb);
      return () => viewer.removeHandler("update-viewport", cb);
    },
  };
}
