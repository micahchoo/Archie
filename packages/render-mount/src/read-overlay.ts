// ReadOnlyOverlay — the marks of the read-only mount, as DOM SVG (ADR-0019: no Annotorious/PixiJS, no
// unsafe-eval). Built with `document.createElementNS` + `setAttribute` ONLY — NEVER `innerHTML`/`DOMParser`
// (ADR-0019 §Consequences security bullet; the standing §5.2 assertion).
//
// ONE <svg> over the canvas holds every mark, in one <g> whose transform is the camera. A camera frame then
// writes one attribute, whatever the number of notes. One OSD overlay per mark made OSD write four style
// properties per mark per frame, and the browser lay all of them out again: at 300 notes that was twice the
// work of the drawing engine it replaces, with frames of 50 ms.
//
// Geometry is pure (render-core/geometry/selector.ts): selector VALUES reach the parsers ONLY (they extract
// numbers), so the raw SvgSelector string never touches the DOM as markup. The v1-shape vocab gate
// (rect+polygon only) is applied by `overlayShapeFor` (overlay-shape.ts): anything else → null.

import { overlayBBox, shapeElement, capLabel, isFocusVisible, NS } from "./overlay-core.js";
import { overlayShapeFor, type OverlayShape } from "./overlay-shape.js";
import type { MarkerStyle } from "./surface.js";
import { drawPin } from "./pin.js";
import {
  PIN_RADIUS,
  commentOfAnnotation,
  selectorOf,
  stripMarkdown,
  type AnnotationLike,
  type Box,
  type Point,
  type W3CAnnotation,
} from "@render/core";

/** Arrow keys → a step within the roving mark set (V45). Both axes move, because the marks are scattered over
 *  an image rather than laid out in a line — a reader pressing Down on a picture means "the next one", and
 *  guessing at spatial order would be worse than honest sequence order. */
const ROVE_KEYS: Record<string, number | undefined> = {
  ArrowRight: 1, ArrowDown: 1,
  ArrowLeft: -1, ArrowUp: -1,
};

/** Per-annotation style: annotation id + the annotation itself (per-note emphasis lives there) → the mark's
 *  style, or undefined for the default look. */
export type StyleFor = (annotationId: string, annotation: W3CAnnotation) => MarkerStyle | undefined;

/** The picture under the marks: where its pixels are on screen, and what a pointer does on it. */
export interface OverlayView {
  /** The element that shows the picture. The marks go into it, so a drag or a wheel on a mark reaches it too. */
  element: HTMLElement;
  /** An image pixel's place in `element`, now. */
  toScreen(x: number, y: number): Point;
  /** Called in each frame in which the picture was drawn. */
  onChange(cb: () => void): void;
  /** Called for a press and release in one place, in `element` px. `slack` = how far off a finger or a mouse may be. */
  onTap(cb: (at: Point, slack: number) => void): void;
}

export interface ReadOnlyOverlayController {
  /** Replace the drawn marks with those of `annotations` (degenerate → skipped LOUDLY). A mark that stays keeps
   *  its element, and so the keyboard focus. */
  setAnnotations(annotations: W3CAnnotation[]): void;
  /** Style the marks, those drawn now and later. Undefined → the default look. */
  setStyle(styleFor: StyleFor | undefined): void;
  /** Subscribe to user selection: a tap, Enter or Space. Null = a tap beside every mark. Returns unsubscribe. */
  onSelect(cb: (id: string | null) => void): () => void;
  /** Remove all drawn marks. */
  clear(): void;
}

export interface ReadOnlyOverlayOptions {
  /** The style of the marks from the first draw on. See `setStyle`. */
  styleFor?: StyleFor;
  /** The arrow keys moved the focus to this mark. The focus itself scrolls nothing (see `rove`), so the
   *  caller, who owns the camera, brings a mark that is outside the picture's frame into it. */
  onRove?: (annotationId: string, mark: SVGElement) => void;
}

/**
 * A mark's accessible name (Archie-9413): the FIRST line of the note whose PLAIN text is non-empty, so a mark
 * announces a human name. "First non-empty AFTER stripping" matters: a note that OPENS with a markdown-only
 * line (an image, say) still announces its real text below. NEVER from selector values. A note with no plain
 * text falls back to its id.
 */
export function markLabel(annotation: W3CAnnotation): string {
  for (const line of commentOfAnnotation(annotation).split("\n")) {
    const label = stripMarkdown(line);
    if (label.length > 0) return capLabel(label);
  }
  return capLabel(`annotation ${String((annotation as AnnotationLike).id ?? "")}`);
}

/** Twice the signed area of a polygon, from its corners. */
const doubleArea = (points: readonly Point[]): number =>
  points.reduce((sum, p, i) => {
    const q = points[(i + 1) % points.length]!;
    return sum + p.x * q.y - q.x * p.y;
  }, 0);

/** True when `at` is inside the shape, or closer to it than `slack` (all in image pixels). */
export function shapeContains(shape: OverlayShape, at: Point, slack: number): boolean {
  const box = overlayBBox(shape);
  if (at.x < box.x - slack || at.x > box.x + box.w + slack || at.y < box.y - slack || at.y > box.y + box.h + slack) return false;
  if (shape.kind === "rect") return true;
  let inside = false;
  for (let i = 0; i < shape.points.length; i++) {
    const p = shape.points[i]!, q = shape.points[(i + 1) % shape.points.length]!;
    if (p.y > at.y !== q.y > at.y && at.x < ((q.x - p.x) * (at.y - p.y)) / (q.y - p.y) + p.x) inside = !inside;
    const dx = q.x - p.x, dy = q.y - p.y;
    const t = Math.min(1, Math.max(0, ((at.x - p.x) * dx + (at.y - p.y) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(at.x - p.x - t * dx, at.y - p.y - t * dy) <= slack) return true;
  }
  return inside;
}

interface Mark {
  key: string;
  id: string;
  annotation: W3CAnnotation;
  shape: OverlayShape;
  box: Box;
  area: number;
  el: SVGElement;
  style: MarkerStyle | undefined;
  pin: SVGElement | undefined;
  /** Where the pin stands on screen. */
  pinned: Point;
}

const STROKE_WIDTH = 1.5;

/** Counts the marks of the whole page: a page can show several images, and an id must be the only one. */
let seq = 0;

/**
 * Create the marks layer over `view`. State (the marks, the subscribers) lives in this closure — ONE writer.
 */
export function createReadOnlyOverlay(view: OverlayView, options: ReadOnlyOverlayOptions = {}): ReadOnlyOverlayController {
  let styleFor = options.styleFor;
  let marks: Mark[] = []; // in the order of the notes: "next" means the next note as authored
  let focused: Mark | undefined;
  const selectSubs = new Set<(id: string | null) => void>();
  const emitSelect = (id: string | null): void => {
    for (const cb of selectSubs) cb(id);
  };

  const svg = document.createElementNS(NS, "svg");
  Object.assign(svg.style, {
    position: "absolute", left: "0", top: "0", width: "100%", height: "100%", overflow: "hidden",
    pointerEvents: "none", // only the marks are in the hit path: the pointer cursor, and assistive technology
  } as Partial<CSSStyleDeclaration>);
  const camera = document.createElementNS(NS, "g");
  // The keyboard's ring, round the mark's box in SCREEN px: a CSS outline would be scaled with the camera. A
  // bright line on a dark one stays legible on any tile, and no host page can reset it (Archie-09a0).
  const ring = document.createElementNS(NS, "g");
  ring.setAttribute("class", "archie-mark-focus");
  ring.setAttribute("aria-hidden", "true");
  for (const [stroke, width] of [["rgba(0,0,0,0.55)", "6"], ["#fff", "2"]] as const) {
    const line = document.createElementNS(NS, "rect");
    line.setAttribute("fill", "none");
    line.setAttribute("stroke", stroke);
    line.setAttribute("stroke-width", width);
    ring.append(line);
  }
  // The pins keep their size on screen, so they stand outside the camera and each is placed by itself.
  const pins = document.createElementNS(NS, "g");
  pins.setAttribute("aria-hidden", "true"); // the mark carries the name
  svg.append(camera, pins);
  view.element.append(svg);

  /** The camera as an SVG matrix. From three points, so that OSD's rotate key works as well. */
  const matrix = (): [a: number, b: number, c: number, d: number, e: number, f: number] => {
    const o = view.toScreen(0, 0), x = view.toScreen(1000, 0), y = view.toScreen(0, 1000);
    return [(x.x - o.x) / 1000, (x.y - o.y) / 1000, (y.x - o.x) / 1000, (y.y - o.y) / 1000, o.x, o.y];
  };

  /** The four corners of a mark's box on screen. */
  const cornersOf = ({ x, y, w, h }: Box, [a, b, c, d, e, f] = matrix()): Point[] => {
    return [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([px, py]) => ({ x: a * px! + c * py! + e, y: b * px! + d * py! + f }));
  };
  /** The mark's top left corner, or, when that is outside the frame, the place on the edge nearest to it. */
  const pinAt = (mark: Mark, now = matrix()): Point => {
    const corners = cornersOf(mark.box, now);
    const start = (at: number[]) => { const from = Math.min(...at); return from < PIN_RADIUS && Math.max(...at) > 2 * PIN_RADIUS ? PIN_RADIUS + 2 : from; };
    return { x: start(corners.map((p) => p.x)), y: start(corners.map((p) => p.y)) };
  };
  const placePins = (now = matrix()): void => {
    const before: Mark[] = [];
    for (const mark of marks) {
      if (!mark.pin) continue;
      const at = pinAt(mark, now);
      // Two readings of one place: their pins stand side by side. Within ONE reading a far camera piles many pins
      // up, and a row of them would lead away from their marks, so those stay.
      const covers = (m: Mark) => m.style?.pin?.shape !== mark.style?.pin?.shape && Math.hypot(m.pinned.x - at.x, m.pinned.y - at.y) < PIN_RADIUS;
      while (before.some(covers)) at.x += 2 * PIN_RADIUS + 2;
      mark.pinned = at;
      before.push(mark);
      mark.pin.setAttribute("transform", `translate(${at.x} ${at.y})`);
    }
  };

  const placeRing = (): void => {
    if (!focused) { ring.remove(); return; }
    const corners = cornersOf(focused.box);
    const left = Math.min(...corners.map((p) => p.x)) - 3, top = Math.min(...corners.map((p) => p.y)) - 3;
    for (const line of ring.children) {
      line.setAttribute("x", String(left));
      line.setAttribute("y", String(top));
      line.setAttribute("width", String(Math.max(...corners.map((p) => p.x)) + 3 - left));
      line.setAttribute("height", String(Math.max(...corners.map((p) => p.y)) + 3 - top));
    }
    if (!ring.isConnected) svg.append(ring);
  };

  let placed = "";
  const place = (): void => {
    const now = matrix();
    const next = `matrix(${now.join(" ")})`;
    if (next === placed) return; // a tile arrived; the camera did not move
    placed = next;
    camera.setAttribute("transform", next);
    placePins(now);
    if (focused) placeRing();
  };
  view.onChange(place);

  view.onTap((at, slack) => {
    // A pin lies over the marks, half outside its own.
    const pinned = marks.filter((m) => m.pin && Math.hypot(m.pinned.x - at.x, m.pinned.y - at.y) <= PIN_RADIUS + slack).pop();
    if (pinned) { emitSelect(pinned.id); return; }
    const [a, b, c, d, e, f] = matrix();
    const det = a * d - b * c;
    if (!det) return;
    const p = { x: (d * (at.x - e) - c * (at.y - f)) / det, y: (a * (at.y - f) - b * (at.x - e)) / det };
    const margin = slack / Math.sqrt(Math.abs(det));
    // Of the marks under one tap the SMALLEST wins: a detail inside a larger region is reachable, whatever the
    // order of the notes. The drawing engine follows the same rule.
    let hit: Mark | undefined;
    for (const m of marks) if ((!hit || m.area < hit.area) && shapeContains(m.shape, p, margin)) hit = m;
    emitSelect(hit?.id ?? null);
  });

  /** Move the focus by `step` within the marks, wrapping, and hand the tab stop to the new one. */
  const rove = (from: Mark, step: number): void => {
    if (marks.length < 2) return;
    const next = marks[(marks.indexOf(from) + step + marks.length) % marks.length]!;
    for (const m of marks) m.el.setAttribute("tabindex", m === next ? "0" : "-1");
    // A plain focus() scrolls every ancestor to show the mark: the page that holds the embed, and OSD's own
    // clipped box, which then stays shifted against its camera.
    next.el.focus({ preventScroll: true });
    options.onRove?.(next.id, next.el);
  };

  const applyStyle = (mark: Mark): void => {
    const style = styleFor?.(mark.id, mark.annotation);
    const was = mark.style;
    if (style?.pin?.text !== was?.pin?.text || style?.pin?.shape !== was?.pin?.shape || style?.stroke !== was?.stroke) {
      mark.pin?.remove();
      mark.pin = style?.pin && drawPin(style.pin, style.stroke ?? "currentColor");
      if (mark.pin) pins.append(mark.pin);
    }
    mark.style = style;
    if (style && was && style.fill === was.fill && style.fillOpacity === was.fillOpacity && style.stroke === was.stroke
      && style.strokeOpacity === was.strokeOpacity && style.strokeWidth === was.strokeWidth) return;
    const { el } = mark;
    // The hue rides on `color`, so that a mark without a style of its own takes the host's.
    el.style.color = style?.stroke ?? "";
    el.setAttribute("stroke", "currentColor");
    el.setAttribute("stroke-width", String(style?.strokeWidth ?? STROKE_WIDTH));
    el.setAttribute("stroke-opacity", String(style?.strokeOpacity ?? 1));
    el.setAttribute("fill", style?.fill ?? "none");
    el.setAttribute("fill-opacity", String(style?.fillOpacity ?? 1));
  };

  const createMark = (key: string, id: string, shape: OverlayShape, annotation: W3CAnnotation): Mark => {
    const box = overlayBBox(shape);
    // The geometry has its origin at the corner of its own box, and a transform puts it on the image. The browser
    // multiplies the transforms with full precision, but paints with 32-bit floats: the pixels of a world map
    // are too many for those.
    const el = shapeElement(shape, box);
    el.id = `archie-region-${seq++}`;
    el.setAttribute("transform", `translate(${box.x} ${box.y})`);
    el.setAttribute("vector-effect", "non-scaling-stroke");
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", markLabel(annotation));
    el.setAttribute("tabindex", "-1");
    el.style.pointerEvents = "all";
    el.style.cursor = "pointer";
    el.style.outline = "none"; // the ring above takes its place
    const mark: Mark = { key, id, annotation, shape, box, area: shape.kind === "rect" ? box.w * box.h : Math.abs(doubleArea(shape.points)) / 2, el, style: undefined, pin: undefined, pinned: { x: 0, y: 0 } };
    // V45 (Archie-3d55) — a ROVING tabindex, not one stop per mark: a 60-note page would be 60 presses to tab
    // past the image. One stop in the sequence, arrows to move within (ItemColumn.svelte, Archie-c831).
    el.addEventListener("keydown", (e) => {
      const step = ROVE_KEYS[e.key];
      if (step === undefined && e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault(); // Space must select, not scroll the host page; arrows would otherwise pan the image
      e.stopPropagation();
      if (step === undefined) emitSelect(mark.id);
      else rove(mark, step);
    });
    el.addEventListener("focus", () => {
      if (!isFocusVisible(el)) return;
      focused = mark;
      placeRing();
    });
    el.addEventListener("blur", () => {
      if (focused !== mark) return;
      focused = undefined;
      placeRing();
    });
    // A pointer's press goes to the picture, which reports it as a tap; a browser that sends this click as well
    // must not select a second time. Assistive technology activates a button with a click and no press.
    el.addEventListener("click", (e) => {
      if ((e as MouseEvent).detail > 0) return;
      e.stopPropagation();
      emitSelect(mark.id);
    });
    return mark;
  };

  return {
    setAnnotations(annotations: W3CAnnotation[]): void {
      const kept = new Map(marks.map((m) => [m.key, m]));
      const before = marks;
      marks = [];
      for (const ann of annotations) {
        const id = String((ann as AnnotationLike).id ?? "");
        const sel = selectorOf(ann as AnnotationLike);
        const key = `${id}\n${sel?.type}\n${sel?.value}`;
        let mark = kept.get(key);
        if (mark) {
          kept.delete(key);
          if (mark.annotation !== ann) {
            mark.annotation = ann;
            mark.el.setAttribute("aria-label", markLabel(ann));
          }
        } else {
          const shape = sel ? overlayShapeFor(sel) : null;
          if (!shape) {
            // Degenerate / non-v1 geometry — skip LOUDLY (mirrors the drawing mount): a visible divergence
            // beats a silent one. The host's list still shows the note.
            console.warn(`[@render/mount] read-only overlay: record ${id} has no v1 region geometry — shape not rendered`, ann);
            continue;
          }
          mark = createMark(key, id, shape, ann);
        }
        marks.push(mark);
        applyStyle(mark);
      }
      if (marks.length !== before.length || marks.some((m, i) => m !== before[i])) {
        const held = focused;
        camera.replaceChildren(...marks.map((m) => m.el)); // drops the focus, also of a mark that stays
        const stop = marks.find((m) => m.el.getAttribute("tabindex") === "0") ?? marks[0];
        for (const m of marks) m.el.setAttribute("tabindex", m === stop ? "0" : "-1");
        if (held && marks.includes(held)) held.el.focus({ preventScroll: true });
        else if (held) { focused = undefined; placeRing(); }
      }
      for (const gone of kept.values()) gone.pin?.remove();
      place();
      placePins();
    },
    setStyle(next): void {
      styleFor = next;
      for (const m of marks) applyStyle(m);
      placePins();
    },
    onSelect(cb: (id: string | null) => void): () => void {
      selectSubs.add(cb);
      return () => selectSubs.delete(cb);
    },
    clear(): void {
      marks = [];
      focused = undefined;
      camera.replaceChildren();
      pins.replaceChildren();
      placeRing();
    },
  };
}
