import { expect, it } from "vitest";
import { clipShape, isFlat } from "./overlay-shape.js";
import { isPictureKey } from "./osd-open.js";

const size = { width: 100, height: 80 };

it("what is drawn past the edge ends at the edge, and a shape beside the picture is nothing", () => {
  expect(clipShape({ kind: "rect", box: { x: -30, y: 70, w: 50, h: 40 } }, size)).toEqual({ kind: "rect", box: { x: 0, y: 70, w: 20, h: 10 } });
  expect(clipShape({ kind: "polygon", points: [{ x: -5, y: 10 }, { x: 50, y: 200 }, { x: 20, y: 5 }] }, size)).toEqual({ kind: "polygon", points: [{ x: 0, y: 10 }, { x: 50, y: 80 }, { x: 20, y: 5 }] });
  expect(isFlat(clipShape({ kind: "rect", box: { x: -30, y: 10, w: 20, h: 40 } }, size))).toBe(true);
});

it("the keys that mirror and turn the picture are off, and so are the letters that move it", () => {
  expect([..."fFrRwasdjk"].filter(isPictureKey)).toEqual([]);
  expect(["ArrowLeft", "+", "-", "0"].every(isPictureKey)).toBe(true);
});
