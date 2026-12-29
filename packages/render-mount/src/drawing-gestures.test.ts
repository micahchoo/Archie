// Who has a drag, from the press to the release. The viewer and the drawing engine are fakes: `engine` is what the
// engine gets to hear on its layer. The same with real browsers is in apps/studio/e2e/drag-owner.spec.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type OpenSeadragon from "openseadragon";
import { createDrawingGestures, type DrawingGestures } from "./drawing-gestures.js";

let hands: DrawingGestures, svg: SVGSVGElement, panel: HTMLButtonElement, field: HTMLTextAreaElement;
let engine: string[], nav: boolean, shift: number, pan: ReturnType<typeof vi.fn>;
const on = { cancelDrawing: vi.fn(), press: vi.fn(() => false), box: vi.fn(), place: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = `<div id="viewer"><div id="canvas" tabindex="0"><svg class="a9s-osd-drawinglayer"></svg></div></div><button id="panel">Done</button><textarea></textarea>`;
  svg = document.querySelector("svg")!;
  panel = document.querySelector("#panel")!;
  field = document.querySelector("textarea")!;
  svg.setPointerCapture = vi.fn();
  engine = [];
  nav = true;
  shift = 0;
  for (const type of ["pointerdown", "pointermove", "pointerup"]) svg.addEventListener(type, () => engine.push(type.slice(7)));
  const viewport = {
    viewerElementToImageCoordinates: (p: { x: number; y: number }) => ({ x: p.x * 2 + shift, y: p.y * 2 }),
    pointFromPixel: (p: DOMPoint) => Object.assign(p, { minus: (q: DOMPoint) => ({ x: p.x - q.x, y: p.y - q.y }) }), panBy: (pan = vi.fn()), zoomBy: vi.fn(), applyConstraints: vi.fn(),
  };
  hands = createDrawingGestures({ element: document.querySelector("#viewer"), canvas: document.querySelector("#canvas"), viewport, setMouseNavEnabled: (is: boolean) => { nav = is; } } as unknown as OpenSeadragon.Viewer, on);
  hands.setTool("rectangle");
});
afterEach(() => hands.destroy());

const send = (type: string, x: number, y: number, how: PointerEventInit = {}, at: Element = svg) =>
  at.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", button: 0, buttons: type === "pointerup" ? 0 : 1, bubbles: true, cancelable: true, ...how }));
const down = (x = 10, y = 10, how?: PointerEventInit) => send("pointerdown", x, y, how);
const move = (x: number, y: number, how?: PointerEventInit) => send("pointermove", x, y, how);
const up = (x: number, y: number, how?: PointerEventInit, at?: Element) => send("pointerup", x, y, how, at);
const key = (type: "keydown" | "keyup", at: Element = document.body) => {
  const e = new KeyboardEvent(type, { key: " ", bubbles: true, cancelable: true });
  at.dispatchEvent(e);
  return e.defaultPrevented;
};

describe("a box", () => {
  it("goes from the press to the release, and the picture stays", () => {
    down(); move(30, 40); up(60, 50);
    expect(nav).toBe(false);
    expect(on.box.mock.calls).toEqual([[{ x: 20, y: 20 }, { x: 120, y: 100 }]]);
    expect(engine).toEqual(["down", "move"]); // the engine shows the line, and makes nothing
    expect(on.cancelDrawing).toHaveBeenCalledOnce();
  });
  it("begins where the picture was, when the wheel moves it under the hand", () => {
    down(); shift = 100; up(60, 50);
    expect(on.box).toHaveBeenCalledWith({ x: 20, y: 20 }, { x: 220, y: 100 });
  });
  it("counts when the release is on something else, and the page gives it to the picture", () => {
    down(); up(900, 700, {}, panel);
    expect(svg.setPointerCapture).toHaveBeenCalledWith(1);
    expect(on.box).toHaveBeenCalledOnce();
  });
  it.each(["pointercancel", "lostpointercapture"])("leaves nothing after %s", (type) => {
    down(); move(60, 50); send(type, 60, 50); up(60, 50);
    expect(on.cancelDrawing).toHaveBeenCalledOnce();
    expect(on.box).not.toHaveBeenCalled();
    down(); up(60, 50); // and the next one is whole
    expect(on.box).toHaveBeenCalledOnce();
  });
  it("is not drawn by another button", () => {
    for (const button of [1, 2]) { down(10, 10, { button }); move(60, 50); up(60, 50, { button }); }
    expect(engine).toEqual([]);
    expect(on.box).not.toHaveBeenCalled();
    const press = new MouseEvent("mousedown", { button: 2, bubbles: true, cancelable: true });
    svg.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true); // the cursor stays in the text
    down(10, 10, { button: 2 }); // its release was outside the window
    down(); up(60, 50);
    expect(on.box).toHaveBeenCalledOnce();
  });
  it("ends where the hand was last, when the release was not told", () => {
    down(); move(60, 50); move(400, 400, { buttons: 0 }); move(420, 400, { buttons: 0 });
    expect(on.box.mock.calls).toEqual([[{ x: 20, y: 20 }, { x: 120, y: 100 }]]);
  });
  it("is dropped when the tool is put away before the release", () => {
    down(); move(60, 50); hands.setTool(null); up(60, 50);
    expect(on.box).not.toHaveBeenCalled();
  });
  it("is none on a control that lies on the picture", () => {
    const control = document.querySelector("#viewer")!.appendChild(document.createElement("button"));
    send("pointerdown", 10, 10, {}, control); send("pointerup", 60, 50, {}, control);
    expect(on.box).not.toHaveBeenCalled();
    expect(svg.setPointerCapture).not.toHaveBeenCalled();
  });
  it("is none when the hand slips: that is a press, and the text keeps the cursor when there is nothing", () => {
    field.focus();
    down(); field.blur(); up(16, 14);
    expect(on.box).not.toHaveBeenCalled();
    expect(on.press).toHaveBeenCalledWith(16, 14);
    expect(document.activeElement).toBe(field);
  });
});

describe("fingers and a pen", () => {
  const finger = (pointerId: number): PointerEventInit => ({ pointerType: "touch", pointerId, isPrimary: pointerId === 2 });
  it("two fingers draw nothing, and neither does the one that stays", () => {
    down(10, 10, finger(2)); down(50, 10, finger(3)); move(90, 10, finger(3)); up(90, 10, finger(3)); move(60, 60, finger(2)); up(60, 60, finger(2));
    expect(on.box).not.toHaveBeenCalled();
    expect(on.cancelDrawing).toHaveBeenCalledOnce();
    down(10, 10, finger(4)); up(60, 60, finger(4));
    expect(on.box).toHaveBeenCalledOnce();
  });
  const pen: PointerEventInit = { pointerType: "pen", pointerId: 9 };
  it("a hand on the glass does not disturb the pen", () => {
    down(10, 10, pen); down(300, 300, finger(2)); move(310, 300, finger(2)); up(310, 300, finger(2)); up(60, 50, pen);
    expect(on.box.mock.calls).toEqual([[{ x: 20, y: 20 }, { x: 120, y: 100 }]]);
  });
  it.each([1, 2])("a hand that came down first, with %i touches, gives way to the pen", (touches) => {
    down(300, 300, finger(2)); if (touches === 2) down(320, 330, finger(3)); down(10, 10, pen); move(400, 300, finger(2)); up(60, 50, pen); up(400, 300, finger(2));
    expect(on.box.mock.calls).toEqual([[{ x: 20, y: 20 }, { x: 120, y: 100 }]]);
  });
});

describe("Space", () => {
  it.each(["a button", "nothing"])("moves the picture when the focus is on %s, and presses nothing", (where) => {
    const at = where === "nothing" ? document.body : panel, click = vi.fn();
    panel.addEventListener("click", click);
    if (at === panel) panel.focus();
    expect(key("keydown", at)).toBe(true);
    down(); move(30, 15); up(60, 50); expect(key("keyup", at)).toBe(true);
    expect(pan).toHaveBeenCalledWith({ x: -20, y: -5 }, true);
    expect(engine).toEqual([]);
    expect(on.box).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  });
  it("is a letter in a text field, and a key of its own in a window", () => {
    expect(key("keydown", field)).toBe(false);
    const dialog = document.body.appendChild(document.createElement("div"));
    dialog.setAttribute("role", "dialog");
    expect(key("keydown", dialog.appendChild(document.createElement("button")))).toBe(false);
    down(); up(60, 50); expect(on.box).toHaveBeenCalledOnce();
  });
  it("still presses a control for who works with the keyboard alone", () => {
    const click = vi.fn(), sees = panel.matches.bind(panel);
    panel.addEventListener("click", click);
    panel.matches = ((q: string) => q === ":focus-visible" || sees(q)) as typeof panel.matches;
    key("keydown", panel); expect(click).not.toHaveBeenCalled();
    key("keyup", panel); expect(click).toHaveBeenCalledOnce();
  });
  it("does not change a drag that is under way, in either direction", () => {
    down(); key("keydown"); move(40, 40); up(60, 50);
    expect(on.box).toHaveBeenCalledOnce(); // begun as a box
    down(); key("keyup"); move(20, 20); up(60, 50); // and from now on it moves, also when the key is up first
    expect(pan).toHaveBeenCalledOnce();
    expect(on.box).toHaveBeenCalledOnce();
    down(); up(60, 50);
    expect(on.box).toHaveBeenCalledTimes(2);
  });
  it("leaves an outline that is begun as it is", () => {
    hands.setTool("polygon");
    down(); up(10, 10); engine = [];
    key("keydown"); down(); move(40, 40); up(60, 50); key("keyup");
    expect(pan).toHaveBeenCalledOnce();
    expect(engine).toEqual([]);
    expect(on.cancelDrawing).not.toHaveBeenCalled();
  });
  it("is let go when the window loses the keyboard", () => {
    key("keydown"); window.dispatchEvent(new Event("blur"));
    down(); up(60, 50);
    expect(on.box).toHaveBeenCalledOnce();
  });
});

describe("the keys of the picture", () => {
  const press = (key: string) => {
    const canvas = document.querySelector("#canvas")!;
    let heard = false; // the viewer hears a key only while its navigation is on
    canvas.addEventListener("keydown", () => { heard = nav; }, { once: true });
    canvas.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    return heard;
  };
  it("work with a tool in the hand, and the next drag draws", () => {
    down(); up(12, 12);
    expect(nav).toBe(false);
    for (const key of ["ArrowLeft", "+", "-", "0"]) expect(press(key), key).toBe(true);
    expect(nav).toBe(false); // else a turn of the wheel would count twice
    down(); up(60, 50);
    expect(on.box).toHaveBeenCalledOnce();
  });
  it("wait while a box is being drawn", () => {
    down();
    expect(press("ArrowLeft")).toBe(false);
  });
});

describe("Enter on the picture", () => {
  const enter = (at: Element) => at.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  const canvas = () => document.querySelector("#canvas")!;
  it.each(["rectangle", "polygon"] as const)("asks for a place with %s in the hand", (tool) => {
    hands.setTool(tool);
    enter(canvas());
    expect(on.place).toHaveBeenCalledOnce();
  });
  it("means nothing without a tool, and on something else it is for that", () => {
    enter(panel);
    enter(canvas().appendChild(document.createElement("button"))); // a corner of an outline
    hands.setTool(null);
    enter(canvas());
    expect(on.place).not.toHaveBeenCalled();
  });
});
