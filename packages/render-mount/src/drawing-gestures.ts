// What a hand can do while a tool is in it. This file alone decides, at each press, who has the drag, and that holds until
// the release, wherever the release is:
//   the tool     the first button, one finger or a pen, on the picture. It draws.
//   the picture  the same with Space held (as in Tropy, Figma and Photoshop). An outline that is begun waits for it.
//   the viewer   an outline with a mouse, on a computer without touch: a press sets a corner, and a drag moves the picture,
//                as without a tool.
//   two fingers  They move and zoom the picture. What the first of them began by its touch is dropped. The corners of an
//                outline stay, and so does a box that was under way before the second finger came: the next finger goes on.
//   nobody       Another button, and a hand that rests on the glass while a pen draws.
// The drawing engine is told nothing that it must not draw. It keeps a switch of its own for this, the viewer's
// navigation, and does not keep it right, so it is set here before each press and each turn of the wheel. Of a box the
// engine only shows the line: the box itself is made here from the press and the release, because the engine drops a
// quick box that has under 100 px of the picture, which near a small picture is a box as wide as a thumb. The same for an
// outline on a touch screen: the engine there has no corner for a tap, and closes an outline when a finger rests. Its
// corners are kept here, and the engine hears each one as a press of the mouse, so that it shows the line.
//
// Prior art. A tap sets a corner and one on the first corner ends the outline: Leaflet.draw (Draw.Polyline.js), Terra Draw
// (polygon.mode.ts), and the engine itself with a mouse. A second finger sets no corner: Terra Draw (base.adapter.ts). One
// line round a part: the freehand mode of Terra Draw.
import OpenSeadragon from "openseadragon";
import type { Point } from "@render/core";
import { CLOSE, far, outlineOfLine } from "./hand-outline.js";
import type { DrawTool } from "./surface.js";

/** An outline can be made by hand: tap by tap, from corner to corner, or in one line. It asks for the screen, not for the hand. */
export const outlineByHand = (): boolean => "ontouchstart" in window || navigator.maxTouchPoints > 0;

/** The line of the outline that the engine has begun. Before its first corner there is none. */
const BEGUN = ".a9s-rubberband polygon.a9s-inner";
/** Has the outline that is in the hand a corner already? What replaces the picture would drop it. */
export const outlineIsBegun = (): boolean => document.querySelector<SVGPolygonElement>(BEGUN)?.points[0] !== undefined;

/** px on screen. A box that is smaller both ways is a slip of the hand, and draws nothing. */
export const SLIP = 8;
/** ms. The second finger of a pinch is not later than this. What was drawn before it was meant. */
const PINCH = 300;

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
  /** An outline was made by hand, from these corners in the picture. */
  outline: (corners: Point[]) => void;
  /** A press with Box in the hand, in client pixels. Was there a note? */
  press: (x: number, y: number) => boolean;
  /** Enter on the picture: who has no mouse asks for a place. */
  place: () => void;
}): DrawingGestures {
  let tool: DrawTool | null = null;
  const element = viewer.element as HTMLElement, viewport = viewer.viewport;
  let space = false; // the next drag is for the picture
  const draws = () => tool !== null && !space && (tool === "rectangle" || outlineByHand());
  const settle = () => { if (tool !== null) viewer.setMouseNavEnabled(!draws()); };
  // The viewer's switch for the mouse is also the one for its keys, and the name of the picture promises them. So it is on
  // while a key goes through the picture: from the window, before the viewer has the key, to the element round it.
  const onPictureKey = (e: KeyboardEvent) => { if (tool !== null && !drag && e.target === viewer.canvas) viewer.setMouseNavEnabled(true); };
  const layer = () => element.querySelector<SVGSVGElement>("svg.a9s-osd-drawinglayer");
  const pointAt = (x: number, y: number) => {
    const box = element.getBoundingClientRect();
    return viewport.pointFromPixel(new OpenSeadragon.Point(x - box.left, y - box.top), true);
  };

  const byHand = () => tool === "polygon" && outlineByHand();

  const imageAt = (x: number, y: number): Point => {
    const box = element.getBoundingClientRect(), p = viewport.viewerElementToImageCoordinates(new OpenSeadragon.Point(x - box.left, y - box.top));
    return { x: p.x, y: p.y };
  };

  const screenOf = (p: Point) => {
    const at = viewport.imageToViewerElementCoordinates(new OpenSeadragon.Point(p.x, p.y)), box = element.getBoundingClientRect();
    return { x: at.x + box.left, y: at.y + box.top };
  };
  /** How many pixels of the picture one pixel of the screen covers. */
  const perPixel = () => far(imageAt(0, 0), imageAt(1, 0));

  let ours = false; // these events are from here
  /** Tell the engine, and nobody else, that a mouse did this. It does not bubble: the viewer must not see it. */
  function tell(at: Point, ...types: string[]) {
    ours = true;
    for (const type of types) layer()?.dispatchEvent(new PointerEvent(type, { clientX: at.x, clientY: at.y, pointerType: "mouse" }));
    ours = false;
  }

  let corners: Point[] = []; // of the outline that a hand makes
  let begun: Point | null = null; // the first corner of a box that waits for the next finger
  /** Each corner is seen, also the first one, which has no line yet. A line without length has only its round ends, and they
   *  keep their size when the picture is zoomed. */
  function showCorners() {
    element.querySelector("[data-corners]")?.remove();
    const picture = layer()?.querySelector(":scope > g");
    if (corners.length === 0 || !picture) return;
    const shown = document.createElementNS("http://www.w3.org/2000/svg", "g");
    shown.dataset["corners"] = String(corners.length);
    shown.style.pointerEvents = "none";
    for (const [stroke, width] of [["#fff", 11], ["#1a1a1a", 7]] as const) {
      const dots = shown.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "path"));
      dots.setAttribute("d", corners.map((c) => `M${c.x} ${c.y}h0`).join(""));
      dots.setAttribute("style", `fill: none; stroke: ${stroke}; stroke-width: ${width}px; stroke-linecap: round; vector-effect: non-scaling-stroke`);
    }
    picture.append(shown);
  }
  function addCorner(corner: Point) {
    corners.push(corner);
    tell(screenOf(corner), "pointermove", "pointerdown", "pointerup");
    showCorners();
  }
  /** Nothing is left of what was begun. */
  function forget() {
    if (corners.length > 0 || begun) on.cancelDrawing();
    corners = [];
    begun = null;
    showCorners();
  }
  function finish(outline: Point[]) {
    forget();
    on.outline(outline);
  }
  /** The line ends at the last corner, and not where a finger was. */
  const rest = () => { if (corners.length > 0) tell(screenOf(corners.at(-1)!), "pointermove"); };
  /** A finger that makes an outline is up. */
  function endLine(was: NonNullable<typeof drag>, to: Point) {
    const px = perPixel(), round = was.isFirst ? outlineOfLine([...was.line, to], px) : null;
    if (round) return finish(round);
    if (corners.length === 0) return addCorner(was.from); // a tap
    if (far(to, corners[0]!) < CLOSE * px) return corners.length > 2 ? finish(corners) : rest();
    if (far(to, corners.at(-1)!) < SLIP * px) return rest();
    addCorner(to);
  }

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
  /** The press that is under way. `from` is in the picture, which the wheel can move under the hand. Of an outline by hand
   *  `line` is the way of the finger, and `isFirst` says that its first corner came from this press. */
  let drag: { id: number; type: string; by: "tool" | "picture" | "viewer"; x: number; y: number; last: PointerEvent; at: number; from: Point; field: HTMLElement | null; line: Point[]; isFirst: boolean } | null = null;
  const nobody = new Set<number>(); // presses that do nothing until their release

  function onDown(e: PointerEvent) {
    tap = null; // Space is held for this
    if (tool === null || ours) return;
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
      if (fingers.size === 2) { pinching = true; drop(drag !== null && e.timeStamp - drag.at > PINCH); }
      if (pinching) { e.stopPropagation(); return; }
    }
    if (drag) return; // a second finger, and the viewer has the first
    const field = document.activeElement?.closest<HTMLElement>("textarea, input") ?? null;
    drag = { id: e.pointerId, type: e.pointerType, by: space ? "picture" : draws() ? "tool" : "viewer", x: e.clientX, y: e.clientY, last: e, at: e.timeStamp, from: begun ?? imageAt(e.clientX, e.clientY), field, line: [], isFirst: false };
    if (drag.by === "picture" || begun || (drag.by === "tool" && byHand())) e.stopPropagation();
    if (drag.by !== "viewer") svg.setPointerCapture(e.pointerId); // the release comes here from anywhere, also from outside the window
  }
  /** Another button leaves the cursor in the text, and does not scroll. */
  const onMouse = (e: MouseEvent) => { if (tool !== null && e.button !== 0 && layer()?.contains(e.target as Node)) e.preventDefault(); };
  function onMove(e: PointerEvent) {
    if (ours) return;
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
    if (drag?.id === e.pointerId && drag.by === "tool" && byHand()) {
      e.stopPropagation();
      if (corners.length === 0 && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) >= SLIP) { drag.isFirst = true; addCorner(drag.from); }
      if (corners.length > 0) tell({ x: e.clientX, y: e.clientY }, "pointermove");
      drag.line.push(imageAt(e.clientX, e.clientY));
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
    if (ours) return;
    if (nobody.delete(e.pointerId)) { e.stopPropagation(); return; }
    if (fingers.delete(e.pointerId) && pinching) {
      e.stopPropagation();
      if (fingers.size === 0) { pinching = false; viewport.applyConstraints(); }
      return;
    }
    if (drag?.id !== e.pointerId) return;
    if (drag.by === "picture" || (drag.by === "tool" && (tool === "rectangle" || byHand()))) e.stopPropagation();
    release(e);
  }
  function release(e: PointerEvent) {
    const was = drag!;
    drag = null;
    keyMoves();
    if (was.by === "picture") viewport.applyConstraints();
    if (was.by !== "tool") return;
    if (byHand()) return endLine(was, imageAt(e.clientX, e.clientY));
    if (tool !== "rectangle") return;
    const start = begun ? screenOf(begun) : was;
    begun = null;
    on.cancelDrawing();
    if (Math.max(Math.abs(e.clientX - start.x), Math.abs(e.clientY - start.y)) >= SLIP) on.box(was.from, imageAt(e.clientX, e.clientY));
    // A press on nothing changes nothing: who was writing writes on. A finger puts the keyboard away with it.
    else if (!on.press(e.clientX, e.clientY) && e.pointerType !== "touch") was.field?.focus({ preventScroll: true });
  }
  /** Two taps on one place end an outline, as two presses of the mouse do. */
  function onDouble(e: MouseEvent) {
    if (!byHand() || !layer()?.contains(e.target as Node)) return;
    e.stopPropagation();
    if (corners.length > 2) finish(corners);
  }
  /** The browser took the press away: nothing is left of it. The loss of the capture also comes after each release. */
  function onLost(e: PointerEvent) {
    nobody.delete(e.pointerId);
    if (fingers.delete(e.pointerId) && fingers.size === 0) pinching = false;
    if (drag?.id !== e.pointerId) return;
    drop();
    keyMoves();
  }
  /** The press that is under way draws no more. `meant`: what it drew so far waits for the next finger. */
  function drop(meant = false) {
    const was = drag;
    drag = null;
    if (was?.by !== "tool") return;
    if (tool === "rectangle") {
      if (begun) return; // it was there before this press
      if (meant && Math.max(Math.abs(was.last.clientX - was.x), Math.abs(was.last.clientY - was.y)) >= SLIP) begun = was.from;
      else on.cancelDrawing();
    } else if (was.isFirst && !meant) forget();
    else rest();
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
    if (corners.length > 0) {
      e.preventDefault(); // or the button lets the tool go
      e.stopPropagation();
      if (corners.length > 2) finish(corners);
      return;
    }
    const svg = layer(), shape = svg?.querySelector<SVGPolygonElement>(BEGUN);
    const first = shape?.points[0];
    if (!svg || !first) return void (e.target === viewer.canvas && onPlace(e)); // nothing is drawn yet
    e.preventDefault(); // or the button lets the tool go
    e.stopPropagation();
    const at = screenOf(first);
    tell(at, "pointermove");
    requestAnimationFrame(() => {
      if (!svg.querySelector(".a9s-rubberband .a9s-handle")) return;
      tell(at, "pointerdown", "pointerup");
    });
  }

  // On the window, before all others: a release can be anywhere, and what must not be drawn must not get to the engine.
  const HEARD: [string, (e: never) => void][] = [
    ["pointerdown", onDown], ["mousedown", onMouse], ["dblclick", onDouble], ["pointermove", onMove], ["pointerup", onUp], ["pointercancel", onLost], ["lostpointercapture", onLost],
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
      if (next !== tool) { drop(); forget(); }
      tool = next;
      if (next !== null) return;
      keyMoves();
    },
    destroy() {
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("keydown", settle);
      hear("removeEventListener");
    },
  };
}
