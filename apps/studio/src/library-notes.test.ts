import { describe, expect, it } from "vitest";
import { AnnotationSession, asClientId, canvasIdFor } from "@render/core";
import { countByExhibit, filterExhibits, filterImages, flattenLibraryImages, itemsNamed, searchLibrary, whyFound, whyItemFound } from "./gallery-data.js";
import { findNotes, findSections, notesOfLibrary, sectionsOfLibrary } from "./library-notes.js";
import { BASE } from "./seed-data.js";
import type { ExhibitMeta } from "./store.js";

const exhibits: ExhibitMeta[] = [
  { id: "ex-1", slug: "letters", title: "Letters", objects: [{ id: "a", source: "/a", label: "scan_1" }, { id: "b", source: "/b", label: "scan_2" }] },
  { id: "ex-2", slug: "maps", title: "Maps", objects: [{ id: "c", source: "/c", label: "scan_3" }] },
];
const body = (text: string, ...tags: string[]) => [
  { type: "TextualBody" as const, value: text, purpose: "commenting" as const },
  ...tags.map((value) => ({ type: "TextualBody" as const, value, purpose: "tagging" as const })),
];
function library() {
  const letters = new AnnotationSession(asClientId("ada")), maps = new AnnotationSession(asClientId("ada"));
  const on = (slug: string, id: string) => canvasIdFor(BASE, slug, id);
  letters.createNote({ target: on("letters", "b"), body: body("The **harbour** master signed here", "signature") });
  const gone = letters.createNote({ target: on("letters", "a"), body: body("A lighthouse") });
  letters.deleteNote(gone);
  const changed = letters.createNote({ target: on("letters", "a"), body: body("A windmill") });
  letters.editNote(changed, { body: body("A water tower") });
  letters.createNote({ target: on("letters", "removed"), body: body("harbour, on an item that is gone") });
  maps.createNote({ target: on("maps", "c"), body: body("The old Harbour wall") });
  return { "ex-1": letters.entries, "ex-2": maps.entries };
}
const images = flattenLibraryImages(exhibits);
const find = (q: string) => {
  const notes = notesOfLibrary(exhibits, library());
  return findNotes(notes, q, searchLibrary(exhibits, images, q, notes)).map((n) => [n.exhibitSlug, n.object.id, n.text]);
};

describe("the notes of the whole library in a search", () => {
  it("a word of a note finds it, with its item and its exhibit, without markup", () => {
    expect(find("harbour")).toEqual([["letters", "b", "The harbour master signed here"], ["maps", "c", "The old Harbour wall"]]);
  });
  it("so does a tag", () => expect(find("#signature")).toHaveLength(1));
  it("a deleted note and an old wording are not found", () => {
    expect([find("lighthouse"), find("windmill")]).toEqual([[], []]);
    expect(find("water tower")).toHaveLength(1);
  });
  it("what was typed as a phrase comes first", () => {
    expect(find("harbour wall")[0]).toEqual(["maps", "c", "The old Harbour wall"]);
  });
  it("a slip in a word is forgiven only when nothing in the library has it", () => {
    expect(find("harbuor")).toHaveLength(2);
    const titled: ExhibitMeta[] = [...exhibits, { id: "ex-3", slug: "x", title: "Harbuor", objects: [] }];
    const notes = notesOfLibrary(titled, library());
    expect(findNotes(notes, "harbuor", searchLibrary(titled, images, "harbuor", notes))).toEqual([]);
  });
});

describe("words of an exhibit, of an item and of a note, typed together", () => {
  const boxes: ExhibitMeta[] = ["049", "050"].map((n) => ({ id: `ex-${n}`, slug: `box-${n}`, title: `Box ${n}`, objects: [
    { id: `${n}-7`, source: "/a", label: "scan0007", summary: "The oven" }, { id: `${n}-8`, source: "/b", label: "scan0008", metadata: [{ property: "dcterms:date", value: "14.4.1961" }] },
    { id: `${n}-9`, source: "/c", label: `Box ${n}, lid` },
  ] }));
  const session = new AnnotationSession(asClientId("ada"));
  session.createNote({ target: canvasIdFor(BASE, "box-050", "050-7"), body: body("A stamp of the harbour") });
  const images = flattenLibraryImages(boxes), notes = notesOfLibrary(boxes, { "ex-050": session.entries });
  const all = (q: string) => {
    const search = searchLibrary(boxes, images, q, notes), items = filterImages(images, q, search), hits = countByExhibit(itemsNamed(items, search));
    return { exhibits: filterExhibits(boxes, q, hits, search).map((e) => [e.slug, whyFound(e, q, hits, search)]), items: items.map((im) => [im.objectId, whyItemFound(im, q, search)]), notes: findNotes(notes, q, search).length };
  };
  it("find the one item, and its exhibit", () => {
    expect(all("Box 050 scan0007")).toEqual({ exhibits: [["box-050", "1 item found"]], items: [["050-7", null]], notes: 0 });
    expect(all("oven box 050").items).toEqual([["050-7", "Description: The oven"]]);
    expect(all("box 050 april 1961").items).toEqual([["050-8", "Date: 14.4.1961"]]);
    expect(all("Box 051 scan0007")).toEqual({ exhibits: [], items: [], notes: 0 });
  });
  it("find the note", () => {
    expect(all("scan0007 stamp")).toEqual({ exhibits: [], items: [], notes: 1 });
    expect(all("box 050 harbour oven").notes).toBe(1);
  });
  it("the name of the exhibit alone finds that, and not all that is in it", () => {
    expect(all("Box 050")).toEqual({ exhibits: [["box-050", null]], items: [["050-9", null]], notes: 0 });
  });
  it("an item that has all the words itself comes first", () => {
    const shelf = [{ ...boxes[1]!, objects: [boxes[1]!.objects[0]!, { id: "own", source: "/d", label: "Lid", summary: "Box 050, scan0007" }] }], images = flattenLibraryImages(shelf), q = "box 050 scan0007";
    expect(filterImages(images, q, searchLibrary(shelf, images, q)).map((im) => im.objectId)).toEqual(["own", "050-7"]);
  });
});

describe("the narratives of the whole library in a search", () => {
  const told: ExhibitMeta[] = [
    { ...exhibits[0]!, sections: [
      { id: "s1", title: "The bridge", objectId: "a", prose: "They crossed **at noon**." },
      { id: "s2", title: "Noon", objectId: "", prose: "Water" },
    ] },
    exhibits[1]!,
  ];
  const sections = sectionsOfLibrary(told);
  const find = (q: string) => findSections(sections, q, searchLibrary(told, images, q, sections)).map((s) => s.id);
  it("a sentence finds its section, without markup, and a title with the word comes first", () => {
    expect(find("crossed at noon")).toEqual(["s1"]);
    expect(find("noon")).toEqual(["s2", "s1"]);
    expect(find("letters bridge")).toEqual(["s1"]); // the exhibit has one of the words
    expect(find("letters")).toEqual([]);
    expect(find(" ")).toEqual([]);
  });
  it("a mistake is forgiven only when no section has the word either", () => {
    expect(find("brigde")).toEqual(["s1"]);
    expect(searchLibrary(told, images, "crossed", sections).close).toBe(false);
  });
});
