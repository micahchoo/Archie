// P0-7 — STANDING security assertion (strategy §5.2 / ADR-0019 §Consequences security bullet).
// This test lives FOREVER (not a one-shot): a hostile SvgSelector.value must NEVER reach innerHTML or
// DOMParser. The only code that touches the raw value is parsePolygonPoints (selector.ts:31-40), which
// extracts NUMBERS — so the data path is geometry-only. A failure here is a Red Line (security
// exposure), not a test to relax.
import { describe, it, expect, vi } from "vitest";
import { createReadOnlyOverlay } from "./read-overlay.js";
import { fakeView } from "./fake-overlay-view.js";
import { readShapesWith, type W3CAnnotation } from "@render/core";
import { outlineOf } from "@render/core/shapes";

readShapesWith(outlineOf); // as when an exhibit with shapes of other programs is open

// A hostile SvgSelector: a valid <polygon> PLUS injected <script>/<image onerror> payloads.
const HOSTILE =
  "<svg><polygon points='10,10 110,10 60,90'/><script>window.__x=1</script><image href='x' onerror='window.__x=1'/></svg>";
const hostileAnn: W3CAnnotation =
  ({ id: "evil", target: { type: "SpecificResource", source: "c1", selector: { type: "SvgSelector", value: HOSTILE } } }) as unknown as W3CAnnotation;

describe("STANDING: hostile SvgSelector renders as geometry only — never innerHTML/DOMParser", () => {
  it("(c) nothing injected executes — window.__x stays undefined", () => {
    delete (globalThis as Record<string, unknown>).__x;
    createReadOnlyOverlay(fakeView()).setAnnotations([hostileAnn]);
    expect((globalThis as Record<string, unknown>).__x).toBeUndefined();
  });

  it("(b) the drawn <polygon> points attribute = ONLY the parsed numeric coords", () => {
    const v = fakeView();
    createReadOnlyOverlay(v).setAnnotations([hostileAnn]);
    const poly = v.element.querySelector("polygon")!;
    expect(poly.getAttribute("points")).toBe("0,0 100,0 50,80"); // bbox-local of the 3 valid points
  });

  it("(a) no overlay node's innerHTML contains <script or onerror", () => {
    const v = fakeView();
    createReadOnlyOverlay(v).setAnnotations([hostileAnn]);
    const svg = v.element;
    expect(svg.innerHTML).not.toContain("<script");
    expect(svg.innerHTML).not.toContain("onerror");
    // No <script>/<image> nodes ever entered the tree — only createElementNS geometry did.
    expect(svg.querySelectorAll("script, image")).toHaveLength(0);
  });

  it("(d) the overlay path calls NEITHER the innerHTML setter NOR DOMParser", () => {
    // Spy on the Element.innerHTML setter + DOMParser.parseFromString — the overlay must touch neither.
    const innerHTMLDesc = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
    const innerHTMLSetter = vi.fn();
    Object.defineProperty(Element.prototype, "innerHTML", {
      configurable: true,
      ...(innerHTMLDesc?.get ? { get: innerHTMLDesc.get } : {}),
      set(this: Element, v: string) { innerHTMLSetter(); innerHTMLDesc?.set?.call(this, v); },
    });
    const parseSpy = vi.spyOn(DOMParser.prototype, "parseFromString");
    try {
      createReadOnlyOverlay(fakeView()).setAnnotations([hostileAnn]);
      expect(innerHTMLSetter).not.toHaveBeenCalled();
      expect(parseSpy).not.toHaveBeenCalled();
    } finally {
      if (innerHTMLDesc) Object.defineProperty(Element.prototype, "innerHTML", innerHTMLDesc);
      parseSpy.mockRestore();
    }
  });

  it("(d') the produced subtree is exactly the geometry nodes built by createElementNS (svg + polygon)", () => {
    const v = fakeView();
    createReadOnlyOverlay(v).setAnnotations([hostileAnn]);
    // The whole subtree: the layer, its camera with exactly one <polygon>, and the empty group for the numbers. No injected nodes.
    expect([...v.element.querySelectorAll("*")].map((el) => el.tagName)).toEqual(["svg", "g", "polygon", "g"]);
  });

  it("(e) a11y surface (Archie-9413) is attribute-only: focusable, labelled WITHOUT selector content, and keyboard activation executes nothing hostile", () => {
    delete (globalThis as Record<string, unknown>).__x;
    const v = fakeView();
    createReadOnlyOverlay(v).setAnnotations([hostileAnn]);
    const svg = v.marks()[0]!;
    // Focusable button, but its accessible name NEVER derives from the hostile selector value.
    expect(svg.getAttribute("tabindex")).toBe("0");
    expect(svg.getAttribute("role")).toBe("button");
    expect(svg.getAttribute("aria-label")).toBe("(untitled)");
    // Keyboard activation runs the SAME select path as click — no payload executes.
    svg.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect((globalThis as Record<string, unknown>).__x).toBeUndefined();
  });
});
