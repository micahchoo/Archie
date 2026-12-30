// Handles at the corners of the open note's outline, so that an author corrects it where it is wrong and keeps the
// rest, and a grip that moves all of it: the outline itself, or the button under it. Our own, and not the drawing engine's editor: that one catches every drag inside the outline, so the picture
// cannot be moved while a note is open; it adds a handle that turns a box, which our fragments cannot say; and it
// tells of a change only when the note closes.
//
// Each handle is a button of HANDLE px round a small dot: easy to take with a finger, and it covers little. It can
// also be moved with the arrow keys (WCAG 2.5.7: nothing may need a drag).
//
// A drag INSIDE the outline moves the picture, always: a mark can fill the window, and nobody may move it by accident.
// Excalidraw takes a shape without a fill by its line only, too. A finger has no cursor that says what it will take, so
// for a finger the line is picture as well, and the button is the grip.

import { isFlat, keepIn, overlayShapeFor, valueOfShape, type OverlayShape } from "./overlay-shape.js";
import type { ContentSize } from "./fitbounds.js";
import type { OverlayView } from "./read-overlay.js";
import { overlayBBox, NS } from "./overlay-core.js";
import { selectorOf, type AnnotationLike, type Point } from "@render/core";

export { inPixels } from "./overlay-shape.js"; // for a view that has its places in percent

/** The size of what can be taken, in px. WCAG 2.5.8 asks for 24. */
export const HANDLE = 28;
const GRIP = 14; // px across the line of the outline, where the mouse takes it
const SLACK = 3; // px: a press that moves less is a slip of the hand, and no move
const STEP = 4; // px on screen for one press of an arrow key

export interface OutlineHandlesView extends Pick<OverlayView, "element" | "toScreen" | "onChange"> {
  /** A place in `element`, in image pixels. */
  toImage(x: number, y: number): Point;
  /** The picture's size in its own pixels. A mark is not moved out of it. */
  size?(): ContentSize | undefined;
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

/** `shape` at another place, `by` away, but not further out of a picture of this size. */
export function moveShape(shape: OverlayShape, by: Point, size?: ContentSize): OverlayShape {
  const box = overlayBBox(shape);
  const keep = (d: number, from: number, to: number, end: number | undefined) =>
    end === undefined ? d : Math.max(Math.min(0, -from), Math.min(Math.max(0, end - to), d));
  const x = keep(by.x, box.x, box.x + box.w, size?.width), y = keep(by.y, box.y, box.y + box.h, size?.height);
  return shape.kind === "polygon"
    ? { kind: "polygon", points: shape.points.map((p) => ({ x: p.x + x, y: p.y + y })) }
    : { kind: "rect", box: { ...box, x: box.x + x, y: box.y + y } };
}

/** What is in the hand: one corner, or the whole outline. */
type Part = number | "all";
const placeOf = (shape: OverlayShape, part: Part): Point => (part === "all" ? overlayBBox(shape) : cornersOf(shape)[part]!);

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
  const isMoved = (): boolean => !!shape && !!stored && valueOfShape(shape) !== valueOfShape(stored);
  let held: { part: Part; dx: number; dy: number; from: Point; moves: boolean } | null = null;
  let buttons: HTMLButtonElement[] = []; // one for each corner
  let line: SVGPolygonElement | null = null, mover: HTMLButtonElement | null = null;

  const layer = document.createElement("div");
  layer.className = "archie-outline-handles";
  // The layer is as large as the picture and catches nothing; only the handles do. `clip`, because a layer that is
  // merely `hidden` scrolls to a handle outside it that gets the focus. PIXI, which paints the marks, puts a
  // sheet with z-index 2 over the picture at each Tab key, until the mouse moves: the handles stand above it.
  Object.assign(layer.style, { position: "absolute", inset: "0", overflow: "clip", pointerEvents: "none", zIndex: "3" });
  view.element.append(layer);

  const place = (): void => {
    if (!shape) return;
    cornersOf(shape).forEach((p, i) => {
      const at = view.toScreen(p.x, p.y), b = buttons[i];
      if (b) b.style.transform = `translate(${at.x - HANDLE / 2}px, ${at.y - HANDLE / 2}px)`;
    });
    line?.setAttribute("points", cornersOf(shape).map((p) => { const at = view.toScreen(p.x, p.y); return `${at.x},${at.y}`; }).join(" "));
    if (!mover) return;
    // Under the outline, or over it when there is no room. Inside it the picture is taken, so only an outline that fills
    // the height has it there: a control that is cut at the edge is worse.
    const box = overlayBBox(shape), a = view.toScreen(box.x, box.y), b = view.toScreen(box.x + box.w, box.y + box.h);
    const under = b.y + HANDLE, over = a.y - HANDLE, room = view.element.clientHeight - HANDLE / 2;
    const fills = under > room && over <= HANDLE / 2 && a.y < room;
    const y = fills ? room : under > room ? over : under;
    mover.style.transform = `translate(${(a.x + b.x) / 2 - HANDLE / 2}px, ${y - HANDLE / 2}px)`;
  };
  const draw = (next: OverlayShape): void => {
    shape = next;
    on.move(note!.id!, next);
    place();
  };
  const commit = (): void => {
    if (!note || !shape || !stored) return;
    if (!isMoved()) return;
    if (isFlat(shape)) return draw(stored); // nothing is left of it: the author let go on the wrong place
    stored = shape;
    const target = note.target as { selector: unknown };
    const own = Array.isArray(target.selector) ? target.selector[0] : target.selector;
    note = { ...note, target: { ...target, selector: { ...(own as object), value: valueOfShape(shape) } } };
    on.change(note);
  };

  const moved = (from: OverlayShape, part: Part, to: Point): OverlayShape => {
    if (part !== "all") return moveCorner(from, part, keepIn(to, view.size?.()));
    const at = placeOf(from, part);
    return moveShape(from, { x: to.x - at.x, y: to.y - at.y }, view.size?.());
  };

  const button = (label: string): HTMLButtonElement => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "archie-outline-handle";
    b.setAttribute("aria-label", label);
    Object.assign(b.style, {
      position: "absolute", left: "0", top: "0", width: `${HANDLE}px`, height: `${HANDLE}px`, padding: "0", border: "0", borderRadius: "50%",
      background: "radial-gradient(circle, #fff 0 5px, #1a1a1a 5.5px 6.5px, transparent 7px)", cursor: "move", pointerEvents: "auto", touchAction: "none",
    });
    return b;
  };

  /** Let the pointer move that part with this element. */
  const drags = <T extends HTMLElement | SVGElement>(b: T, part: Part, finger = true): T => {
    b.addEventListener("mousedown", (e) => e.preventDefault()); // the focus stays in the text: the author writes on after the drag
    b.addEventListener("pointerdown", (event) => {
      const e = event as PointerEvent;
      if (e.button !== 0 || (!finger && e.pointerType === "touch")) return;
      e.stopPropagation(); // else the picture moves too
      b.setPointerCapture(e.pointerId);
      const box = view.element.getBoundingClientRect(), p = placeOf(shape!, part), at = view.toScreen(p.x, p.y);
      held = { part, dx: at.x - (e.clientX - box.left), dy: at.y - (e.clientY - box.top), from: { x: e.clientX, y: e.clientY }, moves: false }; // the corner does not jump to the pointer
    });
    b.addEventListener("pointermove", (event) => {
      const e = event as PointerEvent;
      if (held?.part !== part) return;
      held.moves ||= Math.hypot(e.clientX - held.from.x, e.clientY - held.from.y) > SLACK;
      if (!held.moves) return;
      const box = view.element.getBoundingClientRect();
      draw(moved(stored!, part, view.toImage(e.clientX - box.left + held.dx, e.clientY - box.top + held.dy)));
    });
    b.addEventListener("pointerup", () => { if (held?.part === part) { held = null; commit(); } });
    b.addEventListener("pointercancel", () => { if (held?.part === part) { held = null; draw(stored!); } });
    return b;
  };
  /** The keys too, for a button. An SVG shape that hears `blur` or `keydown` is a stop of Tab in Chromium, without a name:
   *  the line has the button "The whole outline" for its keys. */
  const takes = (b: HTMLButtonElement, part: Part): HTMLButtonElement => {
    drags(b, part);
    b.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && shape !== stored) { e.preventDefault(); e.stopPropagation(); draw(stored!); return; }
      if (e.key === "Backspace" || e.key === "Delete") { e.preventDefault(); e.stopPropagation(); return; } // they delete the note elsewhere
      const dx = e.key === "ArrowLeft" ? -STEP : e.key === "ArrowRight" ? STEP : 0, dy = e.key === "ArrowUp" ? -STEP : e.key === "ArrowDown" ? STEP : 0;
      if (!(dx || dy) || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation(); // the picture has these keys too
      const p = placeOf(shape!, part), at = view.toScreen(p.x, p.y);
      // From the shape as it is, so that one press adds to the one before. A box that is turned inside out would give
      // the corner another number under the keys, so there it stops.
      const next = moved(shape!, part, view.toImage(at.x + dx, at.y + dy)), now = placeOf(next, part);
      if (part !== "all" && shape!.kind === "rect" && Math.hypot(view.toScreen(now.x, now.y).x - at.x - dx, view.toScreen(now.x, now.y).y - at.y - dy) > 1) return;
      draw(next);
    });
    b.addEventListener("keyup", (e) => { if (e.key.startsWith("Arrow")) commit(); }); // one change for a key that is held
    b.addEventListener("blur", () => { if (!held) commit(); });
    return b;
  };

  // A drag leaves the focus in the text, so its Escape goes there, and would close the note.
  const onEscape = (e: KeyboardEvent): void => {
    if (e.key !== "Escape" || !held) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    held = null;
    draw(stored!);
  };
  window.addEventListener("keydown", onEscape, true);

  const outline = (): SVGSVGElement => {
    const svg = document.createElementNS(NS, "svg") as SVGSVGElement;
    Object.assign(svg.style, { position: "absolute", inset: "0", width: "100%", height: "100%" });
    line = drags(document.createElementNS(NS, "polygon") as SVGPolygonElement, "all", false);
    line.setAttribute("class", "archie-outline-line");
    line.setAttribute("fill", "none");
    line.setAttribute("stroke-width", String(GRIP));
    Object.assign(line.style, { pointerEvents: "stroke", cursor: "move" });
    svg.append(line);
    return svg;
  };
  const moverButton = (): HTMLButtonElement => {
    const b = takes(button("The whole outline. Move it with the arrow keys."), "all");
    b.title = "Move the outline";
    b.style.background = "radial-gradient(circle, #fff 0 10px, #1a1a1a 10.5px 11.5px, transparent 12px)";
    const svg = document.createElementNS(NS, "svg"), arrows = document.createElementNS(NS, "path");
    svg.setAttribute("viewBox", "0 0 28 28");
    svg.setAttribute("aria-hidden", "true");
    arrows.setAttribute("d", "M14 7v14M7 14h14M12 9l2-2 2 2M12 19l2 2 2-2M9 12l-2 2 2 2M19 12l2 2-2 2");
    arrows.setAttribute("fill", "none");
    arrows.setAttribute("stroke", "#1a1a1a");
    arrows.setAttribute("stroke-width", "1.5");
    svg.append(arrows);
    b.append(svg);
    return b;
  };

  view.onChange(place);

  return {
    show(annotation) {
      const selector = annotation && selectorOf(annotation);
      const next = selector ? overlayShapeFor(selector) : null;
      if (annotation?.id === note?.id && (held || isMoved())) return; // the author has it in hand, or on a key that is down
      held = null;
      commit(); // a move is stored before anything takes its place
      const same = next && shape && note?.id === annotation?.id && cornersOf(next).length === buttons.length;
      note = annotation;
      shape = stored = next;
      if (!same) { // else the buttons stay, and with them the focus
        held = null;
        layer.replaceChildren();
        line = mover = null;
        const n = next ? cornersOf(next).length : 0;
        buttons = Array.from({ length: n }, (_, i) => takes(button(`Corner ${i + 1} of ${n} of the outline. Move it with the arrow keys.`), i));
        if (n > 0) layer.append(outline(), ...buttons, (mover = moverButton()));
      }
      place();
    },
    destroy() {
      held = null;
      commit();
      window.removeEventListener("keydown", onEscape, true);
      layer.remove();
    },
  };
}
