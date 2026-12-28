import { describe, it, expect } from "vitest";
import {
  encodeLinkRef,
  parseLinkRef,
  resolveLink,
  resolveViewerLink,
  validateLink,
  buildLinkIndex,
  classifyCite,
  type LinkTarget, placeInLibrary } from "./link.js";
import { asExhibitId, asObjectId } from "../wadm/brand.js";

// The cite ladder gains an Object rung (ADR-0018 / amends Q-1): cite a whole Object directly via
// objectId + the `#/{slug}/o/<id>` route — distinct from citing a note ON it.
const obj: LinkTarget = { exhibitSlug: "voynich", objectId: "f1r" };

describe("Object cite in-body archie: ref (link.ts)", () => {
  it("encodes to `archie:<slug>/#/o/<id>`", () => {
    expect(encodeLinkRef(obj)).toBe("archie:voynich/#/o/f1r");
  });
  it("parses back losslessly", () => {
    expect(parseLinkRef("archie:voynich/#/o/f1r")).toEqual(obj);
  });
  it("rejects an empty object id", () => {
    expect(parseLinkRef("archie:voynich/#/o/")).toBeNull();
  });
});

describe("Object cite resolution", () => {
  it("resolveLink projects to the published display URL", () => {
    expect(resolveLink(obj, { baseUrl: "https://x.org/lib/" })).toBe("https://x.org/lib/voynich/#/o/f1r");
  });
  it("resolveViewerLink routes via the single-shell route grammar", () => {
    expect(resolveViewerLink(obj, { viewerBase: "https://v.org/viewer/" })).toBe("https://v.org/viewer/#/voynich/o/f1r");
  });
  it("resolveViewerLink degrades to the static per-object anchor (no viewer)", () => {
    expect(resolveViewerLink(obj, { dataBase: "/lib/" })).toBe("/lib/voynich/index.html#object-f1r");
  });
});

describe("Object cite validation", () => {
  it("is valid iff the exhibit has the object, with notes on it or without", () => {
    const index = buildLinkIndex([{ id: asExhibitId("ex"), slug: "voynich", objects: [{ id: asObjectId("f1r"), source: "https://img/x.jpg", label: "f1r" }] }], () => []);
    expect(validateLink(obj, index)).toBe(true);
    expect(validateLink({ exhibitSlug: "voynich", objectId: "x" }, index)).toBe(false);
    expect(validateLink({ exhibitSlug: "missing", objectId: "f1r" }, index)).toBe(false);
  });
});

describe("classifyCite (type-driven rendering — Phase 4)", () => {
  const known = new Set(["voynich", "bidar"]);
  it("classifies the SPA route forms across the ladder", () => {
    expect(classifyCite("https://v/#/voynich", known)).toEqual({ kind: "exhibit", slug: "voynich" });
    expect(classifyCite("https://v/#/voynich/o/f1r", known)).toEqual({ kind: "object", slug: "voynich", objectId: "f1r" });
    expect(classifyCite("https://v/#/voynich/s/s2", known)).toEqual({ kind: "section", slug: "voynich", sectionId: "s2" });
    expect(classifyCite("https://v/#/voynich/a/n3", known)).toEqual({ kind: "note", slug: "voynich", noteId: "n3" });
    expect(classifyCite("https://v/#/voynich/a/n3?xywh=pixel:0,0,10,10", known)).toEqual({ kind: "region", slug: "voynich", noteId: "n3", xywh: "pixel:0,0,10,10" });
  });
  it("classifies the static-archival fallback forms", () => {
    expect(classifyCite("https://h/lib/bidar/index.html", known)).toEqual({ kind: "exhibit", slug: "bidar" });
    expect(classifyCite("https://h/lib/bidar/", known)).toEqual({ kind: "exhibit", slug: "bidar" });
    expect(classifyCite("https://h/lib/bidar/index.html#note-n3", known)).toEqual({ kind: "note", slug: "bidar", noteId: "n3" });
    expect(classifyCite("https://h/lib/bidar/index.html#object-f1r", known)).toEqual({ kind: "object", slug: "bidar", objectId: "f1r" });
    expect(classifyCite("https://h/lib/bidar/index.html#section-s2", known)).toEqual({ kind: "section", slug: "bidar", sectionId: "s2" });
  });
  it("an unknown slug or external link is external (→ plain link)", () => {
    expect(classifyCite("https://v/#/unknown", known)).toEqual({ kind: "external" });
    expect(classifyCite("https://example.org/x", known)).toEqual({ kind: "external" });
    expect(classifyCite("https://example.org/ghost/index.html", known)).toEqual({ kind: "external" });
    expect(classifyCite("", known)).toEqual({ kind: "external" });
  });
});

describe("placeInLibrary: the place that a published link leads to, wherever the text is read", () => {
  const known = new Set(["bidar", "voynich"]);
  const at = (href: string, roots: string[] = ["https://old.example/viewer/", "https://me.github.io/lib/"]) => placeInLibrary(href, known, roots);
  it.each([
    ["the site's own viewer", "https://me.github.io/lib/viewer.html#/bidar/a/n1", "#/bidar/a/n1"],
    ["the same over http", "http://me.github.io/lib/viewer.html#/bidar", "#/bidar"],
    ["a copy without an address", "viewer.html#/bidar/o/o1", "#/bidar/o/o1"],
    ["a text page's link", "../viewer.html#/bidar/s/s1", "#/bidar/s/s1"],
    ["the viewer that old copies lead to", "https://old.example/viewer/#/voynich/a/n9?xywh=pixel:0,0,1,1", "#/voynich/a/n9?xywh=pixel:0,0,1,1"],
    ["an exhibit's own page there", "https://old.example/viewer/voynich/#/voynich/s/s2", "#/voynich/s/s2"],
    ["a text page's note", "bidar/index.html#note-n1", "#/bidar/a/n1"],
    ["a text page's item", "https://me.github.io/lib/bidar/index.html#object-o1", "#/bidar/o/o1"],
    ["a text page's section", "../bidar/index.html#section-s1", "#/bidar/s/s1"],
    ["a text page", "/lib/bidar/index.html", "#/bidar"],
  ])("%s", (_what, href, place) => expect(at(href, ["https://old.example/viewer/", "https://me.github.io/lib/", "/lib"])).toBe(place));
  it.each([
    ["an exhibit that is not in this library", "viewer.html#/other"],
    ["another site with an exhibit of the same name", "https://else.example/viewer.html#/bidar"],
    ["a site whose name only begins the same", "https://me.github.io/library/viewer.html#/bidar"],
    ["another library in the same viewer", "https://old.example/viewer/#/bidar?src=https%3A%2F%2Felse.example%2F"],
    ["another page of the same site", "https://me.github.io/lib/essays/2024/#/bidar"],
    ["the front page", "https://me.github.io/lib/viewer.html"],
    ["a mail address", "mailto:a@b.example"],
  ])("not %s", (_what, href) => expect(at(href)).toBeNull());
  it("an empty root is no root", () => expect(at("/bidar/index.html", [""])).toBeNull());
});
