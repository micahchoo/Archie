// The wording contract (Archie-01a6 / Archie-dbbc). These are string assertions on purpose: the whole
// point of the module is that a phrase appearing on two surfaces is ONE call, so the value it returns
// is the contract, not an implementation detail.
import { describe, it, expect } from "vitest";
import { navPosition, navRegionName, navStepName, noteSurfaceName, recordingFailed } from "./product-copy.js";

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

describe("recordingFailed — why a recording does not play", () => {
  it.each(["asset://localhost/%2Fhome%2Fada%2Ftalk.mp4", "http://asset.localhost/C%3A%5Ctalk.mp4", "https://asset.localhost/C%3A%5Ctalk.mp4"])("a file on this computer is there, and the app cannot play it: %s", (source) => {
    const said = recordingFailed(source);
    expect(said).toContain("This app can’t play this recording. The file is still in your library");
    expect(said).toContain("Archie in a web browser may play it");
    expect(said).not.toMatch(/this browser|missing|damaged/);
  });
  it("in the Flatpak, does not send anybody to the Flatpak", () => {
    expect(recordingFailed("asset://localhost/%2Fhome%2Fada%2Ftalk.mp4")).toContain("Flatpak");
    expect(recordingFailed("asset://localhost/%2Fhome%2Fada%2F.var%2Fapp%2Fdigital.compost.archie%2Fdata%2Ftalk.mp4")).toMatch(/Archie in a web browser may play it\.$/);
  });
  // The error is the same for a file that is gone and for a format that cannot be played, in a browser and in the app.
  it.each(["https://site.org/lib/a/assets/talk.mp4", "blob:tauri://localhost/1", "/assets/talk.mp4"])("of any other file nobody knows which it is: %s", (source) => {
    const said = recordingFailed(source);
    expect(said).toMatch(/couldn’t be loaded.*may be missing or damaged, or its format can’t be played here.*Another browser may play it/);
    expect(said).not.toContain("your library");
  });
});

describe("noteSurfaceName — the open note says what it is on (V64)", () => {
  it("carries the eyebrow's identity into the name", () => {
    expect(noteSurfaceName("Herbal, f1r")).toBe("Note — Herbal, f1r");
  });

  it("degrades to the bare noun when there is no eyebrow to carry", () => {
    expect(noteSurfaceName("")).toBe("Note");
  });
});
