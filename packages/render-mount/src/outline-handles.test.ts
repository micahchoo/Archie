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
  const h = createOutlineHandles({ ...v, toImage: (x, y) => ({ x: (x - 10) / 0.5, y: y / 0.5 }) }, { move, change });
  const corners = () => [...v.element.querySelectorAll("button")];
  const key = (i: number, name: string) => corners()[i]!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
  const up = (i: number, name: string) => corners()[i]!.dispatchEvent(new KeyboardEvent("keyup", { key: name, bubbles: true }));
  const pointer = (i: number, type: string, x: number, y: number) => corners()[i]!.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0 }));
  return { v, h, change, move, corners, key, up, pointer };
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
