// Test double for OverlayViewerLike: records added/removed overlays and queued "open" handlers.
// overlay-core.test.ts keeps its own fake because it mimics OSD's wrapper element.
import type { OverlayViewerLike } from "./overlay-core.js";

export type Overlay = { element: SVGElement | HTMLElement; location: unknown };

export function fakeViewer(opts: { hasItem?: boolean } = {}): OverlayViewerLike & {
  overlays: Overlay[];
  removed: (SVGElement | HTMLElement)[];
  openHandlers: (() => void)[];
} {
  const overlays: Overlay[] = [];
  const removed: (SVGElement | HTMLElement)[] = [];
  const openHandlers: (() => void)[] = [];
  const hasItem = opts.hasItem ?? true;
  return {
    overlays,
    removed,
    openHandlers,
    addOverlay: (o) => overlays.push(o as Overlay),
    removeOverlay: (el) => removed.push(el),
    world: { getItemAt: () => (hasItem ? { getBounds: () => ({ x: 0, y: 0, width: 1, height: 1 }) } : undefined) },
    // Identity rect — the gate.test.ts idiom (imageToViewportRectangle(x,y,w,h) → {x,y,w,h}).
    viewport: { imageToViewportRectangle: (x, y, w, h) => ({ x, y, w, h }) },
    addOnceHandler: (name, handler) => { if (name === "open") openHandlers.push(handler); },
  };
}
