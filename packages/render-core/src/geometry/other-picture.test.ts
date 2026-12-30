import { expect, it } from "vitest";
import type { W3CTarget } from "../wadm/types.js";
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
