// overlayShapeFor — pure selector → geometry descriptor; applies the v1 vocabulary gate itself (rect/polygon only, else null).
import { describe, it, expect } from "vitest";
import type { W3CSelector } from "@render/core";
import { outlineOf } from "@render/core/shapes";
import { selectorOf, readShapesWith } from "@render/core";
import { overlayShapeFor, forEngine, inPixels } from "./overlay-shape.js";

const rect = (value: string): W3CSelector => ({ type: "FragmentSelector", value });
const poly = (value: string): W3CSelector => ({ type: "SvgSelector", value });

readShapesWith(outlineOf);
describe("overlayShapeFor — selector → geometry-only descriptor", () => {
  it("(a) xywh=pixel rect → rect box", () => {
    expect(overlayShapeFor(rect("xywh=pixel:100,50,200,80"))).toEqual({
      kind: "rect",
      box: { x: 100, y: 50, w: 200, h: 80 },
    });
  });

  it("(b) bare xywh rect → rect box", () => {
    expect(overlayShapeFor(rect("xywh=10,20,30,40"))).toEqual({
      kind: "rect",
      box: { x: 10, y: 20, w: 30, h: 40 },
    });
  });

  it("(c) polygon → polygon points", () => {
    expect(overlayShapeFor(poly("<svg><polygon points='10,10 110,10 60,90'/></svg>"))).toEqual({
      kind: "polygon",
      points: [
        { x: 10, y: 10 },
        { x: 110, y: 10 },
        { x: 60, y: 90 },
      ],
    });
  });

  it("(d) degenerate polygon (NaN) → null", () => {
    expect(overlayShapeFor(poly("<svg><polygon points='NaN'/></svg>"))).toBeNull();
  });

  it("(e) empty points → null", () => {
    expect(overlayShapeFor(poly("<svg><polygon points=''/></svg>"))).toBeNull();
  });

  it("(f) a shape that cannot be read → null", () => {
    expect(overlayShapeFor(poly("<svg><text x='10' y='10'>a</text></svg>"))).toBeNull();
  });

  it("the drawing engine gets the outline of a shape that other programs wrote, and other notes as they are", () => {
    const path = { id: "n", body: [], target: { source: "c", selector: poly('<svg><path d="M10,60l0,-40l50,0l0,40z"/></svg>') } };
    expect(forEngine(path)).toEqual({ ...path, target: { source: "c", selector: poly('<svg><polygon points="10,60 10,20 60,20 60,60" /></svg>') } });
    for (const note of [{ id: "b", target: { source: "c", selector: poly('<svg><polygon points="1,2 3,4 5,1"></polygon></svg>') } }, { id: "w", target: "c" }, ]) expect(forEngine(note)).toBe(note);
    // One place that the engine cannot read makes it refuse all the notes of the picture.
    for (const selector of [poly("<svg><text>a</text></svg>"), rect("xywh=percent:10,20,30,40")]) expect(forEngine({ id: "t", target: { source: "c", selector } })).toBeNull();
  });

  it("a place in percent is that part of the opened picture, and every other note stays as it is", () => {
    const at = (value: string) => ({ id: "p", target: { source: "c", selector: rect(value) } }), size = { width: 400, height: 300 };
    expect(inPixels(at("xywh=percent:10,60,20,20"), size)).toEqual(at("xywh=pixel:40,180,80,60"));
    expect(inPixels({ id: "a", target: { source: "c", selector: [rect("xywh=percent:12.5,0,50,100")] } }, size)).toEqual({ ...at("xywh=pixel:50,0,200,300"), id: "a" });
    for (const note of [at("xywh=1,2,3,4"), at("xywh=pixel:1,2,3,4"), { id: "w", target: "c" }, { id: "s", target: { source: "c", selector: poly("<svg><polygon points='1,2 3,4 5,1'/></svg>") } }]) expect(inPixels(note, size)).toBe(note);
    const early = at("xywh=percent:10,60,20,20");
    expect(inPixels(early, undefined)).toBe(early);
  });

  it("(g) selectorOf resolves an Annotorious array-wrapped target's [0] selector", () => {
    const ann = {
      id: "poly-note",
      target: { type: "SpecificResource", source: "c1", selector: [poly("<svg><polygon points='10,10 110,10 60,90'/></svg>")] },
    };
    const sel = selectorOf(ann);
    expect(sel).not.toBeNull();
    expect(overlayShapeFor(sel!)).toEqual({
      kind: "polygon",
      points: [
        { x: 10, y: 10 },
        { x: 110, y: 10 },
        { x: 60, y: 90 },
      ],
    });
  });
});
