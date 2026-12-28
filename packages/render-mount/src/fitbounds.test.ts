import OpenSeadragon from "openseadragon";
import { describe, it, expect } from "vitest";
import {
  fitBoundsRect,
  seenRegion,
  applyFitBounds,
  clampedFitRect,
  clampToContentBounds,
  clampViewportToRegion,
  type FitOptions,
  type ViewportLike,
  type ClampViewportLike,
} from "./fitbounds.js";
import type { W3CFragmentSelector, W3CSvgSelector } from "@render/core";

// The fit oracle. `fitBoundsRect` is a PURE image-space-rect computation, so the @render/mount path
// can be held to a spec without a browser.

const rect: W3CFragmentSelector = { type: "FragmentSelector", value: "xywh=pixel:100,50,200,80" };
const poly: W3CSvgSelector = { type: "SvgSelector", value: "<svg><polygon points='10,10 110,10 60,90'/></svg>" };

// margin 0 pins the region's own bounds; the default margin has its own describe below.
const sheet: FitOptions = { margin: 0 };

describe("fitBoundsRect — the region's own bounds (the gate oracle)", () => {
  it("returns the annotation's own bounds", () => {
    expect(fitBoundsRect(rect, sheet)).toEqual({ x: 100, y: 50, w: 200, h: 80 });
  });

  it("works for a polygon selector via its bounding box", () => {
    expect(fitBoundsRect(poly, sheet)).toEqual({ x: 10, y: 10, w: 100, h: 80 });
  });

  it("returns null for a degenerate / unparseable selector", () => {
    expect(fitBoundsRect({ type: "SvgSelector", value: "<polygon points='NaN'/>" }, sheet)).toBeNull();
  });
});

// The breathing-room margin (Archie-52a0 / V44) — Archie's addition on top of the anvil oracle
// above. Before it, arriving at a note pinned the region's edges to the viewport's: the reader saw
// the region and nothing it sits in, and the selection ring (drawn OUTSIDE the geometry) was itself
// half off-screen at the exact moment of closest looking.
describe("fitBoundsRect — breathing-room margin (V44)", () => {
  const plain: Omit<FitOptions, "margin"> = {};

  it("DEFAULTS to a 15%-larger rect — an omitted margin is not a zero margin", () => {
    // 200×80 grown by 0.15 → 230×92, centred on the same point (100,50 → 85,44).
    expect(fitBoundsRect(rect, plain)).toEqual({ x: 85, y: 44, w: 230, h: 92 });
  });

  it("is a FRACTION, so a tiny region and a huge one get the same proportional room", () => {
    const tiny: W3CFragmentSelector = { type: "FragmentSelector", value: "xywh=pixel:0,0,10,10" };
    const huge: W3CFragmentSelector = { type: "FragmentSelector", value: "xywh=pixel:0,0,1000,1000" };
    expect(fitBoundsRect(tiny, plain)!.w / 10).toBeCloseTo(1.15, 6);
    expect(fitBoundsRect(huge, plain)!.w / 1000).toBeCloseTo(1.15, 6);
  });

  it("applies to a polygon via its bbox, like every other fit path", () => {
    // polygon bbox = 10,10,100,80 → grown 15% about its centre.
    expect(fitBoundsRect(poly, plain)).toEqual({ x: 2.5, y: 4, w: 115, h: 92 });
  });

  it("a negative or non-finite margin degrades to no margin rather than inverting the rect", () => {
    expect(fitBoundsRect(rect, { ...plain, margin: -0.5 })).toEqual({ x: 100, y: 50, w: 200, h: 80 });
    expect(fitBoundsRect(rect, { ...plain, margin: Number.NaN })).toEqual({ x: 100, y: 50, w: 200, h: 80 });
  });

  it("margin overshoot off the image is the CONTENT clamp's job, not the margin's", () => {
    // A region flush to the origin grows to negative x/y; clampToContentBounds owns that, and the
    // fit path runs it after. The margin must not silently pre-clamp, or the two would disagree.
    const flush: W3CFragmentSelector = { type: "FragmentSelector", value: "xywh=pixel:0,0,100,100" };
    const r = fitBoundsRect(flush, plain)!;
    expect(r.x).toBeLessThan(0);
    expect(clampToContentBounds(r, { width: 1000, height: 800 })).toEqual({ x: 0, y: 0, w: 107.5, h: 107.5 });
  });
});

describe("applyFitBounds — dispatch to an OSD-like viewport (the mockable gate seam)", () => {
  function mockViewport() {
    const calls: Array<{ rect: unknown; immediately: boolean | undefined }> = [];
    const vp: ViewportLike = {
      // fake mapping: tag the image rect so we can assert it round-trips to fitBounds
      imageToViewportRectangle: (x, y, w, h) => ({ vx: x, vy: y, vw: w, vh: h }),
      fitBounds: (rect, immediately) => calls.push({ rect, immediately }),
    };
    return { vp, calls };
  }

  // applyFitBounds fits the viewport to the oracle's image rect (round-tripped through the identity mock).
  it("computes the image rect and fits the viewport to it (rect selector, plain)", () => {
    const { vp, calls } = mockViewport();
    expect(applyFitBounds(vp, rect, sheet)).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.rect).toEqual({ vx: 100, vy: 50, vw: 200, vh: 80 });
    expect(calls[0]!.immediately).toBe(false);
  });

  it("handles a polygon selector uniformly (the de-dup the spike wanted; OSD goToTarget is rect-only)", () => {
    const { vp, calls } = mockViewport();
    expect(applyFitBounds(vp, poly, sheet)).toBe(true);
    expect(calls[0]!.rect).toEqual({ vx: 10, vy: 10, vw: 100, vh: 80 });
  });

  it("no-ops (returns false, no fitBounds call) on a degenerate selector", () => {
    const { vp, calls } = mockViewport();
    expect(applyFitBounds(vp, { type: "SvgSelector", value: "<polygon points='NaN'/>" }, sheet)).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

// clampToContentBounds — image-pixel out-of-bounds clamp (strategy 4.5). A hand-edited zip can swap
// a smaller image under an annotation whose xywh now lies partly or wholly off the image. We intersect
// the region rect with the image content bounds (0,0..width,height); an EMPTY intersection degrades to
// the WHOLE-image fit instead of panning to a blank/edge view. NOT the bounded-MAP clamp (clampedFitRect).
describe("clampToContentBounds (image-pixel out-of-bounds clamp, strategy 4.5)", () => {
  const content = { width: 1000, height: 800 };

  it("leaves a fully in-bounds rect unchanged (no regression to the oracle's rect)", () => {
    const rect = { x: 100, y: 50, w: 200, h: 80 };
    expect(clampToContentBounds(rect, content)).toEqual(rect);
  });

  it("an in-bounds rect flush to the image edge is unchanged", () => {
    const rect = { x: 0, y: 0, w: 1000, h: 800 };
    expect(clampToContentBounds(rect, content)).toEqual(rect);
  });

  it("a wholly off-image rect degrades to the whole-image fit", () => {
    const rect = { x: 5000, y: 5000, w: 100, h: 100 }; // entirely past a 1000×800 image
    expect(clampToContentBounds(rect, content)).toEqual({ x: 0, y: 0, w: 1000, h: 800 });
  });

  it("a negative-origin rect that misses the image entirely degrades to whole-image", () => {
    const rect = { x: -500, y: -500, w: 100, h: 100 };
    expect(clampToContentBounds(rect, content)).toEqual({ x: 0, y: 0, w: 1000, h: 800 });
  });

  it("a rect spilling off the right edge is intersected to the on-image part", () => {
    const rect = { x: 900, y: 100, w: 400, h: 100 }; // 900..1300, image ends at 1000
    expect(clampToContentBounds(rect, content)).toEqual({ x: 900, y: 100, w: 100, h: 100 });
  });

  it("a rect straddling the top-left origin is clipped to the visible quadrant", () => {
    const rect = { x: -50, y: -50, w: 200, h: 200 }; // -50..150 → 0..150
    expect(clampToContentBounds(rect, content)).toEqual({ x: 0, y: 0, w: 150, h: 150 });
  });

  it("an unknown content size (0×0) leaves the rect untouched (no info to clamp against)", () => {
    const rect = { x: 100, y: 50, w: 200, h: 80 };
    expect(clampToContentBounds(rect, { width: 0, height: 0 })).toEqual(rect);
  });
});

// applyFitBounds wired with content bounds — the clamp at the fit seam (strategy 4.5).
describe("applyFitBounds + content bounds (the wired out-of-bounds clamp)", () => {
  function mockViewport() {
    const calls: Array<{ x: number; y: number; w: number; h: number }> = [];
    const vp: ViewportLike = {
      imageToViewportRectangle: (x, y, w, h) => ({ x, y, w, h }),
      fitBounds: (rect) => calls.push(rect as { x: number; y: number; w: number; h: number }),
    };
    return { vp, calls };
  }

  it("an in-bounds annotation is unchanged when content is supplied (no regression)", () => {
    const { vp, calls } = mockViewport();
    // rect selector = xywh=pixel:100,50,200,80; image 1000×800 fully contains it.
    expect(applyFitBounds(vp, rect, sheet, { width: 1000, height: 800 })).toBe(true);
    expect(calls[0]).toEqual({ x: 100, y: 50, w: 200, h: 80 });
  });

  it("an off-image annotation (smaller swapped image) degrades to the whole-image fit", () => {
    const { vp, calls } = mockViewport();
    // The same rect (x=100..300) lies entirely past a 50×50 image → whole-image fit.
    expect(applyFitBounds(vp, rect, sheet, { width: 50, height: 50 })).toBe(true);
    expect(calls[0]).toEqual({ x: 0, y: 0, w: 50, h: 50 });
  });

  it("omitting content matches the legacy oracle exactly (additive, no behavior change)", () => {
    const { vp, calls } = mockViewport();
    applyFitBounds(vp, rect, sheet);
    expect(calls[0]).toEqual(fitBoundsRect(rect, sheet)!);
  });
});

// clampedFitRect — the bounded-map fit (ADR-0015). Pins the property that fixes the "camera shifts off
// the note" bug: the returned fit box stays inside the region (when it fits), so the live
// animation-finish clamp has nothing to correct. All boxes are in OSD viewport coords; region = 0,0..100,100.
describe("clampedFitRect (bounded-map note fit)", () => {
  const region = { x: 0, y: 0, w: 100, h: 100 };

  it("leaves an interior note centred (square viewport, no clamp needed)", () => {
    const note = { x: 40, y: 40, w: 20, h: 20 }; // centre 50,50 — comfortably inside
    expect(clampedFitRect(note, 1, region)).toEqual({ x: 40, y: 40, w: 20, h: 20 });
  });

  it("clamps an edge note inward so the viewport stays in-region (the yank it prevents)", () => {
    const note = { x: 0, y: 40, w: 10, h: 20 }; // wants centre x=5, but a 20-wide box would spill left
    const fit = clampedFitRect(note, 1, region);
    // Grown to the square aspect (20×20), centre pushed to x=10 so the left edge sits exactly on region.x=0.
    expect(fit).toEqual({ x: 0, y: 40, w: 20, h: 20 });
    expect(fit.x).toBeGreaterThanOrEqual(region.x); // never spills past the bound
  });

  it("grows the note to the viewport aspect before clamping (landscape frame widens the box)", () => {
    const note = { x: 40, y: 40, w: 20, h: 20 };
    // aspect 2 (W=2H): a square note becomes a 40×20 viewport box, still centred at 50,50.
    expect(clampedFitRect(note, 2, region)).toEqual({ x: 30, y: 40, w: 40, h: 20 });
  });

  it("does NOT clamp an axis where the box is larger than the region (can't centre an oversize fit)", () => {
    const note = { x: -10, y: 40, w: 200, h: 20 }; // centre x=90; grown box (200 wide) exceeds region.w
    const fit = clampedFitRect(note, 1, region);
    expect(fit.x + fit.w / 2).toBe(90); // centre untouched on the oversize (x) axis
  });
});

// clampViewportToRegion — the LIVE bounded-map clamp (ADR-0015), the animation-finish settle that
// used to live inline in mount.ts. One clamp math for the yank-bug class: it floors the zoom at the
// region-fit level (the branch a note LARGER than the whole extent falls through) and nudges the
// centre back inside the region. Pure + mockable, so the settle behavior is pinned without OSD.
describe("clampViewportToRegion (the live bounded-map clamp, ADR-0015)", () => {
  const region = { x: 0, y: 0, w: 100, h: 100 };

  function mockClamp(over: {
    zoom?: number;
    bounds?: { x: number; y: number; width: number; height: number };
    center?: { x: number; y: number };
  }) {
    const zoomTo: Array<{ zoom: number; immediately: boolean }> = [];
    const panTo: Array<{ point: { x: number; y: number }; immediately: boolean }> = [];
    const viewport: ClampViewportLike = {
      getZoom: () => over.zoom ?? 1,
      getBounds: () => over.bounds ?? { x: 40, y: 40, width: 20, height: 20 },
      getCenter: () => over.center ?? { x: 50, y: 50 },
      zoomTo: (zoom, _ref, immediately) => zoomTo.push({ zoom, immediately: immediately ?? false }),
      panTo: (point, immediately) => panTo.push({ point, immediately: immediately ?? false }),
    };
    return { viewport, zoomTo, panTo };
  }

  it("floors the zoom at the region-fit level — the note-larger-than-the-region branch", () => {
    // A note bigger than the whole extent fits below the region floor; the settle must zoom back up.
    const { viewport, zoomTo, panTo } = mockClamp({ zoom: 0.4, bounds: { x: 0, y: 0, width: 250, height: 250 }, center: { x: 50, y: 50 } });
    expect(clampViewportToRegion(viewport, region, 0.5)).toBe(true);
    expect(zoomTo).toEqual([{ zoom: 0.5, immediately: true }]);
    expect(panTo).toHaveLength(0); // the next settle pass handles panning
  });

  it("leaves an in-region viewport alone (returns false, actuates nothing)", () => {
    const { viewport, zoomTo, panTo } = mockClamp({});
    expect(clampViewportToRegion(viewport, region, 0.5)).toBe(false);
    expect(zoomTo).toHaveLength(0);
    expect(panTo).toHaveLength(0);
  });

  it("pans an off-region centre back inside — the yank it prevents", () => {
    // A 20×20 box centred at x=5 spills 5 units past region.x=0; the clamp pushes the centre to x=10.
    const { viewport, zoomTo, panTo } = mockClamp({ bounds: { x: -5, y: 40, width: 20, height: 20 }, center: { x: 5, y: 50 } });
    expect(clampViewportToRegion(viewport, region, 0.5)).toBe(true);
    expect(zoomTo).toHaveLength(0);
    expect(panTo).toEqual([{ point: { x: 10, y: 50 }, immediately: true }]);
  });

  it("does NOT clamp an axis where the box is larger than the region (can't centre an oversize fit)", () => {
    // 250-wide box exceeds region.w=100 on x, so only the y axis is corrected. The 40-tall box may
    // centre anywhere in [20, 80]; centre 90 clamps to 80 (the minimal correction — the same math
    // clampedFitRect pins: box spans 60..100, flush inside region.y+h=100).
    const { viewport, panTo } = mockClamp({ bounds: { x: -75, y: 70, width: 250, height: 40 }, center: { x: 50, y: 90 } });
    clampViewportToRegion(viewport, region, 0.5);
    expect(panTo).toEqual([{ point: { x: 50, y: 80 }, immediately: true }]);
  });

  it("a centre nudged by less than the epsilon is not re-panned (convergence)", () => {
    const { viewport, panTo } = mockClamp({ bounds: { x: 40.0000000001, y: 40, width: 20, height: 20 }, center: { x: 50.0000000001, y: 50 } });
    expect(clampViewportToRegion(viewport, region, 0.5)).toBe(false);
    expect(panTo).toHaveLength(0);
  });
});

// applyFitBounds + region — the bounded-map fit folded into the ONE dispatch (ADR-0015): the rect is
// clamped inside the region in one motion, so the animation-finish clamp finds nothing to correct.
describe("applyFitBounds + region (the one-motion bounded-map fit)", () => {
  const region = { x: 0, y: 0, w: 100, h: 100 };

  function mockViewport() {
    const calls: Array<{ rect: unknown; immediately: boolean | undefined }> = [];
    const vp: ViewportLike = {
      // OSD's real imageToViewportRectangle returns a Rect (x/y/width/height), NOT a Box — the mock
      // reproduces that shape so the region path's Rect→Box conversion is exercised for real.
      imageToViewportRectangle: (x, y, w, h) => ({ x, y, width: w, height: h }),
      fitBounds: (rect, immediately) => calls.push({ rect, immediately }),
      getAspectRatio: () => 1, // square viewport — the map path always supplies one
    };
    return { vp, calls };
  }

  it("clamps an edge note's fit inside the region (landing in-region in one motion)", () => {
    const { vp, calls } = mockViewport();
    // xywh=pixel:0,40,10,20 → viewport Rect {x:0, y:40, width:10, height:20}; aspect-grown to 20×20,
    // centre pushed to x=10 so the box sits exactly on region.x=0 (the same math clampedFitRect pins).
    expect(applyFitBounds(vp, { type: "FragmentSelector", value: "xywh=pixel:0,40,10,20" }, { region, margin: 0 })).toBe(true);
    expect(calls[0]!.rect).toEqual({ x: 0, y: 40, width: 20, height: 20 });
  });

  it("moves OpenSeadragon's own viewport onto the note", () => {
    // The real Viewport, not a mock: it calls methods on the rect it is given, so a plain object throws.
    const size = new OpenSeadragon.Point(1000, 1000);
    const viewport = new OpenSeadragon.Viewport({ containerSize: size, contentSize: size, degrees: 0, animationTime: 0, margins: {} } as OpenSeadragon.ViewportOptions);
    viewport.resetContentSize(size);
    // The picture is 1 viewport unit wide, and the map's extent is its left half.
    const extent = { x: 0, y: 0, w: 0.5, h: 1 };
    applyFitBounds(viewport as unknown as ViewportLike, { type: "FragmentSelector", value: "xywh=pixel:200,300,100,100" }, { region: extent, margin: 0 });
    viewport.update(); // one frame: with no animation time, the camera arrives
    const { x, y, width } = viewport.getBounds();
    expect([x, y, width].map((n) => Number(n.toFixed(6)))).toEqual([0.2, 0.3, 0.1]);
  });

  it("without region behaves exactly as the historical dispatch (no regression)", () => {
    const { vp, calls } = mockViewport();
    applyFitBounds(vp, rect, sheet);
    expect(calls[0]!.rect).toEqual({ x: 100, y: 50, width: 200, height: 80 });
    expect(calls[0]!.immediately).toBe(false);
  });
});

describe("seenRegion — what the view shows, as a fragment to store", () => {
  const image = { width: 1000, height: 800 };
  it("is the view in whole pixels, cut to the image", () => {
    expect(seenRegion({ x: 100.4, y: -50, w: 400.2, h: 300 }, image)).toBe("xywh=100,0,401,250");
  });
  it("is nothing when the view shows the whole image, or none of it", () => {
    expect(seenRegion({ x: -20, y: -20, w: 1040, h: 840 }, image)).toBeNull();
    expect(seenRegion({ x: 1200, y: 0, w: 100, h: 100 }, image)).toBeNull();
  });
});
