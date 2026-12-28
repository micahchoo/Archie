// fitBounds region computation: polygon→bbox fit with a breathing-room margin, the image-bounds clamp,
// and the bounded-map clamps (delaminated from anvil EmbeddedReader.svelte into pure TS, spike-0001 module 1).
//
// Returns the IMAGE-space rectangle to fit. @render/mount feeds it to OSD's
// viewport.imageToViewportRectangle + viewport.fitBounds (P1-2). Kept pure so it is the
// behavioral ORACLE both anvil-stock and the new mount path are held to (the Phase-1 gate).

import { selectorBBox, selectorOf, type Box, type W3CSelector, type AnnotationLike } from "@render/core";

/**
 * What the fit still needs to know — which, since ADR-0019's layout contract, is only the margin.
 *
 * THE RESERVATION MODEL IS GONE, deliberately (2026-07-26). This interface used to carry
 * `containerW` / `sidebarW` / `sidebarIsSheet` / `detailOpen` (anvil's `fitForSidebar`,
 * EmbeddedReader.svelte:314-337) and `leftInsetW` (Archie-40fe / V48), so the camera could frame a
 * region in the part of the canvas that chrome was NOT covering. Under the dock contract nothing
 * covers the canvas: every persistent surface — legend, note card, object nav, readout, item strip —
 * is a sibling of the canvas box in normal flow, so the visible window and the container are the same
 * rectangle and there is nothing left to reserve against. See ADR-0019's layout row.
 */
export interface FitOptions {
  /** Breathing-room margin as a fraction of the region's own size (Archie-52a0 / V44). Omit for
   *  `FIT_MARGIN`; pass 0 for the historical edge-to-edge fit. */
  margin?: number;
  /** Bounded-map region (OSD VIEWPORT coords): clamp the fitted rect inside it (ADR-0015) so the
   *  note lands in-region in ONE motion and the animation-finish clamp (clampViewportToRegion)
   *  finds nothing to correct. The image path omits it; the editor's bounded-map path passes it
   *  with `margin: 0` — the map fit is edge-to-edge, matching the pre-consolidation fitBoxOnMap. */
  region?: Box;
  /** Go there without the glide: the visitor asked for no motion. */
  still?: boolean;
}

/**
 * Default breathing room around a fitted region (Archie-ed50 / V44). The pre-52a0 fit returned the
 * annotation's bbox VERBATIM, so arriving at a note pinned its edges to the viewport edges: the
 * reader saw the region and none of what it sits in, and the selection ring — drawn OUTSIDE the
 * geometry — was itself half off-screen at the moment of closest looking.
 *
 * A FRACTION, not pixels, because fitBounds scales the rect to the viewport: 0.15 means the region
 * settles at ~87% of the frame at ANY zoom or region size, where a pixel margin would be invisible
 * on a large region and dominate a small one.
 */
export const FIT_MARGIN = 0.15;

/** Grow a box by `m` of its own size, centred (m = 0.15 → 15% larger, 7.5% added per side). A
 *  non-finite or non-positive margin is a no-op. Off-image overshoot is NOT clamped here —
 *  `clampToContentBounds` already owns that, and it runs after. */
function inflate(box: Box, m: number): Box {
  if (!Number.isFinite(m) || m <= 0) return box;
  const dx = (box.w * m) / 2;
  const dy = (box.h * m) / 2;
  return { x: box.x - dx, y: box.y - dy, w: box.w + dx * 2, h: box.h + dy * 2 };
}

/**
 * Compute the image-space rect to fit for a selected annotation: the region's own bbox, given its
 * breathing-room margin (`opts.margin` ?? `FIT_MARGIN`). Null if the selector has no parseable region.
 */
export function fitBoundsRect(selector: W3CSelector, opts: FitOptions): Box | null {
  const raw = selectorBBox(selector);
  if (raw === null) return null;
  return inflate(raw, opts.margin ?? FIT_MARGIN);
}

/**
 * Region-aware fit for a BOUNDED map (ADR-0015). On a bounded slippy basemap, OSD's plain
 * `fitBounds` centers the note — but the `animation-finish` region clamp (createMount) then pans the
 * viewport back inside `region`, yanking the note AWAY from centre on a SECOND move (the "camera
 * shifts off the note" bug). This folds the clamp INTO the fit: it returns the rect to fit so the
 * note lands as-centred-as-the-region-allows in one motion, and the follow-up PAN clamp finds nothing
 * to correct — for any note that fits inside the region. (A note larger than the WHOLE extent can't be
 * centred there and its fit zoom falls below the region floor, so the clamp's zoom branch still nudges
 * it to fit the region — a benign zoom-to-fit, not the off-centre pan yank this fixes.)
 *
 * All boxes are in OSD VIEWPORT coordinates (isotropic: 1 unit x == 1 unit y on screen). `note` is the
 * note's bbox; `viewportAspect` = container width/height (px); `region` is the bounded extent. We first
 * grow `note` to the viewport aspect — the bounds OSD's fitBounds actually settles to — then clamp THAT
 * box's centre inside `region` (the same centre math as the live clamp — clampViewportToRegion — so the
 * fit and the settle clamp agree by construction).
 */
export function clampedFitRect(note: Box, viewportAspect: number, region: Box): Box {
  // The viewport bounds OSD settles to when fitting `note`: grow to the container's aspect, centred.
  // note.w/note.h < aspect ⇒ the note is "taller" than the frame, so height is the binding dimension.
  let w: number;
  let h: number;
  if (note.w / note.h < viewportAspect) {
    h = note.h;
    w = note.h * viewportAspect;
  } else {
    w = note.w;
    h = note.w / viewportAspect;
  }
  let cx = note.x + note.w / 2;
  let cy = note.y + note.h / 2;
  // Keep the settled box inside the region when it fits (mirrors clampViewportToRegion, the live
  // clamp). A box wider/taller than the region can't be clamped on that axis — leave it centred there.
  if (w <= region.w) cx = Math.min(region.x + region.w - w / 2, Math.max(region.x + w / 2, cx));
  if (h <= region.h) cy = Math.min(region.y + region.h - h / 2, Math.max(region.y + h / 2, cy));
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

/** The live-clamp viewport surface (OSD's real viewport satisfies it). Minimal so the clamp stays
 *  pure + mockable — this is the ONE home of the bounded-map yank-bug class. */
export interface ClampViewportLike {
  getZoom(immediately?: boolean): number;
  getBounds(): { x: number; y: number; width: number; height: number };
  getCenter(): { x: number; y: number };
  zoomTo(zoom: number, refPoint?: unknown, immediately?: boolean): void;
  panTo(point: { x: number; y: number }, immediately?: boolean): void;
}

/**
 * The bounded-map LIVE clamp (ADR-0015) — the animation-finish settle, and the yank-bug class's one
 * home (was mount.ts's inline clampToRegion; the fit path's clampedFitRect deliberately mirrors this
 * centre math). Run on `animation-finish` so the view stays within the authored region:
 *
 *  - below the region-fit zoom floor (a note LARGER than the whole extent fits below the floor —
 *    the branch the old inline clamp carried) → zoom back up to the floor;
 *  - otherwise, if the viewport box fits the region on an axis, nudge the centre back inside it.
 *
 * Each branch acts only when out of bounds, so repeated settles converge (no event loop). Returns
 * true when it corrected anything. The pan target is a plain `{x,y}` — OSD's Point is structurally
 * that, and the pure module must not import OSD.
 */
export function clampViewportToRegion(viewport: ClampViewportLike, region: Box, minZoom: number): boolean {
  if (viewport.getZoom() < minZoom - 1e-9) {
    viewport.zoomTo(minZoom, undefined, true); // can't zoom out past the framed region
    return true; // the next settle pass handles panning
  }
  const b = viewport.getBounds();
  const c = viewport.getCenter();
  let cx = c.x;
  let cy = c.y;
  if (b.width <= region.w) cx = Math.min(region.x + region.w - b.width / 2, Math.max(region.x + b.width / 2, c.x));
  if (b.height <= region.h) cy = Math.min(region.y + region.h - b.height / 2, Math.max(region.y + b.height / 2, c.y));
  if (Math.abs(c.x - cx) > 1e-9 || Math.abs(c.y - cy) > 1e-9) {
    viewport.panTo({ x: cx, y: cy }, true);
    return true;
  }
  return false;
}

/** Image content size in source pixels (OSD world item width/height). 0×0 = unknown. */
export interface ContentSize {
  width: number;
  height: number;
}

/** The opened image's size, for {@link clampToContentBounds}. Undefined until OSD has an item. */
export function openedContentSize(viewer: {
  world: { getItemAt(i: number): { getContentSize?(): { x: number; y: number } } | undefined };
}): ContentSize | undefined {
  const size = viewer.world.getItemAt(0)?.getContentSize?.();
  return size ? { width: size.x, height: size.y } : undefined;
}

/**
 * Clamp an image-pixel rect to the image content bounds (strategy 4.5). A hand-edited `.archie.zip`
 * can swap a SMALLER image under an annotation, leaving its xywh partly or wholly off-image — fitting
 * that raw rect pans OSD to a blank/edge view. We intersect `rect` with the content box (0,0..w,h):
 *  - partial overlap → the on-image sub-rect (so we still frame the visible part of the region),
 *  - EMPTY intersection (the box lies entirely off-image) → DEGRADE to the whole-image fit,
 *  - unknown content size (0×0) → leave the rect untouched (nothing to clamp against).
 * Pure; the fit path calls it just before imageToViewportRectangle. This is the IMAGE-pixel clamp —
 * distinct from clampedFitRect (the bounded-MAP viewport clamp, ADR-0015), which it never touches.
 */
export function clampToContentBounds(rect: Box, content: ContentSize): Box {
  if (content.width <= 0 || content.height <= 0) return rect;
  const x0 = Math.max(rect.x, 0);
  const y0 = Math.max(rect.y, 0);
  const x1 = Math.min(rect.x + rect.w, content.width);
  const y1 = Math.min(rect.y + rect.h, content.height);
  if (x1 <= x0 || y1 <= y0) return { x: 0, y: 0, w: content.width, h: content.height };
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The part of the media that the view shows, as a whole-pixel `xywh=...`. Null when it shows all of it, or none. */
export function seenRegion(view: Box, content: ContentSize): string | null {
  const x = Math.max(0, Math.round(view.x)), y = Math.max(0, Math.round(view.y));
  const w = Math.min(content.width, Math.round(view.x + view.w)) - x;
  const h = Math.min(content.height, Math.round(view.y + view.h)) - y;
  if (w <= 0 || h <= 0 || (w >= content.width && h >= content.height)) return null;
  return `xywh=${x},${y},${w},${h}`;
}

/** The minimal OSD viewport surface fitBounds dispatch needs (mockable; real one is osd.viewport).
 *  `getAspectRatio` is only read for the bounded-map region clamp (FitOptions.region); the plain
 *  image path never calls it, so the existing gate mocks (which lack it) stay valid. */
export interface ViewportLike {
  imageToViewportRectangle(x: number, y: number, w: number, h: number): unknown;
  fitBounds(rect: unknown, immediately?: boolean): void;
  getAspectRatio?(): number;
}

/**
 * Dispatch a fit to an OSD-like viewport: compute the image-space rect (handling polygon→bbox,
 * which OSD's rect-only goToTarget can't), convert to viewport coords, and fitBounds. This is
 * the de-duplicated nav behavior that handles rect AND polygon uniformly (the spike's concern).
 * Returns false (no-op) when the selector has no parseable region. Pure dispatch — testable
 * with a mock viewport, so it is the Phase-1 acceptance ORACLE without needing a real OSD.
 */
export function applyFitBounds(viewport: ViewportLike, selector: W3CSelector, opts: FitOptions, content?: ContentSize): boolean {
  const raw = fitBoundsRect(selector, opts);
  if (raw === null) return false;
  // When the image content size is known, intersect the image-pixel rect with the image bounds and
  // degrade an off-image box to the whole-image fit (strategy 4.5). Omitting `content` is a no-op,
  // so the existing oracle (no content) is unchanged.
  const box = content ? clampToContentBounds(raw, content) : raw;
  const vrect = viewport.imageToViewportRectangle(box.x, box.y, box.w, box.h);
  // Bounded map: clamp the fitted VIEWPORT rect inside the region in one motion (ADR-0015), so the
  // note lands as-centred-as-the-region-allows and the animation-finish clamp finds nothing to
  // correct. The image path (no region) is byte-identical to the historical dispatch.
  //
  // OSD's imageToViewportRectangle returns a Rect (x/y/width/height), NOT a Box (x/y/w/h) — the
  // conversion is the one fitBoxOnMap used to do at its call site; the merge must not drop it.
  const rect = opts.region
    ? (() => {
        const r = vrect as { x: number; y: number; width: number; height: number };
        const c = clampedFitRect({ x: r.x, y: r.y, w: r.width, h: r.height }, viewport.getAspectRatio?.() ?? 1, opts.region);
        // Write the result back INTO OSD's Rect: fitBounds calls its methods (`getCenter`), so a plain
        // box throws, and this pure module must not import OSD to build a new one.
        return Object.assign(r, { x: c.x, y: c.y, width: c.w, height: c.h });
      })()
    : vrect;
  viewport.fitBounds(rect, opts.still ?? false);
  return true;
}

/**
 * The NEW-PATH fitBounds dispatch (what @render/mount's MountSurface.fitBounds runs): find the
 * annotation by id, extract its selector, and fit the viewport to the oracle's rect. Pure +
 * mockable — this is the Phase-1 GATE: it must produce the same rect as `fitBoundsRect`
 * (the anvil-stock characterization). createMount wires real OSD viewport + getAnnotations() in.
 */
export function dispatchFitBounds(viewport: ViewportLike, annotations: readonly AnnotationLike[], id: string, opts: FitOptions, content?: ContentSize): boolean {
  const ann = annotations.find((a) => a.id === id);
  const sel = selectorOf(ann);
  if (sel === null) return false;
  return applyFitBounds(viewport, sel, opts, content);
}
