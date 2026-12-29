import { describe, expect, it } from "vitest";
import { middlePlace, valueOfShape } from "./overlay-shape.js";

const size = { width: 1000, height: 600 };
describe("the place that the keyboard puts in the view", () => {
  it("is a third of the part of the picture that is on the screen, in its middle", () => {
    expect(middlePlace("rectangle", { x: 300, y: 0, w: 300, h: 150 }, size)).toEqual({ kind: "rect", box: { x: 400, y: 50, w: 100, h: 50 } });
  });
  it("does not count what is beside the picture", () => {
    expect(middlePlace("rectangle", { x: -500, y: -300, w: 2000, h: 1200 }, size)).toEqual({ kind: "rect", box: { x: 1000 / 3, y: 200, w: 1000 / 3, h: 200 } });
  });
  it("has four corners of its own with Outline", () => {
    expect(valueOfShape(middlePlace("polygon", { x: 0, y: 0, w: 300, h: 300 }, size)!)).toContain("100,100 200,100 200,200 100,200");
  });
  it("is nowhere when the picture is not on the screen", () => {
    expect(middlePlace("rectangle", { x: 1200, y: 0, w: 300, h: 300 }, size)).toBeNull();
  });
});
