// Handles at the corners of the open note's outline, so that an author corrects it where it is wrong and keeps the
// rest. Our own, and not the drawing engine's editor: that one catches every drag inside the outline, so the picture
// cannot be moved while a note is open; it adds a handle that turns a box, which our fragments cannot say; and it
// tells of a change only when the note closes.
//
// Each handle is a button of HANDLE px round a small dot: easy to take with a finger, and it covers little. It can
// also be moved with the arrow keys (WCAG 2.5.7: nothing may need a drag).

import { overlayShapeFor, valueOfShape, type OverlayShape } from "./overlay-shape.js";
import type { OverlayView } from "./read-overlay.js";
import { selectorOf, type AnnotationLike, type Point } from "@render/core";

/** The size of what can be taken, in px. WCAG 2.5.8 asks for 24. */
export const HANDLE = 28;
const STEP = 4; // px on screen for one press of an arrow key

export interface OutlineHandlesView extends Pick<OverlayView, "element" | "toScreen" | "onChange"> {
  /** A place in `element`, in image pixels. */
  toImage(x: number, y: number): Point;
}

export interface OutlineHandles {
  /** Put handles on this note's outline, or on none. A note without an outline has none. */
  show(annotation: AnnotationLike | null): void;
  destroy(): void;
}

/** The corners that can be moved, in order round the shape. */
const cornersOf = (shape: OverlayShape): Point[] => {
  if (shape.kind === "polygon") return shape.points;
  const { x, y, w, h } = shape.box;
  return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
};

/** `shape` with corner `i` at `to`. The opposite corner of a box stays, and a box can be turned inside out. */
export function moveCorner(shape: OverlayShape, i: number, to: Point): OverlayShape {
  if (shape.kind === "polygon") return { kind: "polygon", points: shape.points.map((p, j) => (j === i ? to : p)) };
  const fixed = cornersOf(shape)[(i + 2) % 4]!;
  return { kind: "rect", box: { x: Math.min(fixed.x, to.x), y: Math.min(fixed.y, to.y), w: Math.abs(to.x - fixed.x), h: Math.abs(to.y - fixed.y) } };
}

const isFlat = (shape: OverlayShape): boolean => {
  const at = cornersOf(shape), xs = at.map((p) => p.x), ys = at.map((p) => p.y);
  return Math.max(...xs) - Math.min(...xs) < 1 || Math.max(...ys) - Math.min(...ys) < 1;
};

/**
 * `onmove` hears the shape while a corner moves, for the host to draw. `onchange` hears the annotation once, with its
 * new selector, when the corner is let go. A press that moves nothing, and Escape, change nothing.
 */
export function createOutlineHandles(view: OutlineHandlesView, on: {
  move: (id: string, shape: OverlayShape) => void;
  change: (annotation: AnnotationLike) => void;
}): OutlineHandles {
  let note: AnnotationLike | null = null;
  let shape: OverlayShape | null = null; // as it is on screen
  let stored: OverlayShape | null = null;
  let held: { i: number; dx: number; dy: number } | null = null;
  let buttons: HTMLButtonElement[] = [];

  const layer = document.createElement("div");
  layer.className = "archie-outline-handles";
  // The layer is as large as the picture and catches nothing; only the handles do. PIXI, which paints the marks, puts a
  // sheet with z-index 2 over the picture at each Tab key, until the mouse moves: the handles stand above it.
  Object.assign(layer.style, { position: "absolute", inset: "0", overflow: "hidden", pointerEvents: "none", zIndex: "3" });
  view.element.append(layer);

  const place = (): void => {
    if (!shape) return;
    cornersOf(shape).forEach((p, i) => {
      const at = view.toScreen(p.x, p.y), b = buttons[i];
      if (b) b.style.transform = `translate(${at.x - HANDLE / 2}px, ${at.y - HANDLE / 2}px)`;
    });
  };
  const draw = (next: OverlayShape): void => {
    shape = next;
    on.move(note!.id!, next);
    place();
  };
  const commit = (): void => {
    if (!note || !shape || !stored) return;
    const value = valueOfShape(shape);
    if (value === valueOfShape(stored)) return;
    if (isFlat(shape)) return draw(stored); // nothing is left of it: the author let go on the wrong place
    stored = shape;
    const target = note.target as { selector: unknown };
    const own = Array.isArray(target.selector) ? target.selector[0] : target.selector;
    note = { ...note, target: { ...target, selector: { ...(own as object), value } } };
    on.change(note);
  };

  const handle = (i: number, of: number): HTMLButtonElement => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "archie-outline-handle";
    b.setAttribute("aria-label", `Corner ${i + 1} of ${of} of the outline. Move it with the arrow keys.`);
    Object.assign(b.style, {
      position: "absolute", left: "0", top: "0", width: `${HANDLE}px`, height: `${HANDLE}px`, padding: "0", border: "0", borderRadius: "50%",
      background: "radial-gradient(circle, #fff 0 5px, #1a1a1a 5.5px 6.5px, transparent 7px)", cursor: "move", pointerEvents: "auto", touchAction: "none",
    });
    b.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.stopPropagation(); // else the picture moves too
      b.setPointerCapture(e.pointerId);
      const box = view.element.getBoundingClientRect(), p = cornersOf(shape!)[i]!, at = view.toScreen(p.x, p.y);
      held = { i, dx: at.x - (e.clientX - box.left), dy: at.y - (e.clientY - box.top) }; // the corner does not jump to the pointer
    });
    b.addEventListener("pointermove", (e) => {
      if (held?.i !== i) return;
      const box = view.element.getBoundingClientRect();
      draw(moveCorner(stored!, i, view.toImage(e.clientX - box.left + held.dx, e.clientY - box.top + held.dy)));
    });
    b.addEventListener("pointerup", () => { if (held?.i === i) { held = null; commit(); } });
    b.addEventListener("pointercancel", () => { if (held?.i === i) { held = null; draw(stored!); } });
    b.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && (held || shape !== stored)) { e.preventDefault(); e.stopPropagation(); held = null; draw(stored!); return; }
      const dx = e.key === "ArrowLeft" ? -STEP : e.key === "ArrowRight" ? STEP : 0, dy = e.key === "ArrowUp" ? -STEP : e.key === "ArrowDown" ? STEP : 0;
      if (!(dx || dy) || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation(); // the picture has these keys too
      const p = cornersOf(shape!)[i]!, at = view.toScreen(p.x, p.y);
      // From the shape as it is, so that one press adds to the one before. A box that is turned inside out would give
      // the corner another number under the keys, so there it stops.
      const next = moveCorner(shape!, i, view.toImage(at.x + dx, at.y + dy)), now = cornersOf(next)[i]!;
      if (shape!.kind === "rect" && Math.hypot(view.toScreen(now.x, now.y).x - at.x - dx, view.toScreen(now.x, now.y).y - at.y - dy) > 1) return;
      draw(next);
    });
    b.addEventListener("keyup", (e) => { if (e.key.startsWith("Arrow")) commit(); }); // one change for a key that is held
    b.addEventListener("blur", () => { if (!held) commit(); });
    return b;
  };

  view.onChange(place);

  return {
    show(annotation) {
      const selector = annotation && selectorOf(annotation);
      const next = selector ? overlayShapeFor(selector) : null;
      if (held && annotation?.id === note?.id) return; // the author has it in hand
      const same = next && shape && note?.id === annotation?.id && cornersOf(next).length === buttons.length;
      note = annotation;
      shape = stored = next;
      if (!same) { // else the buttons stay, and with them the focus
        held = null;
        layer.replaceChildren();
        const n = next ? cornersOf(next).length : 0;
        buttons = Array.from({ length: n }, (_, i) => handle(i, n));
        layer.append(...buttons);
      }
      place();
    },
    destroy: () => layer.remove(),
  };
}
