// The marks layer: one SVG over the picture, driven through a fake `OverlayView` (fake-overlay-view.ts) — a
// camera, a tap, a frame. happy-dom gives a real createElementNS. What needs a real layout and a real pointer is
// in recipes/smoke.mjs and in the Viewer's browser specs.
import { describe, it, expect, vi } from "vitest";
import { createReadOnlyOverlay, markLabel, shapeContains } from "./read-overlay.js";
import type { MarkerStyle } from "./surface.js";
import { fakeView } from "./fake-overlay-view.js";
import type { W3CAnnotation } from "@render/core";

const rectAnn = (id: string, value = "xywh=pixel:100,50,200,80"): W3CAnnotation =>
  ({ id, target: { type: "SpecificResource", source: "c1", selector: { type: "FragmentSelector", value } } }) as unknown as W3CAnnotation;
const polyAnn = (id: string, value = "<svg><polygon points='10,10 110,10 60,90'/></svg>"): W3CAnnotation =>
  ({ id, target: { type: "SpecificResource", source: "c1", selector: { type: "SvgSelector", value } } }) as unknown as W3CAnnotation;
const withText = (ann: W3CAnnotation, text: string): W3CAnnotation =>
  ({ ...ann, body: [{ type: "TextualBody", value: text, purpose: "commenting" }] }) as unknown as W3CAnnotation;
const degenerateAnn = (id: string): W3CAnnotation =>
  ({ id, target: { type: "SpecificResource", source: "c1", selector: { type: "SvgSelector", value: "<svg><polygon points='NaN'/></svg>" } } }) as unknown as W3CAnnotation;

describe("createReadOnlyOverlay.setAnnotations — draw", () => {
  it("draws a box with its own size, placed on the image, with a line that keeps its width at any zoom", () => {
    const v = fakeView();
    createReadOnlyOverlay(v).setAnnotations([rectAnn("r")]);
    const [mark] = v.marks();
    expect(mark!.tagName).toBe("rect");
    expect(mark!.getAttribute("width")).toBe("200");
    expect(mark!.getAttribute("height")).toBe("80");
    expect(mark!.getAttribute("transform")).toBe("translate(100 50)");
    expect(mark!.getAttribute("vector-effect")).toBe("non-scaling-stroke");
  });

  it("draws an outline from the numbers of its points, relative to its own corner", () => {
    const v = fakeView();
    createReadOnlyOverlay(v).setAnnotations([polyAnn("p")]);
    const [mark] = v.marks();
    expect(mark!.tagName).toBe("polygon");
    expect(mark!.getAttribute("points")).toBe("0,0 100,0 50,80");
    expect(mark!.getAttribute("transform")).toBe("translate(10 10)");
  });

  it("a degenerate annotation is skipped and warns LOUDLY", () => {
    const v = fakeView();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    createReadOnlyOverlay(v).setAnnotations([rectAnn("r"), degenerateAnn("bad")]);
    expect(v.marks()).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("replaces the set in the order of the notes, and a mark that stays keeps its element and the keyboard", () => {
    const v = fakeView();
    document.body.append(v.element);
    const o = createReadOnlyOverlay(v);
    o.setAnnotations([rectAnn("gone"), polyAnn("stays")]);
    const stays = v.marks()[1]!;
    stays.focus();
    o.setAnnotations([rectAnn("new"), polyAnn("stays")]);
    expect(v.marks()).toHaveLength(2);
    expect(v.marks()[1]).toBe(stays);
    expect(document.activeElement).toBe(stays);
    v.element.remove();
  });

  it("clear removes every mark", () => {
    const v = fakeView();
    const o = createReadOnlyOverlay(v);
    o.clear();
    o.setAnnotations([rectAnn("r"), polyAnn("p")]);
    o.clear();
    expect(v.marks()).toHaveLength(0);
  });
});

describe("createReadOnlyOverlay — the camera", () => {
  it("one frame of the camera writes to one element, whatever the number of marks", () => {
    const v = fakeView();
    createReadOnlyOverlay(v).setAnnotations([rectAnn("a"), rectAnn("b"), polyAnn("c")]);
    const writes = vi.spyOn(Element.prototype, "setAttribute");
    v.move({ scale: 0.5, x: 30, y: 40 });
    expect(writes.mock.calls).toEqual([["transform", "matrix(0.5 0 0 0.5 30 40)"]]);
    v.move({ scale: 0.5, x: 30, y: 40 }); // a tile arrived; nothing moved
    expect(writes).toHaveBeenCalledTimes(1);
    writes.mockRestore();
  });
});

describe("createReadOnlyOverlay — style", () => {
  const spec = (stroke: string): MarkerStyle => ({ stroke, fill: stroke, fillOpacity: 0.18, strokeOpacity: 0.95, strokeWidth: 2 });

  it("a mark is styled as it is drawn, from its id and its note", () => {
    const v = fakeView();
    const styleFor = vi.fn((id: string) => spec(id === "r" ? "#c0ffee" : "#beefed"));
    const notes = [rectAnn("r"), polyAnn("p")];
    createReadOnlyOverlay(v, { styleFor }).setAnnotations(notes);
    expect(v.marks().map((m) => m.style.color)).toEqual(["#c0ffee", "#beefed"]);
    const [mark] = v.marks();
    expect(mark!.getAttribute("stroke")).toBe("currentColor");
    expect(mark!.getAttribute("fill")).toBe("#c0ffee");
    expect(mark!.getAttribute("fill-opacity")).toBe("0.18");
    expect(mark!.getAttribute("stroke-opacity")).toBe("0.95");
    expect(mark!.getAttribute("stroke-width")).toBe("2");
    expect(styleFor).toHaveBeenCalledWith("p", notes[1]); // per-note emphasis is on the note
  });

  it("without a style the mark takes the host's colour and no fill", () => {
    const v = fakeView();
    createReadOnlyOverlay(v).setAnnotations([rectAnn("r")]);
    const [mark] = v.marks();
    expect(mark!.style.color).toBe("");
    expect(mark!.getAttribute("stroke")).toBe("currentColor");
    expect(mark!.getAttribute("fill")).toBe("none");
  });

  it("setStyle recolours the marks that are there, and does not draw them again", () => {
    const v = fakeView();
    const o = createReadOnlyOverlay(v, { styleFor: () => spec("#111111") });
    o.setAnnotations([rectAnn("r")]);
    const [mark] = v.marks();
    o.setStyle(() => spec("#222222"));
    expect(v.marks()[0]).toBe(mark);
    expect(mark!.style.color).toBe("#222222");
    o.setAnnotations([rectAnn("r"), polyAnn("later")]);
    expect(v.marks()[1]!.style.color).toBe("#222222");
  });
});

describe("createReadOnlyOverlay.onSelect — a tap on the picture", () => {
  const setup = (notes: W3CAnnotation[]) => {
    const v = fakeView();
    const o = createReadOnlyOverlay(v);
    const cb = vi.fn();
    const off = o.onSelect(cb);
    o.setAnnotations(notes);
    return { v, cb, off };
  };

  it("selects the mark under the tap, where the camera shows it; beside every mark it selects none", () => {
    const { v, cb } = setup([rectAnn("r"), polyAnn("p")]);
    v.move({ scale: 2, x: -100, y: 0 });
    v.tap({ x: 2 * 250 - 100, y: 2 * 100 });
    expect(cb).toHaveBeenLastCalledWith("r");
    v.tap({ x: 2 * 500 - 100, y: 2 * 400 });
    expect(cb).toHaveBeenLastCalledWith(null);
  });

  it("of the marks under one tap the smallest is selected, whatever the order of the notes", () => {
    const small = rectAnn("small", "xywh=pixel:150,70,20,20"), large = rectAnn("large");
    for (const notes of [[small, large], [large, small]]) {
      const { v, cb } = setup(notes);
      v.tap({ x: 160, y: 80 });
      expect(cb).toHaveBeenLastCalledWith("small");
      v.tap({ x: 280, y: 120 });
      expect(cb).toHaveBeenLastCalledWith("large");
    }
  });

  it("a finger may be off by its slack on the SCREEN, at any zoom", () => {
    const { v, cb } = setup([rectAnn("r")]);
    v.move({ scale: 0.1, x: 0, y: 0 }); // the box spans 10..30 x 5..13 px
    v.tap({ x: 38, y: 9 }, 10);
    expect(cb).toHaveBeenLastCalledWith("r");
    v.tap({ x: 38, y: 9 }, 2);
    expect(cb).toHaveBeenLastCalledWith(null);
  });

  it("assistive technology selects with a click that has no press; the click after a real press is not a second one", () => {
    const { v, cb } = setup([rectAnn("r")]);
    v.marks()[0]!.dispatchEvent(new MouseEvent("click", { detail: 1 }));
    expect(cb).not.toHaveBeenCalled();
    v.marks()[0]!.dispatchEvent(new MouseEvent("click", { detail: 0 }));
    expect(cb).toHaveBeenCalledExactlyOnceWith("r");
  });

  it("unsubscribe stops further calls", () => {
    const { v, cb, off } = setup([rectAnn("r")]);
    off();
    v.tap({ x: 150, y: 80 });
    expect(cb).not.toHaveBeenCalled();
  });
});

describe("shapeContains", () => {
  const triangle = { kind: "polygon" as const, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }] };
  it("a corner of the box that the outline leaves out is outside", () => {
    expect(shapeContains(triangle, { x: 20, y: 20 }, 0)).toBe(true);
    expect(shapeContains(triangle, { x: 90, y: 90 }, 0)).toBe(false);
  });
  it("the slack is a distance to the line", () => {
    expect(shapeContains(triangle, { x: 52, y: 52 }, 2)).toBe(false); // 2.8 away
    expect(shapeContains(triangle, { x: 52, y: 52 }, 3)).toBe(true);
  });
});

describe("createReadOnlyOverlay — keyboard activation (Archie-9413)", () => {
  it("every drawn shape is focusable and named, but only ONE is in the tab sequence (V45)", () => {
    // Amended by Archie-3d55. This used to assert tabindex=0 on EVERY region, which is what the
    // audit measured and reported: a 60-note page was 60 tab stops to get past the image — the same
    // wall V27 found on the filmstrip, where the repo already ratified roving tabindex as the answer.
    // Every region is still individually focusable (-1) and still named; arrows move between them.
    const v = fakeView();
    createReadOnlyOverlay(v).setAnnotations([rectAnn("r"), polyAnn("p")]);
    const marks = v.marks();
    expect(marks).toHaveLength(2);
    for (const mark of marks) {
      expect(mark.getAttribute("role")).toBe("button");
      expect(mark.getAttribute("aria-label")).toBeTruthy();
      expect(mark.hasAttribute("tabindex")).toBe(true); // focusable either way
    }
    expect(marks.filter((s) => s.getAttribute("tabindex") === "0")).toHaveLength(1);
  });

  it("arrow keys rove the tab stop between regions, wrapping", () => {
    const v = fakeView();
    createReadOnlyOverlay(v).setAnnotations([rectAnn("a"), rectAnn("b", "xywh=pixel:0,0,10,10"), polyAnn("c")]);
    const marks = v.marks();
    const stopAt = () => marks.findIndex((s) => s.getAttribute("tabindex") === "0");
    expect(stopAt()).toBe(0);

    marks[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(stopAt()).toBe(1);
    marks[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(stopAt()).toBe(2);
    // Wraps rather than dead-ending — the set is a ring, like the filmstrip's.
    marks[2]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(stopAt()).toBe(0);
    marks[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    expect(stopAt()).toBe(2);
  });

  it("a single region is still the one tab stop, and arrows do nothing", () => {
    const v = fakeView();
    createReadOnlyOverlay(v).setAnnotations([rectAnn("only")]);
    const mark = v.marks()[0]!;
    expect(mark.getAttribute("tabindex")).toBe("0");
    mark.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(mark.getAttribute("tabindex")).toBe("0"); // nowhere to rove to
  });

  it("redrawing resets the rove set — a stale stop would land on a detached element", () => {
    const v = fakeView();
    const o = createReadOnlyOverlay(v);
    o.setAnnotations([rectAnn("a"), rectAnn("b", "xywh=pixel:0,0,10,10")]);
    o.setAnnotations([rectAnn("c"), rectAnn("d", "xywh=pixel:5,5,10,10")]);
    const fresh = v.marks();
    expect(fresh.filter((s) => s.getAttribute("tabindex") === "0")).toHaveLength(1);
  });

  it("Enter on a shape fires onSelect with its id — same path as click", () => {
    const v = fakeView();
    const o = createReadOnlyOverlay(v);
    const cb = vi.fn();
    o.onSelect(cb);
    o.setAnnotations([rectAnn("r")]);
    v.marks()[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith("r");
  });

  it("Space on the second shape selects the second id", () => {
    const v = fakeView();
    const o = createReadOnlyOverlay(v);
    const cb = vi.fn();
    o.onSelect(cb);
    o.setAnnotations([rectAnn("r"), polyAnn("p")]);
    v.marks()[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: " " }));
    expect(cb).toHaveBeenLastCalledWith("p");
  });

  it("a non-activation key (Tab/Escape) does NOT select", () => {
    const v = fakeView();
    const o = createReadOnlyOverlay(v);
    const cb = vi.fn();
    o.onSelect(cb);
    o.setAnnotations([rectAnn("r")]);
    const mark = v.marks()[0]!;
    mark.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
    mark.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(cb).not.toHaveBeenCalled();
  });

  it("activation prevents the default (Space must select, not scroll the host page)", () => {
    const v = fakeView();
    const o = createReadOnlyOverlay(v);
    o.onSelect(vi.fn());
    o.setAnnotations([rectAnn("r")]);
    const e = new KeyboardEvent("keydown", { key: " ", cancelable: true });
    v.marks()[0]!.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
  });
});

describe("markLabel — the name a screen reader gives a mark (Archie-9413)", () => {
  const label = (text: string) => markLabel(withText(rectAnn("a1"), text));

  it("is the note's first line as plain text", () => {
    expect(label("**Sun face** in the margin\nSecond line detail")).toBe("Sun face in the margin");
    expect(label("\n\n# Heading note\nbody")).toBe("Heading note");
  });

  it("skips a line that is markdown only, such as an image", () => {
    expect(label("![figure](url)\nThe sun face")).toBe("The sun face");
  });

  it("is the id when there is no plain text, and (untitled) when there is no text at all", () => {
    expect(label("   \n  ")).toBe("annotation a1");
    expect(label("![](x)")).toBe("annotation a1");
    expect(markLabel(rectAnn("a1"))).toBe("(untitled)");
  });

  it("is cut at 160 characters: a screen reader reads all of it on every focus (hostile-content DoS)", () => {
    expect(label("x".repeat(5000))).toBe(`${"x".repeat(160)}…`);
    expect(label("y".repeat(160))).toBe("y".repeat(160));
    expect(markLabel(withText(rectAnn("i".repeat(9000)), " "))).toBe(`annotation ${"i".repeat(149)}…`);
    // The cut falls on an emoji, two UTF-16 units: it stays whole.
    expect(label(`${"a".repeat(159)}🎉b`).endsWith("🎉…")).toBe(true);
  });

  it("changes on the mark when the note's text changes", () => {
    const v = fakeView();
    const o = createReadOnlyOverlay(v);
    o.setAnnotations([withText(rectAnn("r"), "before")]);
    expect(v.marks()[0]!.getAttribute("role")).toBe("button");
    expect(v.marks()[0]!.getAttribute("aria-label")).toBe("before");
    o.setAnnotations([withText(rectAnn("r"), "after")]);
    expect(v.marks()[0]!.getAttribute("aria-label")).toBe("after");
  });
});

describe("createReadOnlyOverlay — the keyboard's ring (Archie-09a0)", () => {
  it("shows round the mark in screen px, follows the camera, and goes with the focus", () => {
    const v = fakeView();
    document.body.append(v.element); // happy-dom only flips real focus state for an attached node
    createReadOnlyOverlay(v).setAnnotations([rectAnn("r")]);
    const ring = () => v.element.querySelector(".archie-mark-focus rect");
    expect(ring()).toBeNull();
    v.marks()[0]!.focus();
    expect(ring()!.getAttribute("width")).toBe("206"); // 200 and 3 on each side
    v.move({ scale: 0.5, x: 0, y: 0 });
    expect(ring()!.getAttribute("width")).toBe("106");
    v.marks()[0]!.blur();
    expect(ring()).toBeNull();
    v.element.remove();
  });
});

describe("the number at a mark", () => {
  const pinned = (text: string, colour = "#aa0000"): MarkerStyle => ({ fill: colour, fillOpacity: 0.2, stroke: colour, strokeOpacity: 1, strokeWidth: 2, pin: { text, shape: "square" } }) as MarkerStyle;
  const pins = (v: ReturnType<typeof fakeView>) => [...v.element.querySelectorAll(".archie-pin")];

  it("stands at the mark in its reading's colour, follows the notes, and leaves with its mark", () => {
    const v = fakeView();
    const o = createReadOnlyOverlay(v);
    let numbers: Record<string, string> = { a: "1", b: "2" };
    o.setStyle((id) => pinned(numbers[id]!));
    o.setAnnotations([rectAnn("a"), rectAnn("b", "xywh=pixel:400,300,50,50")]);
    expect(pins(v).map((p) => p.textContent)).toEqual(["1", "2"]);
    expect(pins(v)[0]!.querySelector("path")!.getAttribute("stroke")).toBe("#aa0000");
    numbers = { a: "2", b: "1" };
    o.setStyle((id) => pinned(numbers[id]!));
    expect(pins(v).map((p) => p.textContent).sort()).toEqual(["1", "2"]);
    o.setAnnotations([rectAnn("b", "xywh=pixel:400,300,50,50")]);
    expect(pins(v).map((p) => p.textContent)).toEqual(["1"]);
    o.setStyle(() => ({ ...pinned("1"), pin: undefined }) as unknown as MarkerStyle);
    expect(pins(v)).toHaveLength(0);
    o.setStyle((id) => pinned(numbers[id]!));
    o.clear();
    expect(pins(v)).toHaveLength(0);
  });

  it("is a place to press, and stays in sight at the edge while its mark is only partly in the frame", () => {
    const v = fakeView();
    const o = createReadOnlyOverlay(v);
    const chosen: Array<string | null> = [];
    o.onSelect((id) => chosen.push(id));
    o.setStyle(() => pinned("1"));
    o.setAnnotations([rectAnn("a")]);
    v.tap({ x: 94, y: 44 }); // on the pin, outside the box
    expect(chosen).toEqual(["a"]);
    v.move({ scale: 1, x: -200, y: 0 }); // the box runs from -100 to 100
    expect(pins(v)[0]!.getAttribute("transform")).toBe("translate(13 50)");
    v.move({ scale: 1, x: -400, y: 0 }); // the box is outside
    expect(pins(v)[0]!.getAttribute("transform")).toBe("translate(-300 50)");
  });

  it("stands beside the number of another reading on the same place, and each opens its own note", () => {
    const v = fakeView();
    const o = createReadOnlyOverlay(v);
    const chosen: Array<string | null> = [];
    o.onSelect((id) => chosen.push(id));
    o.setStyle((id) => ({ ...pinned("1"), pin: { text: "1", shape: id === "other" ? "diamond" : "square" } }));
    o.setAnnotations([rectAnn("a"), rectAnn("same"), rectAnn("other")]);
    expect(pins(v).map((p) => p.getAttribute("transform"))).toEqual(["translate(100 50)", "translate(100 50)", "translate(124 50)"]);
    v.tap({ x: 124, y: 50 });
    v.tap({ x: 100, y: 50 });
    expect(chosen).toEqual(["other", "same"]);
  });
});
