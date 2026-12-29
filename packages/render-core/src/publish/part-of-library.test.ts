// A copy of some exhibits says nothing of the others. That the files say nothing either is in Studio's export-one.test.ts.
import { describe, expect, it } from "vitest";
import { partOfLibrary } from "./part-of-library.js";
import { appendEdit, appendNew } from "../spine/log.js";
import { appendNewSection, sectionKey } from "../spine/structure.js";
import { asClientId, asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import type { Exhibit, Library } from "../model/model.js";

const me = asClientId("me");
const exhibit = (slug: string, title: string, more: Partial<Exhibit> = {}): Exhibit => ({ id: asExhibitId(`ex-${slug}`), slug, title, objects: [{ id: asObjectId(`${slug}-1`), source: `/assets/${slug}-1.jpg`, label: `Item of ${slug}` }], ...more });
const lib = (...exhibits: Exhibit[]): Library => ({ id: asLibraryId("l"), title: "L", exhibits });
const cuttings = exhibit("cuttings", "Newspaper [old] cuttings");
/** What stays of `text`, in the summary of the exhibit that goes along. */
const left = (text: string, roots: string[] = []) => partOfLibrary(lib(exhibit("letters", "Letters", { summary: text }), cuttings), () => [], ["letters"], roots).library.exhibits[0]!.summary;

describe("some exhibits of a library", () => {
  it("are the very same library when none is left out", () => {
    const l = lib(cuttings), getLog = () => [];
    expect(partOfLibrary(l, getLog, ["cuttings"])).toMatchObject({ library: l, getLog, links: [] });
  });
  it.each([
    ["its words", "see [the mill](archie:cuttings/#/o/cuttings-1).", "see the mill."],
    ["no title of what is not there", "see [Newspaper old cuttings](archie:cuttings/) too", "see another exhibit too"],
    ["the words of a link to a note and a section", "[a](archie:cuttings/#/a/n1?xywh=1,2,3,4) [b](archie:cuttings/#/s/s1)", "a b"],
    ["no picture from there", "![Mill](../cuttings/assets/cuttings-1.jpg)", "Mill"],
    ["no address in the text", "at archie:cuttings/, or #/cuttings/o/1.", "at , or ."],
    ["a link to itself", "[here](archie:letters/#/o/letters-1)", "[here](archie:letters/#/o/letters-1)"],
    ["a link to somewhere else", "[x](https://other.example/cuttings/) https://other.example/#/cuttings", "[x](https://other.example/cuttings/) https://other.example/#/cuttings"],
    ["a word with a stroke in it", "letters/cuttings and cuttings/letters", "letters/cuttings and cuttings/letters"],
    ["its own files", "![m](/assets/letters-1.jpg)", "![m](/assets/letters-1.jpg)"],
  ])("keeps of a text %s", (_what, text, stays) => expect(left(text)).toBe(stays));
  it("leaves out an address on the site of this library", () => {
    const text = "[x](https://me.example/lib/#/cuttings/o/1) https://me.example/lib/cuttings/ [y](http://me.example/lib/letters/)";
    expect(left(text, ["https://me.example/lib"])).toBe("x  [y](http://me.example/lib/letters/)");
  });
  it("clean each version of a note and of a section, keep its number, and count what visitors see", () => {
    const at = "https://any.example/letters/canvas/letters-1", body = (value: string) => ({ type: "TextualBody" as const, value });
    const first = appendNew([], { target: at, body: body("[old](archie:cuttings/)"), lastEditor: me, now: 1 });
    const log = appendEdit(first.log, first.record.logicalId, { body: body("[new](archie:cuttings/)"), lastEditor: me, now: 2 }).log;
    const sections = appendNewSection([], { key: sectionKey(asExhibitId("ex-letters"), "s"), order: "m", objectId: "letters-1", title: "S", prose: "[told](archie:cuttings/)", lastEditor: me, now: 1 }).log;
    const part = partOfLibrary(lib(exhibit("letters", "Letters"), cuttings), (id) => (id === "ex-letters" ? log : []), ["letters"]);
    const cleaned = part.getLog("ex-letters");
    expect(cleaned.map((r) => (r.body as { value: string }).value)).toEqual(["old", "new"]);
    expect(cleaned.map((r) => r.rev)).toEqual(log.map((r) => r.rev));
    expect(part.sectionsOf(sections)).toEqual([{ ...sections[0]!, prose: "told" }]);
    expect(part.links).toEqual([{ text: "new", name: "Letters" }]);
    expect(part.getLog("ex-cuttings")).toEqual([]);
  });
});
