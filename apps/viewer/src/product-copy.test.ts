// The wording contract (Archie-01a6 / Archie-dbbc). These are string assertions on purpose: the whole
// point of the module is that a phrase appearing on two surfaces is ONE call, so the value it returns
// is the contract, not an implementation detail.
import { describe, it, expect } from "vitest";
import { navPosition, navRegionName, navStepName, noteSurfaceName, noteIndexOpenMark } from "./product-copy.js";

describe("navPosition — the stepper speaks its noun (V65)", () => {
  it("names the unit in the VISIBLE label, not just the aria", () => {
    // The measured defect: `‹ Prev  2 / 12  Next ›` on screen, "Object 2 of 12" announced. A reader
    // looking at a filmstrip, a breadcrumb, a spine and this control got a number with no noun.
    expect(navPosition(1, 12, "item")).toBe("Item 2 of 12");
    expect(navPosition(2, 34, "result")).toBe("Result 3 of 34");
    expect(navPosition(2, 6, "section")).toBe("Section 3 of 6");
  });
});

describe("navStepName / navRegionName", () => {
  it("names the destination when there is one", () => {
    expect(navStepName("item", "prev", "f2r")).toBe("Previous item: f2r");
    expect(navStepName("section", "next", "The Rosettes")).toBe("Next section: The Rosettes");
  });

  it("says WHY a disabled end is disabled rather than going silent", () => {
    // A disabled button with no accessible name is an unexplained dead control.
    expect(navStepName("item", "prev")).toBe("This is the first item");
    expect(navStepName("item", "next")).toBe("This is the last item");
    expect(navStepName("section", "prev")).toBe("This is the first section");
    expect(navStepName("section", "next")).toBe("This is the last section");
  });

  it("keeps the landmark named per host", () => {
    expect(navRegionName("item")).toBe("Items in this exhibit");
    expect(navRegionName("section")).toBe("Sections in this narrative");
  });
});

describe("noteSurfaceName — the card and the sheet are the SAME note (V64)", () => {
  it("carries the eyebrow's identity into the name", () => {
    expect(noteSurfaceName("Herbal, f1r")).toBe("Note — Herbal, f1r");
  });

  it("degrades to the bare noun when there is no eyebrow to carry", () => {
    expect(noteSurfaceName("")).toBe("Note");
  });
});

describe("noteIndexOpenMark — the list marks position, it does not re-read (V60)", () => {
  it("gives position and state, and no prose", () => {
    expect(noteIndexOpenMark(3, 7)).toBe("Note 4 of 7 · Open");
    expect(noteIndexOpenMark(0, 1)).toBe("Note 1 of 1 · Open");
  });
});
