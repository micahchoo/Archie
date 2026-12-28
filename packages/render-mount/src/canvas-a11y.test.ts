import { describe, it, expect } from "vitest";
import { applyCanvasA11y } from "./canvas-a11y.js";

describe("applyCanvasA11y", () => {
  it("gives the canvas a name and a role that lets a screen reader reach the marks inside it", () => {
    const canvas = document.createElement("div");
    canvas.innerHTML = `<svg><g role="button" aria-label="A note"></g></svg>`;
    applyCanvasA11y({ canvas });
    expect(canvas.getAttribute("aria-label")).toContain("arrow keys pan");
    // The children of an `img` are presentational: a browser may leave them out of the accessibility tree.
    expect(canvas.getAttribute("role")).toBe("group");
  });
});
