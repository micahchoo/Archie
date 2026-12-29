// Pure selector parsing + geometry (spike-0001 module 5, CLEAN-LIFT from anvil
// storage/annotations.ts:19 + annotation-fields.ts:67). All pure: value in, value out —
// no DOM, no Annotorious. The polygon->bbox math is the piece the fitBounds nav contract
// needs (OSD goToTarget is rect-only); the OSD wiring itself lands in @render/mount (Phase 1).

import type { W3CSelector } from "../wadm/types.js";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Point {
  x: number;
  y: number;
}

const XYWH_RE = /^xywh=(?:pixel:)?(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/;

/** Parse a `xywh=pixel:x,y,w,h` (or bare `xywh=x,y,w,h`) media fragment. Null if not a rect. */
export function parseFragmentXYWH(value: string): Box | null {
  const m = value.match(XYWH_RE);
  if (!m) return null;
  const [x, y, w, h] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if ([x, y, w, h].some((n) => !Number.isFinite(n))) return null;
  return { x, y, w, h };
}

export interface Outline {
  /** Round the shape. With `parts`: round one after the other, there and back between them, so that a hole is outside. */
  points: Point[];
  /** When there is more than one: a shape with a hole, or some shapes. */
  parts?: Point[][];
  /** A line, whose end does not go back to its start. */
  isOpen?: true;
}

/** A box or one outline, written as Archie writes it. The drawing engine shows it where it is, and it can be edited. */
export const isPlainShape = (selector: W3CSelector): boolean =>
  selector.type === "FragmentSelector" || /^\s*(<svg\b[^>]*>\s*)?<polygon\b(?![^>]*\stransform\s*=)[^>]*>\s*(<\/polygon>\s*)?(<\/svg>\s*)?$/.test(selector.value);

/** Null when it is degenerate (NaN, or fewer than three points). */
function plainOutline(svg: string): Outline | null {
  const m = svg.match(/\bpoints\s*=\s*(?:"([^"]*)"|'([^']*)')/), raw = (m?.[1] ?? m?.[2] ?? "").trim();
  const nums = raw.split(/[\s,]+/).map(Number);
  if (raw === "" || nums.length < 6 || nums.length % 2 !== 0 || nums.some((n) => !Number.isFinite(n))) return null;
  return { points: Array.from({ length: nums.length / 2 }, (_, i) => ({ x: nums[2 * i]!, y: nums[2 * i + 1]! })) };
}

let readForeign: ((svg: string) => Outline | null) | undefined;
/** Give the reader for shapes that Archie does not write (`outlineOf`). It is 2.5 KB, and few exhibits need it. */
export const readShapesWith = (read: typeof readForeign): void => { readForeign = read; };

/** The one reading of an SVG selector value: what is shown, framed, measured and turned to a place on a map comes from it. */
export const shapeOf = (svg: string): Outline | null => (isPlainShape({ type: "SvgSelector", value: svg }) ? plainOutline(svg) : readForeign?.(svg) ?? null);

/** The points round what an SVG selector value shows. Null if it cannot be read. */
export const parsePolygonPoints = (svg: string): Point[] | null => shapeOf(svg)?.points ?? null;

const at = (n: number) => String(Math.round(n * 100) / 100);
/** The SVG selector that `shapeOf` reads as this outline, in the forms that the drawing engine reads. */
export function svgOfOutline({ points, parts, isOpen }: Outline): string {
  if (!parts && !isOpen) return `<svg><polygon points="${points.map((p) => `${at(p.x)},${at(p.y)}`).join(" ")}" /></svg>`;
  const d = (parts ?? [points]).map((part) => `M ${part.map((p) => `${at(p.x)} ${at(p.y)}`).join(" L ")}${isOpen ? "" : " Z"}`).join(" ");
  return `<svg><path ${parts ? 'fill-rule="evenodd" ' : ""}d="${d}" /></svg>`;
}

/** Axis-aligned bounding box of a point set. Null if empty. */
export function polygonBBox(points: Point[]): Box | null {
  if (points.length === 0) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** A WADM-shaped annotation as Annotorious emits it — the minimal structural surface `selectorOf`
 *  reads (id for lookup, target for the selector). */
export interface AnnotationLike {
  id?: string;
  target?: unknown;
}

/**
 * Extract a v1 WADM selector (rect/polygon) from a (possibly Annotorious-shaped) annotation: read
 * `ann.target.selector`, take `[0]` if it's an array, accept only a `FragmentSelector`/`SvgSelector`
 * with a string `value`, else null. The canonical home (@render/core) for the selector extraction the
 * viewer + @render/mount both need — pure (only W3CSelector, no OpenSeadragon/Annotorious dependency).
 */
export function selectorOf(ann: AnnotationLike | undefined): W3CSelector | null {
  const target = (ann as { target?: { selector?: unknown } } | undefined)?.target;
  const raw = Array.isArray(target?.selector) ? target?.selector[0] : target?.selector;
  const s = raw as { type?: unknown; value?: unknown } | undefined;
  if (s && (s.type === "FragmentSelector" || s.type === "SvgSelector") && typeof s.value === "string") {
    return { type: s.type, value: s.value } as W3CSelector;
  }
  return null;
}

/** Unify a v1 selector (rect or polygon) to a bounding box — the fitBounds input. */
export function selectorBBox(selector: W3CSelector): Box | null {
  if (selector.type === "FragmentSelector") return parseFragmentXYWH(selector.value);
  const points = parsePolygonPoints(selector.value);
  return points ? polygonBBox(points) : null;
}

/**
 * Degenerate-selector guard (anvil annotations.ts:19). Annotorious drawing tools can emit
 * empty path d="", polygon points="" / points="NaN". Four-layer defence in anvil; this is
 * the pure predicate. Operates on the selector VALUE string.
 */
export function isDegenerateSelectorValue(value: string | undefined): boolean {
  if (typeof value !== "string") return false;
  if (/<path\s[^>]*\bd=(""|'')/.test(value)) return true;
  if (/<polygon\s[^>]*\bpoints=(""|'')/.test(value)) return true;
  if (/\bNaN\b/.test(value)) return true;
  return false;
}

/**
 * Degenerate-TARGET guard at the log boundary (worklist 0.2): does any selector on this target
 * carry empty/NaN geometry? A target with NO selector is fine (a whole-canvas / Library / Exhibit
 * note). Used by AnnotationSession to refuse degenerate geometry BEFORE it enters the append-only
 * log — the log is the one writer, so a record it holds must always be renderable.
 */
export function isDegenerateTarget(target: string | { selector?: { value?: unknown } | Array<{ value?: unknown }> } | undefined): boolean {
  if (!target || typeof target === "string") return false; // a bare IRI target (Library/Exhibit note) has no geometry
  const sels = Array.isArray(target.selector) ? target.selector : target.selector ? [target.selector] : [];
  return sels.some((s) => isDegenerateSelectorValue(typeof s.value === "string" ? s.value : undefined));
}

export type ShapeLabel = "Rect" | "Polygon" | "Ellipse" | "Circle" | "Path" | "Line" | "SVG" | "?";

/** Human-readable shape of a selector (anvil annotation-fields.ts:67). */
export function shapeLabel(selector: W3CSelector): ShapeLabel {
  if (selector.type === "FragmentSelector") return "Rect";
  const v = selector.value;
  if (v.includes("<polygon")) return "Polygon";
  if (v.includes("<ellipse")) return "Ellipse";
  if (v.includes("<circle")) return "Circle";
  if (v.includes("<path")) return "Path";
  if (v.includes("<line")) return "Line";
  return "SVG";
}
