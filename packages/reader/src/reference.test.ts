import { describe, expect, it } from "vitest";
import type { RightsFields, W3CAnnotation } from "@render/core";
import { titleOfNote } from "./cited.js";
import { referenceOf } from "./reference.js";

const note = (value: string, more: object = {}) => ({ id: "n", type: "Annotation", target: "c", body: [{ type: "TextualBody", value: "river", purpose: "tagging" }, { type: "TextualBody", value, purpose: "commenting" }], ...more }) as unknown as W3CAnnotation;
const byline = { creator: { type: "Person", name: "Odile Tarrant" }, created: "2025-03-01T00:00:00Z" };
const rights: RightsFields = { rights: "https://by/4.0/", requiredStatement: { label: "Credit", value: "River Archive" }, metadata: [{ property: "dcterms:creator", value: "Inês Falk" }] };
const exhibit = { title: "The Flood", rights, publishedAt: "2026-12-28T00:00:00Z" };
const own: RightsFields = { rights: "https://pd/", requiredStatement: { label: "Source", value: "Beinecke" } };

describe("the title of a note in a reference", () => {
  it("is its plain words, and never the address of a link", () => {
    expect(titleOfNote(note("The rope came from [the long shed](archie:ropewalk/#/a/01JN), says **she**."))).toBe("The rope came from the long shed, says she.");
    expect(titleOfNote(note("# file_name_1"))).toBe("file_name_1");
  });
  it("is the first line with words, cut after them and not in the markup", () => {
    expect(titleOfNote(note("![a map](https://img/x.jpg)\n\nBelow the map"))).toBe("Below the map");
    expect(titleOfNote(note(`[${"word ".repeat(15).trim()}](https://example.org/a/long/address)`))).toBe("word ".repeat(15).trim());
    expect(titleOfNote(note("word ".repeat(40)))).toMatch(/^(word )+word…$|^(word )+w?o?r?…$/);
    expect(titleOfNote(note(""))).toBe("Note");
  });
});

describe("the reference of a part", () => {
  const textOf = (...of: Parameters<typeof referenceOf>) => referenceOf(...of).text;
  const all = "River Archive. https://by/4.0/.";
  it("a section, a note and an item have the exhibit's author, credit and licence", () => {
    expect(textOf({ type: "exhibit" }, exhibit, "https://x/#/f")).toBe(`Inês Falk. “The Flood.” 2026. ${all} https://x/#/f`);
    expect(textOf({ type: "section", title: "The bridge" }, exhibit, null)).toBe(`Inês Falk. “The bridge.” The Flood. 2026. ${all}`);
    expect(textOf({ type: "note", note: note("Wet"), item: {} }, exhibit, null)).toBe(`Inês Falk. “Wet.” The Flood. 2026. ${all}`);
    expect(textOf({ type: "item", title: "Mill", rights: {} }, exhibit, null)).toBe(`“Mill.” In The Flood, by Inês Falk. 2026. Exhibit: ${all}`);
  });
  it("the item's own credit is first", () => {
    expect(textOf({ type: "item", title: "Mill", rights: own }, exhibit, null)).toBe(`“Mill.” In The Flood, by Inês Falk. 2026. Beinecke. https://pd/. Exhibit: ${all}`);
    expect(textOf({ type: "note", note: note("Wet"), item: own }, exhibit, null)).toBe(`Inês Falk. “Wet.” The Flood. 2026. Item: Beinecke. https://pd/. Exhibit: ${all}`);
  });
  it("a note has its writer's name, and not that of a person who only changed it", () => {
    const by = (modified: string) => textOf({ type: "note", note: note("Wet", { ...byline, modified }), item: {} }, exhibit, null);
    expect(by(byline.created)).toBe(`Odile Tarrant. “Wet.” In The Flood, by Inês Falk. 2026. ${all}`);
    expect(by("2025-04-01T00:00:00Z")).toBe(`Inês Falk. “Wet.” The Flood. 2026. ${all}`);
  });
  it("says the same as BibTeX, with the address", () => {
    const { bibtex } = referenceOf({ type: "note", note: note("Wet", { ...byline, modified: byline.created }), item: {} }, exhibit, "https://x/#/f/a/n");
    for (const line of ["author = {{Odile Tarrant}}", "title = {Wet}", "booktitle = {The Flood}", "year = {2026}", "url = {https://x/"]) expect(bibtex).toContain(line);
    expect(referenceOf({ type: "exhibit" }, exhibit, null).bibtex).not.toContain("url =");
  });
});
