import { describe, expect, it } from "vitest";
import type { W3CSelector, W3CTarget } from "../wadm/types.js";
import { pictureTurns, turnFragment, turnTarget, type Quarter } from "./turn.js";

const box = (value: string): W3CSelector => ({ type: "FragmentSelector", value });
const svg = (shape: string): W3CSelector => ({ type: "SvgSelector", value: `<svg xmlns="http://www.w3.org/2000/svg">${shape}</svg>` });
const on = (selector: W3CSelector | W3CSelector[]): W3CTarget => ({ type: "SpecificResource", source: "https://x.example/c", selector });
const turned = (selector: W3CSelector, quarter: Quarter = 1) => ((turnTarget(on(selector), 400, 300, quarter).value as { selector: W3CSelector }).selector).value.replace(/<\/?svg[^>]*>/g, "");

describe("a quarter turn of a 400 × 300 picture", () => {
  it("to the right: what was at the top left is at the top right", () => {
    expect(turned(box("xywh=pixel:10,20,50,40"))).toBe("xywh=pixel:240,10,40,50");
    expect(turned(svg('<polygon points="10,20 60,20 60,60"/>'))).toBe('<polygon points="280,10 280,60 240,60"/>');
    expect(turned(svg('<rect x="10" y="20" width="50" height="40" rx="3" ry="5"/>'))).toBe('<rect x="240" y="10" width="40" height="50" rx="5" ry="3"/>');
    expect(turned(svg('<circle class="a" cx="10" cy="20" r="7"/>'))).toBe('<circle class="a" cx="280" cy="10" r="7"/>');
    expect(turned(svg('<ellipse cx="10" cy="20" rx="7" ry="4"/>'))).toBe('<ellipse cx="280" cy="10" rx="4" ry="7"/>');
    expect(turned(svg("<line x1='10' y1='20' x2='60' y2='30'/>"))).toBe("<line x1='280' y1='10' x2='270' y2='60'/>");
  });
  it("to the left: what was at the top left is at the bottom left", () => {
    expect(turned(box("xywh=10,20,50,40"), -1)).toBe("xywh=20,340,40,50");
    expect(turned(svg('<polygon points="10,20 60,20 60,60"/>'), -1)).toBe('<polygon points="20,390 20,340 60,340"/>');
  });
  it("turns a part in percent on its own scale, and leaves a time", () => {
    expect(turned(box("t=1,2&xywh=percent:10,20,50,40"))).toBe("t=1,2&xywh=percent:40,10,40,50");
    expect(turnFragment("t=1,2", 400, 300, 1).value).toBe("t=1,2");
  });
  it("writes a place that the shape leaves out", () => {
    expect(turned(svg('<rect width="50" height="40"/>'))).toBe('<rect width="40" height="50" x="260"/>');
    expect(turned(svg('<circle r="7"/>'))).toBe('<circle r="7" cx="300"/>');
  });
});

const shapes: [string, W3CSelector | W3CSelector[]][] = [
  ["a box", box("xywh=pixel:10,20,50,40")],
  ["a box with parts of pixels", box("xywh=pixel:10.123,20.7,50.01,40.3333")],
  ["a box over the edge", box("xywh=pixel:-5,280,50,40")],
  ["percent", box("xywh=percent:10.5,20,50,40")],
  ["a polygon", svg('<polygon points="10.12,20.5 60,20 60.07,60"/>')],
  ["a polyline with other spaces", svg('<polyline fill="none" points="10 20, 60 20, 60 60"/>')],
  ["a rect with round corners", svg('<rect x="10" y="20" width="50" height="40" rx="3" ry="5"/>')],
  ["a circle", svg('<circle cx="10" cy="20" r="7.5"/>')],
  ["an ellipse", svg('<ellipse cx="10" cy="20" rx="7" ry="4"/>')],
  ["a line", svg('<line x1="10" y1="20" x2="60" y2="30"/>')],
  ["two shapes in a group", svg('<g><circle cx="10" cy="20" r="7"/><polygon points="1,2 3,4 5,6"/></g>')],
  ["two selectors", [box("xywh=pixel:1,2,3,4"), svg('<circle cx="10" cy="20" r="7"/>')]],
];
describe("four quarter turns give the first numbers again", () => {
  it.each(shapes)("%s", (_name, selector) => {
    for (const quarter of [1, -1] as const) {
      let target = on(selector);
      for (let i = 0; i < 4; i++) {
        const { value, unscalable } = turnTarget(target, i % 2 ? 300 : 400, i % 2 ? 400 : 300, quarter);
        expect(unscalable).toBeUndefined();
        expect(value).not.toEqual(target);
        target = value;
      }
      expect(target).toEqual(on(selector));
    }
  });
  it.each(shapes)("%s, there and back", (_name, selector) => {
    expect(turnTarget(turnTarget(on(selector), 400, 300, 1).value, 300, 400, -1).value).toEqual(on(selector));
  });
});

describe("the places of a copy from before or after a turn", () => {
  const of = (turned: 0 | 1 | 2 | 3) => ({ ...(turned % 2 ? { width: 300, height: 400 } : { width: 400, height: 300 }), ...(turned ? { turned } : {}) });
  const bring = (from: ReturnType<typeof of>, to: ReturnType<typeof of>, target: W3CTarget) => pictureTurns.target(target, from, (pictureTurns.of(to) - pictureTurns.of(from) + 4) % 4);
  it("go to where the thing is on the other side", () => {
    expect(bring(of(0), of(1), on(box("xywh=pixel:10,20,50,40"))).value).toEqual(on(box("xywh=pixel:240,10,40,50")));
    expect(bring(of(1), of(0), on(box("xywh=pixel:240,10,40,50"))).value).toEqual(on(box("xywh=pixel:10,20,50,40")));
    expect(pictureTurns.fragment("xywh=pixel:10,20,50,40", of(0), 1)).toEqual({ value: "xywh=pixel:240,10,40,50" });
  });
  it.each(shapes)("by each difference, there and back: %s", (_name, selector) => {
    for (const a of [0, 1, 2, 3] as const) for (const b of [0, 1, 2, 3] as const) {
      let step = on(selector), at = of(a) as { width: number; height: number };
      for (let i: number = a; i % 4 !== b; i++) { step = turnTarget(step, at.width, at.height, 1).value; at = { width: at.height, height: at.width }; }
      expect(bring(of(a), of(b), on(selector))).toEqual({ value: step });
      expect(bring(of(b), of(a), step)).toEqual({ value: on(selector) });
    }
  });
  it("what cannot be turned comes back as it was, and says so", () => {
    const odd = on(svg('<path d="M0 0"/>'));
    expect(pictureTurns.target(odd, of(0), 2)).toEqual({ value: odd, unscalable: expect.any(String) });
  });
  it("without a size nothing is guessed", () => {
    expect(pictureTurns.target(on(box("xywh=pixel:1,2,3,4")), {}, 1).unscalable).toBeTruthy();
    expect(pictureTurns.target("https://x.example/c", {}, 1)).toEqual({ value: "https://x.example/c" });
  });
});

it("a note on the whole picture stays as it is", () => {
  for (const target of ["https://x.example/c", { source: "https://x.example/c" }] satisfies W3CTarget[]) expect(turnTarget(target, 400, 300, 1)).toEqual({ value: target });
});

describe("what cannot be turned is told, and comes back as it was", () => {
  it.each([
    ["a path", svg('<path d="M0 0 L10 10"/>')],
    ["a transform", svg('<rect transform="scale(2)" x="1" y="1" width="2" height="2"/>')],
    ["text", svg('<text x="1" y="1">a</text>')],
    ["other units", svg('<rect x="10%" y="1" width="2" height="2"/>')],
    ["nothing", svg("")],
    ["a box that is not one", box("xywh=1,2,3")],
    ["another kind", { type: "CssSelector", value: "#a" } as unknown as W3CSelector],
    ["one of two", [box("xywh=1,2,3,4"), svg('<path d="M0 0"/>')]],
  ] as [string, W3CSelector | W3CSelector[]][])("%s", (_name, selector) => {
    const { value, unscalable } = turnTarget(on(selector), 400, 300, 1);
    expect(unscalable).toBeTruthy();
    expect(value).toEqual(on(selector));
  });
});
