import { describe, expect, it } from "vitest";
import { AnnotationSession, asClientId, canvasIdFor } from "@render/core";
import { flattenLibraryImages, searchLibrary } from "./gallery-data.js";
import { findNotes, notesOfLibrary } from "./library-notes.js";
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
