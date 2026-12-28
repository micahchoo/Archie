import { beforeEach, describe, expect, it } from "vitest";
import { AnnotationSession, asClientId, tagsOf, type LogicalId, type Reading } from "@render/core";
import { createNoteActs } from "./note-acts.js";
import { createUndoWire, type UndoWire } from "./undo-wire.js";
import type { Act } from "./undo-line.svelte.js";

const target = "https://x.test/canvas/c";
const memory = { id: "memory", name: "Family memory" } as Reading;
let session: AnnotationSession, wire: UndoWire, acts: ReturnType<typeof createNoteActs>, offered: Act[], shown: string[], ids: LogicalId[];
const note = (i: number) => wire.notes().find((r) => r.logicalId === ids[i])!;

beforeEach(() => {
  session = new AnnotationSession(asClientId("alice"));
  wire = createUndoWire(() => session, () => {});
  offered = []; shown = [];
  acts = createNoteActs({ wire, offerUndo: (act) => offered.push(act), show: (id) => shown.push(id) });
  ids = ["one", "two", "three"].map((value) => wire.createNote({ target, body: [{ type: "TextualBody", value, purpose: "commenting" }] }));
});
const undo = () => offered.pop()!.undo();

describe("the same act on several notes", () => {
  it("moves them to a reading, and Undo returns each to its own", () => {
    acts.move([ids[0]!], memory);
    acts.move(ids, memory);
    expect(offered.map((a) => a.message())).toEqual(["Moved 1 note to “Family memory”.", "Moved 2 notes to “Family memory”."]);
    void undo();
    expect(wire.notes().map((r) => r.reading)).toEqual(["memory", undefined, undefined]);
    expect(shown).toEqual([ids[1]]);
  });
  it("adds only the tags that a note does not have, and Undo leaves the ones that it had", () => {
    acts.tag([ids[0]!], "boat");
    acts.tag(ids, "#boat, rope, ");
    expect(wire.notes().map(tagsOf)).toEqual([["boat", "rope"], ["boat", "rope"], ["boat", "rope"]]);
    void undo();
    expect(wire.notes().map(tagsOf)).toEqual([["boat"], [], []]);
  });
  it("says and stores nothing when nothing changes", () => {
    const before = session.entries.length;
    acts.tag(ids, " , "); acts.move(ids, null); acts.remove([]);
    expect([offered.length, session.entries.length]).toEqual([0, before]);
  });
  it("Undo takes back what the act wrote, and keeps what was written since", () => {
    acts.tag(ids, "boat");
    wire.editNote(ids[1]!, { body: [{ type: "TextualBody", value: "two, and more", purpose: "commenting" }, { type: "TextualBody", value: "boat", purpose: "tagging" }] });
    void undo();
    expect(JSON.stringify(note(1).body)).toContain("two, and more");
    expect(tagsOf(note(1))).toEqual([]);
  });
  it("deletes them in one act, and Undo brings all back", () => {
    acts.remove(ids.slice(0, 2));
    expect(wire.notes()).toHaveLength(1);
    expect(offered[0]!.message()).toBe("Deleted 2 notes.");
    void undo();
    expect(wire.notes()).toHaveLength(3);
  });
  it("works on the notes as they are shown after an undo in the editor", () => {
    wire.editNote(ids[0]!, { reading: "memory" });
    wire.undo();
    acts.tag(ids, "boat");
    expect(note(0).reading).toBeUndefined();
    expect(tagsOf(note(0))).toEqual(["boat"]);
    acts.remove([ids[0]!]);
    void undo();
    expect(note(0).reading).toBeUndefined();
  });
});
