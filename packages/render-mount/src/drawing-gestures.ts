// What a hand can do while it draws. For a box (and, where there is a touch screen, for an outline) the drawing
// engine turns off all of the viewer's own navigation, because a drag draws there. The wheel and two fingers draw
// nothing, so they keep their usual meaning here, and a drag with Space held moves the picture (as in Tropy, Figma and
// Photoshop). A press that draws no box is a press on what is there. And Enter finishes an outline.
import OpenSeadragon from "openseadragon";
import type { DrawTool } from "./surface.js";

/** An outline is drawn by dragging from corner to corner, and not by pressing each corner. It is the engine's own
 *  rule (`isTouch` in @annotorious/annotorious, which it does not export): it asks for the screen, not for the hand. */
export const outlineByDragging = (): boolean => "ontouchstart" in window || navigator.maxTouchPoints > 0;

/** px on screen. A box that is smaller both ways is a slip of the hand, and draws nothing. */
export const SLIP = 8;

export interface DrawingGestures {
  /** What is in the hand now, or null. */
  setTool(tool: DrawTool | null): void;
  destroy(): void;
}

export function createDrawingGestures(viewer: OpenSeadragon.Viewer, on: {
  cancelDrawing: () => void;
  /** The picture can be moved, and nothing drawn, until this is told again. */
  movesPicture: (on: boolean) => void;
  /** A press with Box in the hand, in client pixels. */
  press: (x: number, y: number) => void;
}): DrawingGestures {
  let tool: DrawTool | null = null;
  const element = viewer.element as HTMLElement, viewport = viewer.viewport;
  const ours = () => tool !== null && !viewer.isMouseNavEnabled();
  const pointAt = (x: number, y: number) => {
    const box = element.getBoundingClientRect();
    return viewport.pointFromPixel(new OpenSeadragon.Point(x - box.left, y - box.top), true);
  };

  function onWheel(e: WheelEvent) {
    if (!ours()) return;
    e.preventDefault();
    // A notch of a wheel is one step of the viewer. A trackpad sends many small parts of one, and smaller ones for a pinch.
    const notches = (e.deltaY * (e.deltaMode ? 40 : 1) * (e.ctrlKey ? 10 : 1)) / 100;
    viewport.zoomBy((viewer as unknown as { zoomPerScroll: number }).zoomPerScroll ** -Math.max(-1, Math.min(1, notches)), pointAt(e.clientX, e.clientY));
    viewport.applyConstraints();
  }

  const fingers = new Map<number, { x: number; y: number }>();
  let pinching = false; // until the last finger is up: the one that stays does not draw
  const span = () => {
    const [a, b] = [...fingers.values()] as [{ x: number; y: number }, { x: number; y: number }];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, size: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  };
  let pressed: { x: number; y: number } | null = null, down = false; // `down`: a hand is on the picture
  function onPointer(e: PointerEvent) {
    if (e.type === "pointerdown") { down = true; pressed = e.isPrimary && e.button === 0 && tool === "rectangle" && ours() ? { x: e.clientX, y: e.clientY } : null; }
    else if (e.type !== "pointermove") {
      if (e.type === "pointerup" && pressed && !pinching && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < SLIP / 2) on.press(e.clientX, e.clientY);
      pressed = null;
    }
    onFinger(e);
  }
  const released = () => { down = false; }; // also outside the picture
  /** On another control a key is for that one. The pressed button is the tool, which has the focus after a click; a person
   *  who came to it with Tab does press it. */
  const forControl = (e: KeyboardEvent) => !!(e.target as Element | null)?.closest?.("a, input, textarea, select, summary, [contenteditable], button:not([aria-pressed='true']), button:focus-visible");
  let space = false;
  function onSpace(e: KeyboardEvent) {
    if (e.key !== " ") return;
    if (e.type === "keyup") { if (space) e.preventDefault(); letGo(); return; } // Firefox presses a button at the release
    if (!space && (!ours() || down || forControl(e))) return;
    e.preventDefault();
    if (space) return; // the key repeats
    space = true;
    element.style.cursor = "grab";
    on.movesPicture(true);
  }
  function letGo() {
    if (!space) return;
    space = false;
    element.style.cursor = "";
    on.movesPicture(false);
  }
  function onFinger(e: PointerEvent) {
    if (e.pointerType !== "touch") return;
    const begins = e.type === "pointerdown";
    if (begins ? !ours() : !fingers.has(e.pointerId)) return;
    const before = pinching && fingers.size === 2 ? span() : null;
    if (begins || e.type === "pointermove") fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    else fingers.delete(e.pointerId);
    if (begins && fingers.size === 2) { pinching = true; on.cancelDrawing(); } // what the first finger began
    if (!pinching) return;
    e.stopImmediatePropagation();
    if (before && e.type === "pointermove") {
      const now = span();
      viewport.panBy(pointAt(before.x, before.y).minus(pointAt(now.x, now.y)), true);
      viewport.zoomBy(now.size / before.size, pointAt(now.x, now.y), true);
    }
    if (fingers.size === 0) { pinching = false; viewport.applyConstraints(); }
  }

  /** As a press on the first corner. The engine closes an outline there from three corners on, and shows a handle. */
  function onKey(e: KeyboardEvent) {
    if (e.key !== "Enter" || e.isComposing || tool !== "polygon") return;
    if (forControl(e)) return;
    const layer = element.querySelector<SVGSVGElement>("svg.a9s-osd-drawinglayer"), shape = layer?.querySelector<SVGPolygonElement>(".a9s-rubberband .a9s-inner");
    const first = shape?.points[0];
    if (!layer || !first) return; // nothing is drawn yet
    e.preventDefault(); // or the button lets the tool go
    e.stopPropagation();
    const at = viewport.imageToViewerElementCoordinates(new OpenSeadragon.Point(first.x, first.y)), box = element.getBoundingClientRect();
    const send = (type: string) => layer.dispatchEvent(new PointerEvent(type, { clientX: at.x + box.left, clientY: at.y + box.top, pointerType: "mouse" })); // it does not bubble: the viewer must not see it
    send("pointermove");
    requestAnimationFrame(() => {
      if (!layer.querySelector(".a9s-rubberband .a9s-handle")) return;
      send("pointerdown");
      send("pointerup");
    });
  }

  const POINTER = ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const;
  element.addEventListener("wheel", onWheel, { passive: false });
  for (const type of POINTER) element.addEventListener(type, onPointer, true);
  window.addEventListener("keydown", onKey, true);
  for (const type of ["keydown", "keyup"] as const) window.addEventListener(type, onSpace);
  window.addEventListener("blur", letGo);
  for (const type of ["pointerup", "pointercancel"] as const) window.addEventListener(type, released, true);
  return {
    setTool(next) { tool = next; },
    destroy() {
      for (const type of ["keydown", "keyup"] as const) window.removeEventListener(type, onSpace);
      window.removeEventListener("blur", letGo);
      for (const type of ["pointerup", "pointercancel"] as const) window.removeEventListener(type, released, true);
      element.removeEventListener("wheel", onWheel);
      for (const type of POINTER) element.removeEventListener(type, onPointer, true);
      window.removeEventListener("keydown", onKey, true);
    },
  };
}
