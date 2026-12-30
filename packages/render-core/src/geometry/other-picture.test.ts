import { expect, it } from "vitest";
import type { W3CTarget } from "../wadm/types.js";
import { outlineOf } from "./outline.js";
import { readShapesWith } from "./selector.js";
import { hasSameShape, onOtherPicture } from "./other-picture.js";

const on = (type: "FragmentSelector" | "SvgSelector", value: string): W3CTarget => ({ source: "c", selector: { type, value } }) as W3CTarget;
const valueOf = (t: W3CTarget) => (t as { selector: { value: string } }).selector.value;
const small = { width: 400, height: 300 }, large = { width: 1600, height: 1200 }, tall = { width: 400, height: 600 };

it("knows the same shape in another size, with room for a crop of a few pixels", () => {
  expect([hasSameShape(small, large), hasSameShape(small, { width: 1607, height: 1200 }), hasSameShape(small, tall), hasSameShape(small, { width: 300, height: 400 }), hasSameShape({}, small)]).toEqual([true, true, false, false, false]);
});
it("keeps the share that a box, an outline and the part of a section have", () => {
  expect(valueOf(onOtherPicture.target(on("FragmentSelector", "xywh=pixel:10,20,50,40"), small, large).value)).toBe("xywh=pixel:40,80,200,160");
  expect(valueOf(onOtherPicture.target(on("SvgSelector", `<svg><polygon points="0,0 10,0 10,10"/></svg>`), small, tall).value)).toBe(`<svg><polygon points="0,0 10,0 10,20"/></svg>`);
  expect(onOtherPicture.fragment("xywh=10,20,50,40", small, tall).value).toBe("xywh=10,40,50,80");
});
it("leaves a time, a share of the frame, and a place that has no size to compare with", () => {
  for (const value of ["t=1,2", "xywh=percent:10,10,20,20", "t=1,2&xywh=percent:10,10,20,20"]) expect(onOtherPicture.fragment(value, small, tall).value).toBe(value);
  expect(onOtherPicture.fragment("xywh=1,2,3,4", {}, tall)).toEqual({ value: "xywh=1,2,3,4" });
});
it("a small box on a much smaller picture is still a box", () => {
  expect(onOtherPicture.fragment("xywh=pixel:101,101,2,2", { width: 4000, height: 4000 }, { width: 400, height: 400 }).value).toBe("xywh=pixel:10,10,1,1");
});
it("says what it cannot read", () => {
  expect(onOtherPicture.target(on("SvgSelector", "<svg><text>x</text></svg>"), small, large).unscalable).toBeDefined();
});
readShapesWith(outlineOf);
it.each([
  '<ellipse cx="80" cy="60" rx="50" ry="25" />', '<circle cx="200" cy="60" r="30"></circle>', '<line x1="260" y1="30" x2="360" y2="90" />', '<polyline points="260,130 310,190 360,130" />',
  '<path d="M 30 160 C 60 110 100 110 130 160" />', '<path d="M 170 160 C 180 120 220 120 230 160 C 220 200 180 200 170 160 Z" />',
])("a shape of another program goes along, and stays open or closed: %s", (svg) => {
  const shape = (value: string) => {
    const { points, isOpen } = outlineOf(value)!, [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
    return { box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], open: isOpen === true };
  };
  const was = shape(`<svg>${svg}</svg>`), { value, unscalable } = onOtherPicture.target(on("SvgSelector", `<svg>${svg}</svg>`), small, large), is = shape(valueOf(value));
  expect(unscalable).toBeUndefined();
  expect(is.open).toBe(was.open);
  is.box.forEach((n, i) => expect(Math.abs(n - was.box[i]! * 4)).toBeLessThan(1));
});
