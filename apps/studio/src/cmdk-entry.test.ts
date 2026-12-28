import { describe, it, expect } from "vitest";
import {
  AnnotationSession, asClientId, asExhibitId, asLibraryId, asObjectId, buildLinkIndex, parseLinkRef, validateLink,
  appendEdit, appendNew, type AnnotationLog, type Library,
} from "@render/core";
import { buildCmdEntries, entrySearch, type CiteFrom } from "./cmdk-entry.js";

// The cite palette may offer only what a published copy can link to.
const alice = asClientId("alice");
const library: Library = {
  id: asLibraryId("lib"),
  exhibits: [
    { id: asExhibitId("ex-a"), slug: "a", title: "Has [notes]", objects: [{ id: asObjectId("o1"), source: "https://img/1.jpg", label: "Plate" }] },
    { id: asExhibitId("ex-b"), slug: "b", title: "No notes", objects: [{ id: asObjectId("o2"), source: "https://img/2.jpg", label: "Map" }] },
  ],
};
const note = (object: string, text: string) => ({ target: `https://working.example/a/canvas/${object}`, body: { type: "TextualBody" as const, value: text }, lastEditor: alice });
const entries = (log: AnnotationLog, from: CiteFrom = { slug: "a" }) => buildCmdEntries(library, (id) => (id === "ex-a" ? log : []), from);
const first = appendNew([], note("o1", "**First** note"));

describe("buildCmdEntries", () => {
  it("offers each exhibit, its objects and its notes, with notes or without", () => {
    expect(entries(first.log).map((e) => [e.what, e.label, e.ref, e.picture?.source])).toEqual([
      ["Exhibit", "Has notes", "archie:a/", "https://img/1.jpg"],
      ["Image", "Plate", "archie:a/#/o/o1", "https://img/1.jpg"],
      ["Note on Plate", "First note", `archie:a/#/a/${first.record.logicalId}`, "https://img/1.jpg"],
      ["Exhibit", "No notes", "archie:b/", "https://img/2.jpg"],
      ["Image", "Map", "archie:b/#/o/o2", "https://img/2.jpg"],
    ]);
  });
  it("begins with the exhibit that is open, and leaves out the note that is being written", () => {
    expect(entries(first.log, { slug: "b" }).map((e) => [e.exhibitSlug, e.here])).toEqual([["b", true], ["b", true], ["a", false], ["a", false], ["a", false]]);
    expect(entries(first.log, { slug: "a", noteId: first.record.logicalId }).map((e) => e.kind)).toEqual(["exhibit", "object", "exhibit", "object"]);
  });
  it("finds a thing by its own name before the notes that are on it", () => {
    const log = appendNew(first.log, note("o1", "Another plate")).log;
    expect(entrySearch(entries(log))("plate").found.map((e) => e.label)).toEqual(["Plate", "Another plate", "First note"]);
  });
  it("shows the current words of a note, and not a deleted note or one whose object is gone", () => {
    const edited = appendEdit(first.log, first.record.logicalId, { body: { type: "TextualBody", value: "Second words" }, lastEditor: alice });
    const s = new AnnotationSession(alice, appendNew(appendNew(edited.log, note("o1", "to delete")).log, note("removed", "left behind")).log);
    s.deleteNote(s.notes().find((n) => JSON.stringify(n.body).includes("to delete"))!.logicalId);
    expect(entries(s.entries).filter((e) => e.kind === "note").map((e) => e.label)).toEqual(["Second words"]);
  });
  it("offers a note once, while an unresolved merge has it both deleted and kept", () => {
    const id = first.record.logicalId;
    const kept = appendEdit(first.log, id, { body: { type: "TextualBody", value: "kept" }, lastEditor: alice });
    const s = new AnnotationSession(alice, first.log);
    s.deleteNote(id);
    const log = [...kept.log, s.entries.at(-1)!]; // the deletion is the last record, but not the only current one
    expect(entries(log).filter((e) => e.kind === "note").map((e) => e.label)).toEqual(["kept"]);
    const index = buildLinkIndex(library.exhibits, (x) => (x === "ex-a" ? log : []));
    for (const e of entries(log)) expect(validateLink(parseLinkRef(e.ref)!, index), e.ref).toBe(true);
  });
});
