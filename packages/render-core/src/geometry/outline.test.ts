import { describe, expect, it } from "vitest";
import { outlineOf } from "./outline.js";
import { parsePolygonPoints, readShapesWith, selectorBBox, svgOfOutline } from "./selector.js";
import { scaleSvgSelectorValue } from "./rescale.js";

readShapesWith(outlineOf);
const rounded = (svg: string) => { const b = selectorBBox({ type: "SvgSelector", value: svg })!; return [b.x, b.y, b.w, b.h].map((n) => Math.round(n * 10) / 10); };
const corners = (svg: string) => outlineOf(svg)!.points.map((p) => [p.x, p.y].map((n) => Math.round(n * 1000) / 1000));

describe("the outline that an SVG selector means", () => {
  it.each([
    ["paper.js, for Mirador: a box", '<svg xmlns="http://www.w3.org/2000/svg"><path d="M10,60l0,-40l50,0l0,40z" stroke-width="3"/></svg>', [[10, 60], [10, 20], [60, 20], [60, 60]]],
    ["paper.js: a box in moved groups", '<svg><g transform="translate(5,-7.5)"><path transform="matrix(0.5,0,0,0.5,10,20)" d="M10,10h20v20h-20z"/></g></svg>', [[20, 17.5], [30, 17.5], [30, 27.5], [20, 27.5]]],
    ["a group that has ended moves nothing", '<svg><g transform="translate(5 5)"><title>a</title></g><polygon points="0,0 10,0 10,10"/></svg>', [[0, 0], [10, 0], [10, 10]]],
    ["a box at an angle, about its middle", '<svg><rect x="0" y="10" width="20" height="40" transform="rotate(90 10 30)" /></svg>', [[30, 20], [30, 40], [-10, 40], [-10, 20]]],
    ["a box at an angle, about the corner of the picture", '<svg><rect x="10" y="20" width="30" height="40" transform="rotate(90)"/></svg>', [[-20, 10], [-20, 40], [-60, 40], [-60, 10]]],
    ["Recogito, Annotorious: an outline", '<svg><polygon points="10,10 110,10 60,90"></polygon></svg>', [[10, 10], [110, 10], [60, 90]]],
    ["a polygon with a transform", '<svg><polygon transform="scale(2 1) skewX(45)" points="0,0 10,0 10,10"/></svg>', [[0, 0], [20, 0], [40, 10]]],
  ])("%s", (_name, svg, want) => {
    expect(corners(svg)).toEqual(want);
    expect(outlineOf(svg)).toEqual({ points: expect.any(Array) });
    expect(parsePolygonPoints(svg)).toEqual(outlineOf(svg)!.points);
  });
  it.each([
    ["paper.js: an ellipse", '<path d="M100,80c0,-11.04569 8.95431,-20 20,-20c11.04569,0 20,8.95431 20,20c0,11.04569 -8.95431,20 -20,20c-11.04569,0 -20,-8.95431 -20,-20z"/>', [100, 60, 40, 40]],
    ["arcs", '<path d="M10 50a40 20 0 1 1 80 0a40 20 0 1 1-80 0z"/>', [10, 30, 80, 40]],
    ["an arc that is too small for its ends grows", '<path d="M10 50A1 1 0 0 1 30 50Z"/>', [10, 40, 20, 10]],
    ["quadratic and smooth curves", '<path d="M0 0Q10 20 20 0T40 0Z"/>', [0, -10, 40, 20]],
    ["an ellipse", '<ellipse cx="100" cy="80" rx="20" ry="10"/>', [80, 70, 40, 20]],
    ["a circle", '<circle cx="100" cy="80" r="20"/>', [80, 60, 40, 40]],
  ])("%s", (_name, shape, want) => expect(rounded(`<svg>${shape}</svg>`)).toEqual(want));
  it("a shape with a hole keeps its parts, and the hole is outside", () => {
    const svg = '<svg><g><path fill-rule="evenodd" d="M 10 20 L 90 20 L 90 80 Z M 60 30 L 80 30 L 80 50 Z" /></g></svg>', outline = outlineOf(svg)!;
    expect(outline.parts!.map((p) => p.length)).toEqual([3, 3]);
    expect(rounded(svg)).toEqual([10, 20, 80, 60]);
    expect(outlineOf(svgOfOutline(outline))).toEqual(outline);
  });
  it("a line is open, and stays so", () => {
    for (const shape of ['<path d="M10,10l20,0l0,20"/>', '<polyline points="10,10 30,10 30,30"/>']) {
      expect(outlineOf(`<svg>${shape}</svg>`)).toEqual({ points: [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }], isOpen: true });
    }
    expect(svgOfOutline(outlineOf('<svg><line x1="1" y1="2" x2="3" y2="4"/></svg>')!)).toBe('<svg><path d="M 1 2 L 3 4" /></svg>');
  });
  it.each(["<svg></svg>", "", '<svg><text x="1" y="1">a</text></svg>', '<svg><path d="M 1 2 L 3"/></svg>', '<svg><path d="M1 1"/></svg>', '<svg><polygon points="NaN"/></svg>', '<svg><circle cx="a" cy="1" r="2"/></svg>', '<svg><polygon transform="turn(1)" points="0,0 1,0 1,1"/></svg>'])("nothing in %s", (svg) => expect(outlineOf(svg)).toBeNull());
});

it("a published copy with smaller images has a path and a moved shape in the right place", () => {
  const half = { sx: 0.5, sy: 0.5 };
  expect(scaleSvgSelectorValue('<svg><path d="M10,60l0,-40l50,0l0,40z"/></svg>', half)).toEqual({ value: '<svg><polygon points="5,30 5,10 30,10 30,30" /></svg>' });
  expect(scaleSvgSelectorValue('<svg><g transform="translate(50,50)"><polygon points="10,10 20,10 15,20" /></g></svg>', half)).toEqual({ value: '<svg><polygon points="30,30 35,30 32.5,35" /></svg>' });
});
