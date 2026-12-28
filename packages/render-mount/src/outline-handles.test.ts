// The handles on the open note's outline, driven through a fake picture. That they can be taken with a real pointer
// is in apps/studio/e2e/item-screen.spec.ts.
import { describe, expect, it, vi } from "vitest";
import { createOutlineHandles, HANDLE, moveCorner } from "./outline-handles.js";
import { fakeView } from "./fake-overlay-view.js";
import type { AnnotationLike } from "@render/core";

const note = (value: string, id = "n", type = "FragmentSelector"): AnnotationLike => ({ id, target: { source: "c", selector: { type, conformsTo: "x", value } } });
const box = note("xywh=pixel:100,50,200,80");
const outline = note('<svg><polygon points="0,0 100,0 50,80" /></svg>', "p", "SvgSelector");
const valueOf = (a: AnnotationLike) => (a.target as { selector: { value: string } }).selector.value;

function setup() {
  const v = fakeView();
  v.move({ scale: 0.5, x: 10, y: 0 });
  const change = vi.fn<(a: AnnotationLike) => void>(), move = vi.fn();
  const h = createOutlineHandles({ ...v, toImage: (x, y) => ({ x: (x - 10) / 0.5, y: y / 0.5 }), size: () => ({ width: 400, height: 300 }) }, { move, change });
  const corners = () => [...v.element.querySelectorAll<HTMLElement>("button[aria-label^=Corner]")];
  const mover = () => v.element.querySelector<HTMLElement>("button[aria-label^=The]"), line = () => v.element.querySelector<SVGElement>(".archie-outline-line");
  const press = (on: Element, type: string, x: number, y: number, pointerType = "mouse") => {
    const e = new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0, pointerType });
    const stop = vi.spyOn(e, "stopPropagation");
    on.dispatchEvent(e);
    return stop.mock.calls.length > 0; // else the picture has it
  };
  const key = (i: number, name: string) => corners()[i]!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
  const up = (i: number, name: string) => corners()[i]!.dispatchEvent(new KeyboardEvent("keyup", { key: name, bubbles: true }));
  const pointer = (i: number, type: string, x: number, y: number) => corners()[i]!.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0 }));
  return { v, h, change, move, corners, key, up, pointer, mover, line, press };
}

describe("the handles of an outline", () => {
  it("stand on each corner, follow the camera, and are large enough for a finger", () => {
    const { v, h, corners } = setup();
    h.show(box);
    expect(corners()).toHaveLength(4);
    expect(corners()[0]!.style.transform).toBe(`translate(${60 - HANDLE / 2}px, ${25 - HANDLE / 2}px)`);
    v.move({ scale: 1, x: 0, y: 0 });
    expect(corners()[0]!.style.transform).toBe(`translate(${100 - HANDLE / 2}px, ${50 - HANDLE / 2}px)`);
    expect(HANDLE).toBeGreaterThanOrEqual(24);
    h.show(outline);
    expect(corners()).toHaveLength(3);
    h.show({ id: "whole", target: "c" });
    expect(corners()).toHaveLength(0);
  });

  it("a drag moves one corner, and the change is told once, at the end, with the rest of the note as it was", () => {
    const { h, change, move, pointer } = setup();
    h.show(box);
    pointer(2, "pointerdown", 163, 66); // 3 and 1 px beside the corner: it must not jump
    pointer(2, "pointermove", 173, 76);
    pointer(2, "pointermove", 183, 86);
    expect(change).not.toHaveBeenCalled();
    expect(move).toHaveBeenLastCalledWith("n", { kind: "rect", box: { x: 100, y: 50, w: 240, h: 120 } });
    pointer(2, "pointerup", 183, 86);
    expect(change).toHaveBeenCalledTimes(1);
    expect(change.mock.calls[0]![0]).toEqual(note("xywh=pixel:100,50,240,120"));
  });

  it("moves with the arrow keys, and a key that is held is one change", () => {
    const { h, change, key, up } = setup();
    h.show(outline);
    key(2, "ArrowRight"); key(2, "ArrowRight"); key(2, "ArrowDown");
    expect(change).not.toHaveBeenCalled();
    up(2, "ArrowDown");
    expect(change).toHaveBeenCalledTimes(1);
    expect(valueOf(change.mock.calls[0]![0])).toBe('<svg><polygon points="0,0 100,0 66,88" /></svg>');
  });

  it("tells nothing after a press that moved nothing, after Escape, and when nothing would be left of the outline", () => {
    const { h, change, move, pointer, key, up } = setup();
    h.show(box);
    pointer(0, "pointerdown", 60, 25); pointer(0, "pointerup", 60, 25);
    key(0, "ArrowLeft"); key(0, "Escape"); up(0, "Escape");
    pointer(0, "pointerdown", 60, 25); pointer(0, "pointermove", 160, 25); pointer(0, "pointerup", 160, 25);
    expect(change).not.toHaveBeenCalled();
    expect(move).toHaveBeenLastCalledWith("n", { kind: "rect", box: { x: 100, y: 50, w: 200, h: 80 } });
  });

  it("takes no slip of the hand on a corner, and Escape in a drag puts the outline back and goes no further", () => {
    const { h, change, move, pointer } = setup();
    h.show(box);
    pointer(2, "pointerdown", 160, 65); pointer(2, "pointermove", 161, 66); pointer(2, "pointerup", 161, 66);
    expect(change).not.toHaveBeenCalled();
    const text = document.body.appendChild(document.createElement("textarea")), heard = vi.fn();
    text.addEventListener("keydown", heard);
    const escape = () => text.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    pointer(2, "pointerdown", 160, 65); pointer(2, "pointermove", 190, 95);
    escape();
    expect(move).toHaveBeenLastCalledWith("n", { kind: "rect", box: { x: 100, y: 50, w: 200, h: 80 } });
    pointer(2, "pointermove", 220, 125); pointer(2, "pointerup", 220, 125);
    expect(change).not.toHaveBeenCalled();
    expect(heard).not.toHaveBeenCalled();
    escape();
    expect(heard).toHaveBeenCalledTimes(1); // no drag: it closes the note
    text.remove();
  });

  it("moves as a whole by its line, tells it once, and stays in the picture", () => {
    const { h, change, move, line, press } = setup();
    h.show(box);
    expect(line()!.getAttribute("points")).toBe("60,25 160,25 160,65 60,65");
    expect([line()!.getAttribute("fill"), line()!.style.pointerEvents]).toEqual(["none", "stroke"]); // inside, the picture is taken
    expect(press(line()!, "pointerdown", 100, 25)).toBe(true);
    press(line()!, "pointermove", 102, 26); // the hand shakes: no move
    expect(move).not.toHaveBeenCalled();
    press(line()!, "pointermove", 110, 35);
    expect(change).not.toHaveBeenCalled();
    press(line()!, "pointerup", 110, 35);
    expect(change.mock.calls.map(([a]) => valueOf(a))).toEqual(["xywh=pixel:120,70,200,80"]);
    press(line()!, "pointerdown", 100, 25); press(line()!, "pointermove", 900, 900); press(line()!, "pointerup", 900, 900);
    expect(valueOf(change.mock.calls[1]![0])).toBe("xywh=pixel:200,220,200,80");
  });

  it("a finger on the line moves the picture; the round button moves the outline", () => {
    const { h, change, line, mover, press } = setup();
    h.show(outline);
    expect(press(line()!, "pointerdown", 30, 0, "touch")).toBe(false);
    press(line()!, "pointermove", 60, 40, "touch"); press(line()!, "pointerup", 60, 40, "touch");
    expect(change).not.toHaveBeenCalled();
    expect(press(mover()!, "pointerdown", 35, 54, "touch")).toBe(true);
    press(mover()!, "pointermove", 45, 64, "touch"); press(mover()!, "pointerup", 45, 64, "touch");
    expect(valueOf(change.mock.calls[0]![0])).toBe('<svg><polygon points="20,20 120,20 70,100" /></svg>');
    for (const type of ["keydown", "keyup"]) mover()!.dispatchEvent(new KeyboardEvent(type, { key: "ArrowRight", bubbles: true, cancelable: true }));
    expect(valueOf(change.mock.calls[1]![0])).toBe('<svg><polygon points="28,20 128,20 78,100" /></svg>');
    h.show({ id: "whole", target: "c" });
    expect([line(), mover()]).toEqual([null, null]);
  });

  it("stores a move that a key still holds when the mark is painted again, when another note opens, and at the end", () => {
    const { h, change, key } = setup();
    h.show(box);
    key(2, "ArrowRight");
    h.show(box); // the pointer goes over a row, and the marks get another style
    key(2, "ArrowRight");
    h.show(outline);
    expect(change.mock.calls.map(([a]) => valueOf(a))).toEqual(["xywh=pixel:100,50,216,80"]);
    key(0, "ArrowRight");
    h.destroy();
    expect(change).toHaveBeenCalledTimes(2);
  });

  it("a corner stops at the edge of the picture; Backspace and Delete on it do nothing, and go no further", () => {
    const { v, h, change, corners, pointer } = setup();
    document.body.append(v.element);
    h.show(box);
    pointer(0, "pointerdown", 60, 25); pointer(0, "pointermove", -900, -900); pointer(0, "pointerup", -900, -900);
    expect(valueOf(change.mock.calls[0]![0])).toBe("xywh=pixel:0,0,300,130");
    const seen = vi.fn();
    document.body.addEventListener("keydown", seen);
    for (const name of ["Backspace", "Delete"]) corners()[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
    expect(seen).not.toHaveBeenCalled();
    document.body.removeEventListener("keydown", seen);
    v.element.remove();
  });

  it("keeps its buttons, and so the focus, when the host stores the change and shows the note again", () => {
    const { h, corners } = setup();
    h.show(box);
    const first = corners()[0];
    h.show(note("xywh=pixel:90,50,210,80"));
    expect(corners()[0]).toBe(first);
    h.show(note("xywh=pixel:90,50,210,80", "other"));
    expect(corners()[0]).not.toBe(first);
  });
});

it("a box that is turned inside out is still a box", () => {
  expect(moveCorner({ kind: "rect", box: { x: 10, y: 10, w: 10, h: 10 } }, 0, { x: 50, y: 40 })).toEqual({ kind: "rect", box: { x: 20, y: 20, w: 30, h: 20 } });
});
