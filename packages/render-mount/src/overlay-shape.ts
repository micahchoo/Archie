// The PURE selector → overlay-geometry descriptor, shared by every overlay layer that draws a
// region (read-overlay.ts's per-annotation shapes, selection-halo.ts's ring), so the halo can use
// the vocabulary gate without importing a RENDERER.

import type { ContentSize } from "./fitbounds.js";
import type { DrawTool } from "./surface.js";
import {
  parseFragmentXYWH,
  parseMediaFragment,
  isPlainShape,
  shapeOf,
  selectorOf,
  type AnnotationLike,
  svgOfOutline,
  type Outline,
  type Box,
  type Point,
  type W3CSelector,
} from "@render/core";

/** The geometry-only descriptor an SVG overlay layer draws (NO DOM). */
export type OverlayShape =
  | { kind: "rect"; box: Box }
  | ({ kind: "polygon" } & Outline);

/** What a selector shows, or null when it cannot be read (a note with it is only in the list). */
export function overlayShapeFor(selector: W3CSelector): OverlayShape | null {
  if (selector.type === "FragmentSelector") {
    const box = parseFragmentXYWH(selector.value);
    return box ? { kind: "rect", box } : null;
  }
  const outline = shapeOf(selector.value);
  return outline && { kind: "polygon", ...outline };
}

/** A note with its place in percent, as a note with that place in pixels of the opened picture (Media Fragments URI 1.0, 4.2.2).
 *  All that draws, frames or finds a mark reads pixels. The stored note keeps its percent. */
export function inPixels<T>(note: T, size: ContentSize | undefined): T {
  const selector = selectorOf(note as AnnotationLike);
  if (!size || selector?.type !== "FragmentSelector") return note;
  const { box, unit } = parseMediaFragment(selector.value);
  if (!box || unit !== "percent") return note;
  const x = size.width / 100, y = size.height / 100;
  const value = valueOfShape({ kind: "rect", box: { x: box.x * x, y: box.y * y, w: box.w * x, h: box.h * y } });
  return { ...note, target: { ...(note as { target: object }).target, selector: { ...selector, value } } };
}

/** A note for the drawing engine: a shape that other programs wrote goes there as its outline, because the engine reads
 *  relative paths and most transforms wrongly. The same note when it needs no other form. Null when its place cannot be drawn: the engine throws
 *  at such a place (a percent without a size, a <text>), and then it shows no note of the picture. */
export function forEngine<T>(note: T): T | null {
  const selector = selectorOf(note as AnnotationLike);
  if (!selector) return note;
  const shape = overlayShapeFor(selector);
  if (!shape) return null;
  return !isPlainShape(selector) ? { ...note, target: { ...(note as { target: object }).target, selector: { ...selector, value: valueOfShape(shape) } } } : note;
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

/** The place that a person without a mouse gets, to move and to reshape: a third of what is on the screen, in the middle.
 *  Null when no part of the picture is there. */
export function middlePlace(tool: DrawTool, seen: Box, size: ContentSize | undefined): OverlayShape | null {
  const { box } = clipShape({ kind: "rect", box: seen }, size) as OverlayShape & { kind: "rect" };
  const place: OverlayShape = { kind: "rect", box: { x: box.x + box.w / 3, y: box.y + box.h / 3, w: box.w / 3, h: box.h / 3 } };
  if (isFlat(place)) return null;
  if (tool === "rectangle") return place;
  const { x, y, w, h } = place.box;
  return { kind: "polygon", points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] };
}

const at = (n: number) => String(Math.round(n * 100) / 100);

/** The selector value that `overlayShapeFor` reads as this shape. The same forms as the drawing engine writes. */
export function valueOfShape(shape: OverlayShape): string {
  if (shape.kind === "rect") return `xywh=pixel:${[shape.box.x, shape.box.y, shape.box.w, shape.box.h].map(at).join(",")}`;
  return svgOfOutline(shape);
}
