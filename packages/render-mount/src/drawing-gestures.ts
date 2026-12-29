// What a hand can do while a tool is in it. This file alone decides, at each press, who has the drag, and that holds until
// the release, wherever the release is:
//   the tool     the first button, one finger or a pen, on the picture. It draws.
//   the picture  the same with Space held (as in Tropy, Figma and Photoshop). An outline that is begun waits for it.
//   the viewer   an outline that is made by pressing each corner: a drag moves the picture, as without a tool.
//   two fingers  They move and zoom the picture, and what the first of them began is dropped.
//   nobody       Another button, and a hand that rests on the glass while a pen draws.
// The drawing engine is told nothing that it must not draw. It keeps a switch of its own for this, the viewer's
// navigation, and does not keep it right, so it is set here before each press and each turn of the wheel. Of a box the
// engine only shows the line: the box itself is made here from the press and the release, because the engine drops a
// quick box that has under 100 px of the picture, which near a small picture is a box as wide as a thumb.
import OpenSeadragon from "openseadragon";
import type { Point } from "@render/core";
import type { DrawTool } from "./surface.js";

/** An outline is drawn by dragging from corner to corner, and not by pressing each corner. It is the engine's own
 *  rule (`isTouch` in @annotorious/annotorious, which it does not export): it asks for the screen, not for the hand. */
export const outlineByDragging = (): boolean => "ontouchstart" in window || navigator.maxTouchPoints > 0;

/** The line of the outline that the engine has begun. Before its first corner there is none. */
const BEGUN = ".a9s-rubberband polygon.a9s-inner";
/** Has the outline that is in the hand a corner already? What replaces the picture would drop it. */
export const outlineIsBegun = (): boolean => document.querySelector<SVGPolygonElement>(BEGUN)?.points[0] !== undefined;

/** px on screen. A box that is smaller both ways is a slip of the hand, and draws nothing. */
export const SLIP = 8;

export interface DrawingGestures {
  /** What is in the hand now, or null. */
  setTool(tool: DrawTool | null): void;
  destroy(): void;
}

export function createDrawingGestures(viewer: OpenSeadragon.Viewer, on: {
  /** Take away what the engine has begun. */
  cancelDrawing: () => void;
  /** A box was drawn, between two places in the picture. */
  box: (from: Point, to: Point) => void;
  /** A press with Box in the hand, in client pixels. Was there a note? */
  press: (x: number, y: number) => boolean;
  /** Enter on the picture: who has no mouse asks for a place. */
  place: () => void;
}): DrawingGestures {
  let tool: DrawTool | null = null;
  const element = viewer.element as HTMLElement, viewport = viewer.viewport;
  let space = false; // the next drag is for the picture
  const draws = () => tool !== null && !space && (tool === "rectangle" || outlineByDragging());
  const settle = () => { if (tool !== null) viewer.setMouseNavEnabled(!draws()); };
  // The viewer's switch for the mouse is also the one for its keys, and the name of the picture promises them. So it is on
  // while a key goes through the picture: from the window, before the viewer has the key, to the element round it.
  const onPictureKey = (e: KeyboardEvent) => { if (tool !== null && !drag && e.target === viewer.canvas) viewer.setMouseNavEnabled(true); };
  const layer = () => element.querySelector<SVGSVGElement>("svg.a9s-osd-drawinglayer");
  const pointAt = (x: number, y: number) => {
    const box = element.getBoundingClientRect();
    return viewport.pointFromPixel(new OpenSeadragon.Point(x - box.left, y - box.top), true);
  };

  const imageAt = (x: number, y: number): Point => {
    const box = element.getBoundingClientRect(), p = viewport.viewerElementToImageCoordinates(new OpenSeadragon.Point(x - box.left, y - box.top));
    return { x: p.x, y: p.y };
  };

  function onWheel(e: WheelEvent) {
    settle();
    if (!draws()) return;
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
  /** The press that is under way. `from` is in the picture, which the wheel can move under the hand. */
  let drag: { id: number; type: string; by: "tool" | "picture" | "viewer"; x: number; y: number; last: PointerEvent; from: Point; field: HTMLElement | null } | null = null;
  const nobody = new Set<number>(); // presses that do nothing until their release
  let byKey = false; // an outline is being closed with Enter: these presses are ours

  function onDown(e: PointerEvent) {
    tap = null; // Space is held for this
    if (tool === null || byKey) return;
    settle();
    nobody.delete(e.pointerId); // its release was not seen
    if (drag?.id === e.pointerId) drop();
    const svg = layer();
    if (!svg?.contains(e.target as Node)) return; // on a control that lies on the picture
    if (e.pointerType === "pen" && (fingers.size > 0 || drag?.type === "touch")) { // the hand came down before its pen
      for (const id of fingers.keys()) nobody.add(id);
      if (drag) nobody.add(drag.id);
      fingers.clear();
      pinching = false;
      drop();
    }
    const second = drag !== null && drag.id !== e.pointerId && !(drag.type === "touch" && e.pointerType === "touch" && drag.by !== "picture");
    if (e.button !== 0 || second) { nobody.add(e.pointerId); e.stopPropagation(); return; }
    const marked = getSelection();
    if (marked && !marked.isCollapsed) marked.removeAllRanges(); // or the browser drags the marked text of the page
    if (e.pointerType === "touch" && draws()) {
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.size === 2) { pinching = true; drop(); }
      if (pinching) { e.stopPropagation(); return; }
    }
    if (drag) return; // a second finger, and the viewer has the first
    const field = document.activeElement?.closest<HTMLElement>("textarea, input") ?? null;
    drag = { id: e.pointerId, type: e.pointerType, by: space ? "picture" : draws() ? "tool" : "viewer", x: e.clientX, y: e.clientY, last: e, from: imageAt(e.clientX, e.clientY), field };
    if (drag.by === "picture") e.stopPropagation();
    if (drag.by !== "viewer") svg.setPointerCapture(e.pointerId); // the release comes here from anywhere, also from outside the window
  }
  /** Another button leaves the cursor in the text, and does not scroll. */
  const onMouse = (e: MouseEvent) => { if (tool !== null && e.button !== 0 && layer()?.contains(e.target as Node)) e.preventDefault(); };
  function onMove(e: PointerEvent) {
    if (e.buttons === 0) nobody.delete(e.pointerId);
    if (nobody.has(e.pointerId)) { e.stopPropagation(); return; }
    if (drag?.id === e.pointerId) {
      if (e.buttons === 0) { release(drag.last); return; } // the release was not told: it was where the hand was last
      drag.last = e;
    }
    if (drag?.id === e.pointerId && drag.by === "picture") {
      e.stopPropagation();
      viewport.panBy(pointAt(drag.x, drag.y).minus(pointAt(e.clientX, e.clientY)), true);
      [drag.x, drag.y] = [e.clientX, e.clientY];
      return;
    }
    if (!fingers.has(e.pointerId)) return;
    const before = pinching && fingers.size === 2 ? span() : null;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!pinching) return;
    e.stopPropagation();
    if (!before) return;
    const now = span();
    viewport.panBy(pointAt(before.x, before.y).minus(pointAt(now.x, now.y)), true);
    viewport.zoomBy(now.size / before.size, pointAt(now.x, now.y), true);
  }
  function onUp(e: PointerEvent) {
    if (byKey) return;
    if (nobody.delete(e.pointerId)) { e.stopPropagation(); return; }
    if (fingers.delete(e.pointerId) && pinching) {
      e.stopPropagation();
      if (fingers.size === 0) { pinching = false; viewport.applyConstraints(); }
      return;
    }
    if (drag?.id !== e.pointerId) return;
    if (drag.by === "picture" || (drag.by === "tool" && tool === "rectangle")) e.stopPropagation();
    release(e);
  }
  function release(e: PointerEvent) {
    const was = drag!;
    drag = null;
    keyMoves();
    if (was.by === "picture") viewport.applyConstraints();
    if (was.by !== "tool" || tool !== "rectangle") return;
    on.cancelDrawing();
    if (Math.max(Math.abs(e.clientX - was.x), Math.abs(e.clientY - was.y)) >= SLIP) on.box(was.from, imageAt(e.clientX, e.clientY));
    // A press on nothing changes nothing: who was writing writes on. A finger puts the keyboard away with it.
    else if (!on.press(e.clientX, e.clientY) && e.pointerType !== "touch") was.field?.focus({ preventScroll: true });
  }
  /** The browser took the press away: nothing is left of it. The loss of the capture also comes after each release. */
  function onLost(e: PointerEvent) {
    nobody.delete(e.pointerId);
    if (fingers.delete(e.pointerId) && fingers.size === 0) pinching = false;
    if (drag?.id !== e.pointerId) return;
    drop();
    keyMoves();
  }
  function drop() {
    if (drag?.by === "tool") on.cancelDrawing();
    drag = null;
  }
  /** A drag that goes on over the page must not mark its text, and a long press must not open a menu. */
  const whileDrawing = (e: Event) => { if (drag && drag.by !== "viewer") e.preventDefault(); };

  const FIELD = "textarea, input:not([type=checkbox], [type=radio], [type=button]), [contenteditable]";
  let keyDown = false; // Space is down, and is ours
  let tap: HTMLElement | null = null; // what Space presses when it was held for nothing
  /** Space is for the picture wherever the focus is. In a text field it is a letter, and a window or a menu has its own keys.
   *  Who works with the keyboard alone still presses a control with it: at the release, as the browser does. */
  function onSpace(e: KeyboardEvent) {
    if (e.key !== " ") return;
    if (e.type === "keyup") {
      if (!keyDown) return;
      e.preventDefault(); // Firefox presses a button at the release
      keyDown = false;
      keyMoves();
      const control = tap;
      tap = null;
      if (control instanceof HTMLSelectElement) control.showPicker?.();
      else control?.click();
      return;
    }
    const at = e.target instanceof HTMLElement ? e.target : null;
    if (!keyDown) {
      if (tool === null || e.ctrlKey || e.metaKey || e.altKey || at?.closest(`${FIELD}, dialog, [role=dialog], [role=alertdialog], [role=menu]`)) return;
      keyDown = true;
      tap = at?.closest<HTMLElement>("a, button, input, select, summary")?.matches(":focus-visible") && !drag ? at : null;
      keyMoves();
    }
    e.preventDefault();
    e.stopPropagation();
  }
  /** The picture is in the hand while Space is down. A drag that is under way ends as it began. */
  function keyMoves() {
    if (drag || space === (keyDown && tool !== null)) return;
    space = !space;
    element.style.cursor = space ? "grab" : "";
  }
  const onBlur = () => { keyDown = false; tap = null; keyMoves(); };

  function onPlace(e: KeyboardEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!drag && !e.repeat) on.place();
  }
  /** As a press on the first corner. The engine closes an outline there from three corners on, and shows a handle. */
  function onKey(e: KeyboardEvent) {
    if (e.key !== "Enter" || e.isComposing || tool === null) return;
    if (tool === "rectangle") return void (e.target === viewer.canvas && onPlace(e));
    // On another control the key is for that one. The pressed button is the tool, which has the focus after a click; a
    // person who came to it with Tab does press it.
    if ((e.target as Element | null)?.closest?.("a, input, textarea, select, [contenteditable], button:not([aria-pressed='true']), button:focus-visible")) return;
    const svg = layer(), shape = svg?.querySelector<SVGPolygonElement>(BEGUN);
    const first = shape?.points[0];
    if (!svg || !first) return void (e.target === viewer.canvas && onPlace(e)); // nothing is drawn yet
    e.preventDefault(); // or the button lets the tool go
    e.stopPropagation();
    const at = viewport.imageToViewerElementCoordinates(new OpenSeadragon.Point(first.x, first.y)), box = element.getBoundingClientRect();
    const send = (type: string) => svg.dispatchEvent(new PointerEvent(type, { clientX: at.x + box.left, clientY: at.y + box.top, pointerType: "mouse" })); // it does not bubble: the viewer must not see it
    send("pointermove");
    requestAnimationFrame(() => {
      if (!svg.querySelector(".a9s-rubberband .a9s-handle")) return;
      byKey = true;
      send("pointerdown");
      send("pointerup");
      byKey = false;
    });
  }

  // On the window, before all others: a release can be anywhere, and what must not be drawn must not get to the engine.
  const HEARD: [string, (e: never) => void][] = [
    ["pointerdown", onDown], ["mousedown", onMouse], ["pointermove", onMove], ["pointerup", onUp], ["pointercancel", onLost], ["lostpointercapture", onLost],
    ["selectstart", whileDrawing], ["contextmenu", whileDrawing], ["keydown", onPictureKey], ["keydown", onKey], ["keydown", onSpace], ["keyup", onSpace],
  ];
  const hear = (how: "addEventListener" | "removeEventListener") => {
    for (const [type, listener] of HEARD) window[how](type, listener as EventListener, true);
    window[how]("blur", onBlur);
  };
  element.addEventListener("wheel", onWheel, { passive: false });
  element.addEventListener("keydown", settle);
  hear("addEventListener");
  return {
    setTool(next) {
      tool = next;
      if (next !== null) return;
      drop();
      keyMoves();
    },
    destroy() {
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("keydown", settle);
      hear("removeEventListener");
    },
  };
}
