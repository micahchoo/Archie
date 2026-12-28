// The @render/svelte adapter's binding LOGIC (ADR-0002 / Q-2; spike-0001 module-1 inversion) —
// createCanvasController for selection, createDotLayer for the LOD far-band dots (Archie-c1d9).
// Kept as plain TS (not runes) so it is fully testable with a mock surface and so the
// "valuable shared thing is logic, not components" premise holds. CanvasView.svelte is a thin reactive
// shell that wires this to Svelte $state.

import { dotsVisibleForBand, PIN_RADIUS, zoomBand, type MarkerPin, type Point, type ZoomBand } from "@render/core";
import type { ReadSurface, ScreenRect, SelectionId } from "@render/mount/read";

export interface CanvasController {
  /** The current selection (mirrors the surface). */
  readonly selected: SelectionId | null;
  /** Programmatic select (sidebar / deep-link): drives the surface + fits the viewport.
   *  `fit: false` leaves the view where it is: for a mark that was just drawn, and so is in view. */
  select(id: SelectionId | null, opts?: { fit?: boolean }): void;
  /** Subscribe to selection changes (both user-driven and programmatic). Returns unsubscribe. */
  onSelectChange(cb: (id: SelectionId | null) => void): () => void;
  /** Tear down: unsubscribe from the surface and destroy it. */
  destroy(): void;
}

export interface ControllerOptions {
  /** Zoom to a marker when the USER selects it on the surface (reader UX). setSelected is the
   *  feedback-loop hazard the inversion guards against — fitBounds is not; it only moves the
   *  camera. Off by default: on an EDITING canvas (Studio) a click selects a mark to work on, and
   *  moving the camera under it would be disruptive. */
  zoomOnSurfaceSelect?: boolean;
}

export function createCanvasController(surface: ReadSurface, opts: ControllerOptions = {}): CanvasController {
  let selected: SelectionId | null = null;
  const subs = new Set<(id: SelectionId | null) => void>();
  const notify = (id: SelectionId | null): void => {
    for (const s of subs) s(id);
  };

  // INVERSION: user selection on the surface flows IN here (replaces anvil's $effect on
  // selectedId). It updates state + notifies, but must NOT re-drive the surface (no loop).
  const unsub = surface.onSelect((id) => {
    selected = id;
    notify(id);
    if (opts.zoomOnSurfaceSelect && id !== null) surface.fitBounds(id);
  });

  return {
    get selected() {
      return selected;
    },
    select(id, { fit = true } = {}) {
      selected = id;
      surface.setSelected(id);
      if (id !== null && fit) surface.fitBounds(id);
      notify(id);
    },
    onSelectChange(cb) {
      subs.add(cb);
      return () => {
        subs.delete(cb);
      };
    },
    destroy() {
      unsub();
      subs.clear();
      surface.destroy();
    },
  };
}

// ---------------------------------------------------------------------------
// createDotLayer — the LOD far-band dot SOLVER (Archie-c1d9), inverted into plain TS the same way
// createCanvasController owns selection binding. At the FAR band a region outline is a near-invisible
// few-pixel box, so the canvas paints a small dot per note at its marker's on-screen centre as a
// LOCATION signal; the dots hide in mid/near where the real marks carry the signal. This owns:
//   - the band gate (`dotsVisibleForBand` — the ONE band→visibility rule),
//   - the rAF throttle (at most one solve per frame regardless of how often OSD fires update-viewport),
//   - the rect solve (markerScreenRects — the same batched stream the marginalia rail uses).
// CanvasView.svelte renders the solved state ($state band + rects) and never touches the surface here.
// ---------------------------------------------------------------------------

/** The surface reads the dot solver needs — the two ReadSurface members it touches. */
export type DotLayerSurface = Pick<ReadSurface, "getZoomRatio" | "markerScreenRects">;

/** One solved frame: the band the viewport is on + the per-dot screen rects for that solve. */
export interface DotLayerSolved {
  /** The band the last solve landed on — the template's visibility gate reads this. Updated on
   *  EVERY solve (an off-band solve flips the gate off). */
  band: ZoomBand;
  /** Per-dot screen rects (unresolvable ids → null). STALE on off-band solves without pins: the rect pass is
   *  skipped entirely (review nit — no O(annotations) read when nothing is drawn from it anyway), so
   *  the previous solve's rects ride along until the viewport returns to the far band. */
  rects: Record<string, ScreenRect | null>;
}

export interface DotLayer {
  /** Re-solve on the next frame. rAF-throttled: a pending solve swallows further requests, and an
   *  empty/undefined dot set schedules nothing. */
  requestSolve(): void;
  /** Subscribe to solved frames (band always; rects refreshed only on visible bands). Returns unsubscribe. */
  onSolve(cb: (solved: DotLayerSolved) => void): () => void;
  /** Tear down: cancel any pending solve and drop subscribers. */
  destroy(): void;
}

export interface DotLayerOptions {
  /** Frame scheduler, default requestAnimationFrame — injectable so the throttle is headless-testable. */
  scheduleFrame?: (cb: () => void) => () => void;
}

export function createDotLayer(
  surface: DotLayerSurface,
  getDots: () => readonly { id: string; pin?: MarkerPin | undefined }[] | undefined,
  opts: DotLayerOptions = {},
): DotLayer {
  const scheduleFrame =
    opts.scheduleFrame ?? ((cb) => { const h = requestAnimationFrame(cb); return () => cancelAnimationFrame(h); });
  // Initial "far" + {} matches Canvas's pre-solve $state: the gate is open but the {#each} is empty.
  let band: ZoomBand = "far";
  let rects: Record<string, ScreenRect | null> = {};
  let cancelPending: (() => void) | null = null;
  const subs = new Set<(solved: DotLayerSolved) => void>();
  const notify = (solved: DotLayerSolved): void => {
    for (const s of subs) s(solved);
  };

  return {
    requestSolve() {
      // Read dots at REQUEST time for the emptiness gate (no dots → nothing to schedule) …
      const dots = getDots();
      if (!dots || dots.length === 0 || cancelPending) return;
      cancelPending = scheduleFrame(() => {
        cancelPending = null;
        // … and re-read at FRAME time: the prop may have changed between request and paint.
        const dots = getDots();
        if (!dots || dots.length === 0) return;
        band = zoomBand(surface.getZoomRatio());
        // Off-band the {#each} is gone entirely — flip the gate, skip the rect pass too (review nit).
        if (!dotsVisibleForBand(band) && !dots.some((d) => d.pin)) { notify({ band, rects }); return; }
        rects = surface.markerScreenRects(dots.map((d) => d.id));
        notify({ band, rects });
      });
    },
    onSolve(cb) {
      subs.add(cb);
      return () => {
        subs.delete(cb);
      };
    },
    destroy() {
      cancelPending?.();
      cancelPending = null;
      subs.clear();
    },
  };
}

/** How far the pin of the open note stands from its corner, which has a handle. */
const BESIDE_HANDLE = 20;
/** From a corner of the open note, so far that a number leaves its handle free. */
const CLEAR_OF_HANDLE = { x: 14, y: 28 };

/**
 * Where each pin stands in the frame: at the top left corner of its mark, or, when that is outside the frame, at the
 * place on the edge nearest to it. The read-only mount places its pins by the same rules (read-overlay.ts).
 */
export function pinPlaces(
  pins: readonly { id: string; pin?: MarkerPin | undefined }[],
  rects: Record<string, ScreenRect | null>,
  origin: { left: number; top: number },
  open: string | null,
): Map<string, Point> {
  const places = new Map<string, Point>();
  const before: { at: Point; shape: string }[] = [];
  const mark = open === null ? null : rects[open];
  const corners = !mark ? [] : [mark.left, mark.right].flatMap((x) => [mark.top, mark.bottom].map((y) => ({ x: x - origin.left, y: y - origin.top })));
  const start = (from: number, to: number) => (from < PIN_RADIUS && to > 2 * PIN_RADIUS ? PIN_RADIUS + 2 : from);
  for (const { id, pin } of pins) {
    const r = rects[id];
    if (!pin || !r) continue;
    const beside = id === open ? BESIDE_HANDLE : 0;
    const at = {
      x: start(r.left - origin.left - beside, r.right - origin.left),
      y: start(r.top - origin.top - beside, r.bottom - origin.top),
    };
    // The number of another note must not lie on a handle of the open one: the author could not take it.
    const covered = id === open ? undefined : corners.find((c) => Math.hypot(c.x - at.x, c.y - at.y) < CLEAR_OF_HANDLE.y);
    if (covered) {
      at.x = covered.x + CLEAR_OF_HANDLE.x;
      at.y = covered.y - CLEAR_OF_HANDLE.y;
      if (at.y < PIN_RADIUS) at.y = covered.y + CLEAR_OF_HANDLE.y;
    }
    // Two readings of one place: their pins stand side by side. Within ONE reading a far camera piles many pins up,
    // and a row of them would lead away from their marks, so those stay.
    while (before.some((b) => (covered !== undefined || b.shape !== pin.shape) && Math.hypot(b.at.x - at.x, b.at.y - at.y) < (covered ? 2 * PIN_RADIUS : PIN_RADIUS))) at.x += 2 * PIN_RADIUS + 2;
    before.push({ at, shape: pin.shape });
    places.set(id, at);
  }
  return places;
}
