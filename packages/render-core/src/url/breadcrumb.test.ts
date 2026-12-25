import { describe, it, expect } from "vitest";
import { breadcrumbFor } from "./breadcrumb.js";

// CONTEXT §125: Library›Exhibit, Library = the Gallery (#/), always clickable.

describe("breadcrumbFor", () => {
  it("gallery route → just the Gallery crumb", () => {
    expect(breadcrumbFor({ view: "gallery" }, { libraryLabel: "My Library" })).toEqual([
      { label: "My Library", hash: "#/", level: "library" },
    ]);
  });

  it("exhibit route → Gallery › Exhibit, with navigable hashes", () => {
    expect(breadcrumbFor({ view: "exhibit", slug: "voynich" }, { exhibitTitle: "Voynich" })).toEqual([
      { label: "Gallery", hash: "#/", level: "library" },
      { label: "Voynich", hash: "#/voynich", level: "exhibit" },
    ]);
  });

  it("falls back to the slug when no exhibit title is resolved", () => {
    expect(breadcrumbFor({ view: "exhibit", slug: "voynich" })[1]).toEqual({ label: "voynich", hash: "#/voynich", level: "exhibit" });
  });

  it("on a note route the exhibit crumb leads to the exhibit, not back to the note", () => {
    expect(breadcrumbFor({ view: "exhibit", slug: "voynich", noteId: "n7" }).map((c) => c.hash)).toEqual(["#/", "#/voynich"]);
  });
});
