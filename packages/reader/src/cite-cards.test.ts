import { describe, it, expect } from "vitest";
import { placeInLibrary, renderMarkdown, type ClassifiedCite } from "@render/core";
import { citedItem, linksInside, splitProseCites, type ProseSegment } from "./cite-cards.js";

// Tested against REAL renderMarkdown output (snarkdown emits <br>, never <p>). Promotion is type-aware (ADR-0018).
const known = new Set(["bidar", "voynich"]);
const VB = ""; // the reader's own addresses, which linksInside makes
const cites = (md: string) => splitProseCites(renderMarkdown(md), known).filter((s): s is Extract<ProseSegment, { kind: "cite" }> => s.kind === "cite");

describe("splitProseCites (against real renderMarkdown output)", () => {
  it("promotes a standalone exhibit-cite line to a typed cite segment", () => {
    const segs = splitProseCites(renderMarkdown(`Intro.\n\n[Bidar](${VB}#/bidar)`), known);
    expect(segs).toEqual([
      { kind: "html", html: "Intro." },
      { kind: "cite", cite: { kind: "exhibit", slug: "bidar" }, label: "Bidar" },
    ]);
  });

  it("leaves no empty line between a card and the text round it", () => {
    const segs = splitProseCites(renderMarkdown(`One.\n\n[Bidar](${VB}#/bidar)\n\nTwo.\n\nThree.`), known);
    expect(segs.map((s) => (s.kind === "html" ? s.html : s.kind))).toEqual(["One.", "cite", "Two.<br><br>Three."]);
  });

  it("classifies standalone object, note, and region cites", () => {
    expect(cites(`[folio 1r](${VB}#/voynich/o/o1)`)).toEqual([{ kind: "cite", cite: { kind: "object", slug: "voynich", objectId: "o1" }, label: "folio 1r" }]);
    expect(cites(`[the cipher case](${VB}#/voynich/s/s2)`)).toEqual([{ kind: "cite", cite: { kind: "section", slug: "voynich", sectionId: "s2" }, label: "the cipher case" }]);
    expect(cites(`[a note](${VB}#/bidar/a/n3)`)).toEqual([{ kind: "cite", cite: { kind: "note", slug: "bidar", noteId: "n3" }, label: "a note" }]);
    expect(cites(`[a detail](${VB}#/voynich/a/n9?xywh=pixel:0,0,10,10)`)).toEqual([{ kind: "cite", cite: { kind: "region", slug: "voynich", noteId: "n9", xywh: "pixel:0,0,10,10" }, label: "a detail" }]);
  });

  it("leaves an INLINE cite (link amid other text) as plain html", () => {
    const segs = splitProseCites(renderMarkdown(`See [Bidar](${VB}#/bidar) for more.`), known);
    expect(segs.every((s) => s.kind === "html")).toBe(true);
    expect(cites(`See [Bidar](${VB}#/bidar) for more.`)).toEqual([]);
  });

  it("leaves an external link as plain html", () => {
    expect(cites(`[ext](https://example.org/x)`)).toEqual([]);
  });

  it("returns a single html segment when there are no cites, and [] for empty", () => {
    expect(splitProseCites(renderMarkdown("plain prose"), known)).toEqual([{ kind: "html", html: "plain prose" }]);
    expect(splitProseCites("", known)).toEqual([]);
  });
});

describe("the picture on a cite card", () => {
  const image = (exhibitSlug: string, objectId: string) => ({ exhibitSlug, objectId, title: objectId, thumbnail: `${exhibitSlug}/${objectId}.jpg` });
  const images = [image("voynich", "f1r"), image("voynich", "rosettes"), image("bidar", "rosettes")];
  const item = (cite: object) => citedItem({ slug: "voynich", ...cite } as ClassifiedCite, images, { slug: "voynich", itemOf: (c) => (c.sectionId === "s1" || c.noteId === "n1" ? "rosettes" : undefined) })?.thumbnail;

  it("is that of the item it names, and not the first one of its exhibit", () => {
    expect(item({ kind: "object", objectId: "rosettes" })).toBe("voynich/rosettes.jpg");
  });
  it("is that of the item a section or a note is about, where the exhibit is open", () => {
    expect([item({ kind: "section", sectionId: "s1" }), item({ kind: "note", noteId: "n1" }), item({ kind: "region", noteId: "n1", xywh: "1,1,2,2" })]).toEqual(Array(3).fill("voynich/rosettes.jpg"));
  });
  it("is none, and never a wrong one, where the item is not known", () => {
    expect([item({ kind: "section", sectionId: "s1", slug: "bidar" }), item({ kind: "note", noteId: "gone" }), item({ kind: "object", objectId: "gone" })]).toEqual([undefined, undefined, undefined]);
  });
});

describe("linksInside", () => {
  const inside = (md: string) => linksInside(renderMarkdown(md), (href) => placeInLibrary(href, known, ["https://old.example/viewer/"]));
  it("gives a link to this library the reader's own address, and leaves every other link", () => {
    expect(inside("[a](https://old.example/viewer/#/bidar/a/n1?xywh=1,2,3,4&t=5) and [b](https://b.example/#/bidar)"))
      .toBe('<a href="#/bidar/a/n1?xywh=1,2,3,4&amp;t=5">a</a> and <a href="https://b.example/#/bidar">b</a>');
  });
  it("so a link alone on its line has a card, and one to another site of the same name has none", () => {
    expect(splitProseCites(inside("[a](https://old.example/viewer/#/bidar)"), known).map((s) => s.kind)).toEqual(["cite"]);
    expect(splitProseCites(inside("[b](https://b.example/#/bidar)"), known).map((s) => s.kind)).toEqual(["html"]);
  });
});
