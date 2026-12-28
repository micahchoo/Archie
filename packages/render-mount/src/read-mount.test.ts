// The PURE parts of createReadOnlyMount. A live OSD can't run under happy-dom, so the selection wiring is driven
// with fakes: what the user selects reaches the ring, the subscribers and the camera; what the host selects
// reaches the ring only. The camera itself is in view.test.ts, the marks in read-overlay.test.ts.
import { describe, it, expect, vi } from "vitest";
import { wireReadOnlySurface, guardOpenedImageSource, partitionWholeObject, wholeImageRing } from "./read-mount.js";
import { MAX_DECODE_DIM } from "./image-cap.js";
import { ARCHIE_WHOLE_OBJECT, selectorOf } from "@render/core";
import type { AnnotationLike, W3CAnnotation, W3CSelector } from "@render/core";

const rectSel: W3CSelector = { type: "FragmentSelector", value: "xywh=pixel:100,50,200,80" };
const polySel: W3CSelector = { type: "SvgSelector", value: "<svg><polygon points='10,10 110,10 60,90'/></svg>" };
const annotations: W3CAnnotation[] = [
  { id: "rect-note", target: { type: "SpecificResource", source: "c1", selector: rectSel } },
  { id: "poly-note", target: { type: "SpecificResource", source: "c1", selector: [polySel] } },
] as unknown as W3CAnnotation[];

describe("guardOpenedImageSource — non-tiled decode cap (image-cap wiring)", () => {
  // OSD's opened world item exposes getContentSize() → source pixel dims (a Point with x/y).
  const item = (w: number, h: number) => ({ getContentSize: () => ({ x: w, y: h }) });

  it("oversized NON-TILED source is guarded (not ok)", () => {
    const r = guardOpenedImageSource(item(MAX_DECODE_DIM + 1, 10), false);
    expect(r.ok).toBe(false);
  });

  it("in-cap NON-TILED source passes", () => {
    const r = guardOpenedImageSource(item(MAX_DECODE_DIM, MAX_DECODE_DIM), false);
    expect(r.ok).toBe(true);
  });

  it("oversized TILED source is NEVER capped (pyramid)", () => {
    const r = guardOpenedImageSource(item(MAX_DECODE_DIM * 10, MAX_DECODE_DIM * 10), true);
    expect(r.ok).toBe(true);
  });

  it("unknown dims (0) degrade upward — pass", () => {
    const r = guardOpenedImageSource(item(0, 0), false);
    expect(r.ok).toBe(true);
  });
});

const wholeObjBareTarget: W3CAnnotation =
  ({ id: "whole-note", target: { type: "SpecificResource", source: "c1" } }) as unknown as W3CAnnotation;
const wholeObjFlagged: W3CAnnotation =
  ({ id: "flagged-note", [ARCHIE_WHOLE_OBJECT]: true, target: { type: "SpecificResource", source: "c1", selector: rectSel } }) as unknown as W3CAnnotation;

describe("partitionWholeObject — region vs whole-object split (FIX 1)", () => {
  it("a bare-canvas-target note (null selector) → whole-object, not a region", () => {
    const { regions, wholeObjects } = partitionWholeObject([annotations[0]!, wholeObjBareTarget]);
    expect(regions.map((a) => (a as { id: string }).id)).toEqual(["rect-note"]);
    expect(wholeObjects.map((a) => (a as { id: string }).id)).toEqual(["whole-note"]);
  });

  it("an archie:wholeObject:true override → whole-object even WITH a region selector", () => {
    const { regions, wholeObjects } = partitionWholeObject([wholeObjFlagged]);
    expect(regions).toHaveLength(0);
    expect(wholeObjects.map((a) => (a as { id: string }).id)).toEqual(["flagged-note"]);
  });

  it("a plain region note stays a region", () => {
    const { regions, wholeObjects } = partitionWholeObject([annotations[0]!, annotations[1]!]);
    expect(regions).toHaveLength(2);
    expect(wholeObjects).toHaveLength(0);
  });
});

describe("wireReadOnlySurface — who hears of a selection", () => {
  function setup(notes: W3CAnnotation[] = annotations, opts: Parameters<typeof wireReadOnlySurface>[4] = {}) {
    let report: (id: string | null) => void = () => {};
    const overlay = { setAnnotations: vi.fn(), onSelect: (cb: typeof report) => { report = cb; return () => {}; }, clear: vi.fn() };
    const halo = { showFor: vi.fn((list: readonly AnnotationLike[], id: string) => selectorOf(list.find((a) => a.id === id)) !== null), hide: vi.fn() };
    const view = { fitNote: vi.fn() };
    const surface = wireReadOnlySurface(view, overlay, () => notes, halo, opts);
    const heard = vi.fn();
    surface.onSelect(heard);
    return { surface, overlay, halo, view, heard, user: (id: string | null) => report(id) };
  }

  it("a user's selection is ringed in contrast to the mark's colour, told to the host, and fitted (ADR-0006)", () => {
    const m = setup(annotations, { colourOf: (id) => (id === "rect-note" ? "#112233" : undefined) });
    m.user("rect-note");
    expect(m.halo.showFor).toHaveBeenCalledWith(annotations, "rect-note", "#112233");
    expect(m.heard).toHaveBeenCalledExactlyOnceWith("rect-note");
    expect(m.view.fitNote).toHaveBeenCalledExactlyOnceWith(annotations, "rect-note");
  });

  it("the camera stays when the host moves it", () => {
    const m = setup(annotations, { fitOnSelect: false });
    m.user("rect-note");
    expect(m.heard).toHaveBeenCalledWith("rect-note");
    expect(m.view.fitNote).not.toHaveBeenCalled();
  });

  it("the host's selection is ringed and not reported back; null takes the ring away", () => {
    const m = setup();
    m.surface.setSelected("poly-note");
    expect(m.halo.showFor).toHaveBeenCalledExactlyOnceWith(annotations, "poly-note", undefined);
    expect(m.halo.hide).not.toHaveBeenCalled();
    m.surface.setSelected(null);
    expect(m.halo.hide).toHaveBeenCalledOnce();
    expect(m.heard).not.toHaveBeenCalled();
  });

  it("a tap beside every mark closes the note whose mark is open", () => {
    const m = setup();
    m.user(null); // nothing is open: nothing to say
    expect(m.heard).not.toHaveBeenCalled();
    m.surface.setSelected("rect-note");
    m.user(null);
    expect(m.heard).toHaveBeenCalledExactlyOnceWith(null);
    expect(m.halo.hide).toHaveBeenCalled();
  });

  it("the same tap leaves a note on the whole image open: it is on what the note is about", () => {
    const m = setup([wholeObjBareTarget]);
    m.surface.emitSelect("whole-note"); // the frame
    m.user(null);
    expect(m.heard).toHaveBeenCalledExactlyOnceWith("whole-note");
  });

  it("a note without a mark of its own is offered to the ring of the whole image, and one with a mark is not", () => {
    const ringWhole = vi.fn();
    const { surface } = setup([...annotations, wholeObjBareTarget], { ringWhole });
    surface.setSelected("rect-note");
    surface.setSelected(null);
    expect(ringWhole).not.toHaveBeenCalled();
    surface.setSelected("whole-note");
    expect(ringWhole).toHaveBeenCalledExactlyOnceWith("whole-note");
    expect(wholeImageRing({ x: 1000, y: 500 })).toEqual({ kind: "rect", box: { x: 7, y: 3.5, w: 986, h: 493 } });
  });

  it("a new set of notes draws the ring again: its mark may have moved", () => {
    const m = setup();
    m.surface.setSelected("rect-note");
    m.surface.setAnnotations(annotations);
    expect(m.overlay.setAnnotations).toHaveBeenCalledWith(annotations);
    expect(m.halo.showFor).toHaveBeenCalledTimes(2);
  });

  it("after destroy the marks and the ring are gone and nobody hears of a selection", () => {
    const m = setup();
    m.surface.destroy();
    expect(m.overlay.clear).toHaveBeenCalled();
    expect(m.halo.hide).toHaveBeenCalled();
    m.user("rect-note");
    expect(m.heard).not.toHaveBeenCalled();
  });
});
