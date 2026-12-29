import { describe, it, expect } from "vitest";
import {
  parseFragmentXYWH,
  parsePolygonPoints,
  polygonBBox,
  selectorBBox,
  selectorOf,
  isDegenerateSelectorValue,
  shapeLabel,
  isPlainShape,
} from "./selector.js";
import type { W3CFragmentSelector, W3CSvgSelector } from "../wadm/types.js";

// Pure selector parsing + geometry (spike-0001 module 5, CLEAN-LIFT from anvil
// storage/annotations.ts:19 + annotation-fields.ts:67). polygon->bbox is the piece the
// fitBounds nav contract needs (goToTarget is rect-only); the OSD wiring is Phase 1.

describe("parseFragmentXYWH", () => {
  it("parses the pixel: media-fragment form", () => {
    expect(parseFragmentXYWH("xywh=pixel:10,20,30,40")).toEqual({ x: 10, y: 20, w: 30, h: 40 });
  });
  it("parses the bare xywh form", () => {
    expect(parseFragmentXYWH("xywh=10,20,30,40")).toEqual({ x: 10, y: 20, w: 30, h: 40 });
  });
  it("returns null for non-rect / malformed values", () => {
    expect(parseFragmentXYWH("t=0,5")).toBeNull();
    expect(parseFragmentXYWH("xywh=pixel:1,2,NaN,4")).toBeNull();
    expect(parseFragmentXYWH("garbage")).toBeNull();
  });
});

describe("parsePolygonPoints + polygonBBox", () => {
  it("extracts polygon points from an SVG selector value", () => {
    expect(parsePolygonPoints("<svg><polygon points='0,0 10,0 10,10 0,10'/></svg>")).toEqual([
      { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 },
    ]);
  });
  it("returns null for a degenerate (NaN / empty) polygon", () => {
    expect(parsePolygonPoints("<svg><polygon points='NaN'/></svg>")).toBeNull();
    expect(parsePolygonPoints("<svg><polygon points=''/></svg>")).toBeNull();
  });
  it("computes the bounding box of a point set", () => {
    expect(polygonBBox([{ x: 2, y: 3 }, { x: 12, y: 3 }, { x: 7, y: 9 }])).toEqual({ x: 2, y: 3, w: 10, h: 6 });
  });
  it("returns null for an empty point set", () => {
    expect(polygonBBox([])).toBeNull();
  });
});

describe("selectorBBox — unifies rect + polygon to a box (fitBounds input)", () => {
  it("rect selector -> its xywh box", () => {
    const sel: W3CFragmentSelector = { type: "FragmentSelector", value: "xywh=pixel:5,5,20,10" };
    expect(selectorBBox(sel)).toEqual({ x: 5, y: 5, w: 20, h: 10 });
  });
  it("polygon selector -> the polygon bounding box", () => {
    const sel: W3CSvgSelector = { type: "SvgSelector", value: "<svg><polygon points='0,0 100,0 50,40'/></svg>" };
    expect(selectorBBox(sel)).toEqual({ x: 0, y: 0, w: 100, h: 40 });
  });
});

describe("isDegenerateSelectorValue (the rect+polygon safety guard, anvil annotations.ts:19)", () => {
  it("flags NaN polygons, empty paths, empty polygons", () => {
    expect(isDegenerateSelectorValue("<polygon points='NaN'/>")).toBe(true);
    expect(isDegenerateSelectorValue('<path d=""/>')).toBe(true);
    expect(isDegenerateSelectorValue("<polygon points=''/>")).toBe(true);
  });
  it("passes valid rect and polygon selectors", () => {
    expect(isDegenerateSelectorValue("xywh=pixel:1,2,3,4")).toBe(false);
    expect(isDegenerateSelectorValue("<polygon points='0,0 1,1 2,0'/>")).toBe(false);
  });
});

describe("shapeLabel + isPlainShape", () => {
  it("labels the two v1 shapes", () => {
    expect(shapeLabel({ type: "FragmentSelector", value: "xywh=pixel:0,0,1,1" })).toBe("Rect");
    expect(shapeLabel({ type: "SvgSelector", value: "<polygon points='0,0 1,1 2,0'/>" })).toBe("Polygon");
  });
  it("labels deferred (v1.1) shapes so they can be detected and rejected", () => {
    expect(shapeLabel({ type: "SvgSelector", value: "<ellipse cx='1' cy='1' rx='2' ry='2'/>" })).toBe("Ellipse");
    expect(shapeLabel({ type: "SvgSelector", value: "<path d='M0 0 L1 1'/>" })).toBe("Path");
  });
  it("isPlainShape: a box, or one outline without a transform", () => {
    const svg = (value: string) => isPlainShape({ type: "SvgSelector", value });
    expect(isPlainShape({ type: "FragmentSelector", value: "xywh=pixel:0,0,1,1" })).toBe(true);
    expect(["<polygon points='0,0 1,1 2,0'/>", '<svg xmlns="x"><polygon points="0,0 1,1 2,0"></polygon></svg>'].map(svg)).toEqual([true, true]);
    expect(["<ellipse cx='1' cy='1' rx='2' ry='2'/>", "<svg><polygon transform='scale(2)' points='0,0 1,1 2,0'/></svg>", "<svg><g transform='scale(2)'><polygon points='0,0 1,1 2,0'/></g></svg>"].map(svg)).toEqual([false, false, false]);
  });
});

describe("selectorOf — extract a v1 selector from a (possibly Annotorious-shaped) annotation", () => {
  it("reads a FragmentSelector (rect) off target.selector", () => {
    expect(selectorOf({ id: "a1", target: { selector: { type: "FragmentSelector", value: "xywh=pixel:1,2,3,4" } } }))
      .toEqual({ type: "FragmentSelector", value: "xywh=pixel:1,2,3,4" });
  });
  it("reads an SvgSelector (polygon) off target.selector", () => {
    expect(selectorOf({ id: "a2", target: { selector: { type: "SvgSelector", value: "<polygon points='0,0 1,1 2,0'/>" } } }))
      .toEqual({ type: "SvgSelector", value: "<polygon points='0,0 1,1 2,0'/>" });
  });
  it("takes the FIRST selector when target.selector is an array (Annotorious shape)", () => {
    expect(selectorOf({ target: { selector: [{ type: "FragmentSelector", value: "xywh=5,5,5,5" }, { type: "SvgSelector", value: "<polygon/>" }] } }))
      .toEqual({ type: "FragmentSelector", value: "xywh=5,5,5,5" });
  });
  it("returns null for undefined / no-target / wrong-type / non-string-value selectors", () => {
    expect(selectorOf(undefined)).toBeNull();
    expect(selectorOf({ id: "x" })).toBeNull(); // no target
    expect(selectorOf({ target: {} })).toBeNull(); // no selector
    expect(selectorOf({ target: { selector: { type: "TextQuoteSelector", value: "hi" } } })).toBeNull(); // not a v1 type
    expect(selectorOf({ target: { selector: { type: "FragmentSelector", value: 123 } } })).toBeNull(); // non-string value
  });
});
