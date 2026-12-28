// What a hand can do while it draws. For a box (and, where there is a touch screen, for an outline) the drawing
// engine turns off all of the viewer's own navigation, because a drag draws there. The wheel and two fingers draw
// nothing, so they keep their usual meaning here. And Enter finishes an outline.
import OpenSeadragon from "openseadragon";
import type { DrawTool } from "./surface.js";

/** An outline is drawn by dragging from corner to corner, and not by pressing each corner. It is the engine's own
 *  rule (`isTouch` in @annotorious/annotorious, which it does not export): it asks for the screen, not for the hand. */
export const outlineByDragging = (): boolean => "ontouchstart" in window || navigator.maxTouchPoints > 0;

export interface DrawingGestures {
  /** What is in the hand now, or null. */
  setTool(tool: DrawTool | null): void;
  destroy(): void;
}

export function createDrawingGestures(viewer: OpenSeadragon.Viewer, cancelDrawing: () => void): DrawingGestures {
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
  function onPointer(e: PointerEvent) {
    if (e.pointerType !== "touch") return;
    const down = e.type === "pointerdown";
    if (down ? !ours() : !fingers.has(e.pointerId)) return;
    const before = pinching && fingers.size === 2 ? span() : null;
    if (down || e.type === "pointermove") fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    else fingers.delete(e.pointerId);
    if (down && fingers.size === 2) { pinching = true; cancelDrawing(); } // what the first finger began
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
    // On another control the key is for that one. The pressed button is the tool that is in the hand.
    if ((e.target as Element | null)?.closest?.("a, input, textarea, select, [contenteditable], button:not([aria-pressed='true'])")) return;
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
  return {
    setTool(next) { tool = next; },
    destroy() {
      element.removeEventListener("wheel", onWheel);
      for (const type of POINTER) element.removeEventListener(type, onPointer, true);
      window.removeEventListener("keydown", onKey, true);
    },
  };
}
