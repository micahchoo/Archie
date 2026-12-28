// The PURE selector → overlay-geometry descriptor, shared by every overlay layer that draws a
// region (read-overlay.ts's per-annotation shapes, selection-halo.ts's ring), so the halo can use
// the vocabulary gate without importing a RENDERER.

import type { ContentSize } from "./fitbounds.js";
import {
  parseFragmentXYWH,
  parsePolygonPoints,
  isV1Shape,
  type Box,
  type Point,
  type W3CSelector,
} from "@render/core";

/** The geometry-only descriptor an SVG overlay layer draws (NO DOM). */
export type OverlayShape =
  | { kind: "rect"; box: Box }
  | { kind: "polygon"; points: Point[] };

/**
 * Pure selector → overlay-geometry descriptor. Applies the v1-shape vocab gate ITSELF (rect+polygon
 * only — `isV1Shape`, selector.ts:124) and returns null for anything else, for a degenerate polygon
 * (NaN/empty), or for an unparseable rect. The SVG layers never have to re-check the vocabulary.
 */
export function overlayShapeFor(selector: W3CSelector): OverlayShape | null {
  if (!isV1Shape(selector)) return null; // ellipse/path/circle/line → not v1 → skip
  if (selector.type === "FragmentSelector") {
    const box = parseFragmentXYWH(selector.value);
    return box ? { kind: "rect", box } : null;
  }
  // SvgSelector → polygon (isV1Shape already restricted to Polygon among SVG shapes).
  const points = parsePolygonPoints(selector.value);
  return points ? { kind: "polygon", points } : null;
}

/** The place in a picture of this size that is nearest to `p`. */
export const keepIn = (p: Point, size: ContentSize | undefined): Point =>
  size ? { x: Math.min(size.width, Math.max(0, p.x)), y: Math.min(size.height, Math.max(0, p.y)) } : p;

/** The part of a drawn shape that is on the picture. A hand that draws goes past the edge without looking. */
export function clipShape(shape: OverlayShape, size: ContentSize | undefined): OverlayShape {
  if (shape.kind === "polygon") return { kind: "polygon", points: shape.points.map((p) => keepIn(p, size)) };
  const { x, y, w, h } = shape.box, a = keepIn({ x, y }, size), b = keepIn({ x: x + w, y: y + h }, size);
  return { kind: "rect", box: { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y } };
}

/** Less than one pixel of the picture in one direction: nothing that can be seen. */
export function isFlat(shape: OverlayShape): boolean {
  if (shape.kind === "rect") return shape.box.w < 1 || shape.box.h < 1;
  const xs = shape.points.map((p) => p.x), ys = shape.points.map((p) => p.y);
  return Math.max(...xs) - Math.min(...xs) < 1 || Math.max(...ys) - Math.min(...ys) < 1;
}

const at = (n: number) => String(Math.round(n * 100) / 100);

/** The selector value that `overlayShapeFor` reads as this shape. The same forms as the drawing engine writes. */
export function valueOfShape(shape: OverlayShape): string {
  if (shape.kind === "rect") return `xywh=pixel:${[shape.box.x, shape.box.y, shape.box.w, shape.box.h].map(at).join(",")}`;
  return `<svg><polygon points="${shape.points.map((p) => `${at(p.x)},${at(p.y)}`).join(" ")}" /></svg>`;
}
