// Whose name a note has: of the person who wrote its words and set its mark. Other acts are versions too, or a join would
// not see them, but they leave the name.
import { describe, expect, it } from "vitest";
import { AnnotationSession } from "../session/session.js";
import { asClientId } from "../wadm/brand.js";
import type { W3CBody } from "../wadm/types.js";
import { appendEditSection, appendNewSection, sectionKey } from "./structure.js";
import { asExhibitId } from "../wadm/brand.js";
import { projectHeads } from "./heads.js";
import { writerVersion } from "./log.js";
import { citationIdMap, headsPageFromRecords, toHeadsPage } from "./serialize.js";

const anna = asClientId("Anna"), teacher = asClientId("Teacher Miller"), ben = asClientId("Ben");
const C = "https://example.org/canvas/1";
const text = (value: string): W3CBody => ({ type: "TextualBody", value, purpose: "commenting" }), tag = (value: string): W3CBody => ({ type: "TextualBody", value, purpose: "tagging" });
const box = (at: number) => ({ type: "SpecificResource" as const, source: C, selector: { type: "FragmentSelector" as const, value: `xywh=${at},0,10,10` } });

function classroom() {
  const pupil = new AnnotationSession(anna), id = pupil.createNote({ target: box(1), body: text("A quay") });
  const desk = new AnnotationSession(teacher, pupil.entries);
  return { pupil, desk, id, name: () => desk.notes()[0]!.lastEditor };
}

describe("the name on a note", () => {
  it("stays through a tag, a reading, a section, an emphasis and a frame, and each of them is a new version", () => {
    const { desk, id, name } = classroom();
    for (const change of [{ body: [text("A quay"), tag("grade 4")] }, { reading: "r1" }, { section: "s1" }, { emphasis: "strong" as const }, { wholeObject: true }, { reading: null }, {}]) {
      const before = desk.versionsOf(id).length;
      desk.editNote(id, change as Parameters<typeof desk.editNote>[1]);
      expect(name(), JSON.stringify(change)).toBe(anna);
      expect(desk.versionsOf(id)).toHaveLength(before + 1);
    }
  });
  it("changes with the words and with the mark", () => {
    for (const change of [{ body: text("A quay at noon") }, { target: box(2) }, { body: [] }, { geo: { type: "Point", coordinates: [1, 2] } }]) {
      const { desk, id, name } = classroom();
      desk.editNote(id, change as Parameters<typeof desk.editNote>[1]);
      expect(name(), JSON.stringify(change)).toBe(teacher);
    }
  });
  it("comes to words that have none only when the writer gives it, never with a tag", () => {
    const s = new AnnotationSession(asClientId("anonymous")), id = s.createNote({ target: C, body: text("A quay") });
    const desk = new AnnotationSession(anna, s.entries);
    desk.editNote(id, { body: [text("A quay"), tag("sea")] });
    expect(desk.notes()[0]!.lastEditor).toBe("anonymous");
    desk.editNote(id, { signs: true });
    expect(desk.notes()[0]!.lastEditor).toBe(anna);
  });
  it("of a section stays when it gets another place, and changes with its words", () => {
    const key = sectionKey(asExhibitId("ex"), "s1");
    const { log } = appendNewSection([], { key, order: "a0", objectId: "o1", title: "Night", lastEditor: anna });
    const moved = appendEditSection(log, key, { order: "a1", objectId: "o1", title: "Night", start: null, prose: null, lastEditor: teacher });
    expect(moved.record).toMatchObject({ order: "a1", lastEditor: anna, version: 2 });
    expect(appendEditSection(moved.log, key, { title: "Day", lastEditor: teacher }).record.lastEditor).toBe(teacher);
  });
});

describe("a join after such an act", () => {
  it("brings the tag to the pupil and to the teacher, in both directions, without a question", () => {
    const { pupil, desk, id } = classroom();
    desk.editNote(id, { body: [text("A quay"), tag("grade 4")] });
    const tagged = desk.notes()[0]!;
    expect(desk.importChanges(pupil.entries)).toEqual([]); // the pupil's older file takes nothing back
    expect(desk.notes()[0]).toEqual(tagged);
    expect(pupil.importChanges(desk.entries)).toEqual([]);
    expect(pupil.notes()[0]).toEqual(tagged);
  });
  it("still asks when the pupil wrote meanwhile, and the choice keeps the name of its writer", () => {
    for (const keepsWords of [true, false]) {
      const { pupil, desk, id } = classroom();
      desk.editNote(id, { reading: "r1" });
      const late = new AnnotationSession(ben, pupil.entries);
      late.editNote(id, { body: text("Two boats") });
      expect(desk.importChanges(late.entries)).toEqual([id]);
      const chosen = desk.conflictHeads(id).find((h) => (h.lastEditor === ben) === keepsWords)!;
      desk.resolve(id, { body: chosen.body!, target: chosen.target, lastEditor: chosen.lastEditor });
      expect(desk.notes()[0]!.lastEditor).toBe(keepsWords ? ben : anna);
      expect(late.importChanges(desk.entries)).toEqual([]);
      expect(late.notes()).toEqual(desk.notes());
      expect(desk.importChanges(late.entries)).toEqual([]);
    }
  });
});

describe("a note that its writer began without a name", () => {
  const nobody = asClientId("anonymous");
  function begun() {
    let now = nobody;
    const s = new AnnotationSession(() => now), id = s.createNote({ target: box(1) });
    return { s, id, as: (who: typeof nobody) => { now = who; }, writer: () => writerVersion(s.versionsOf(id))?.lastEditor };
  }
  it("has the name that the writer gives while its words are those of the beginning, also when they write more", () => {
    const { s, id, as, writer } = begun();
    expect(writer()).toBe(nobody);
    as(anna);
    s.editNote(id, { signs: true });
    s.editNote(id, { body: text("A quay") });
    expect(writer()).toBe(anna);
    expect(toHeadsPage(s.entries, "page").items[0]).toMatchObject({ creator: { name: "Anna" }, "archie:writer": "Anna" });
    as(ben);
    s.editNote(id, { body: text("A quay at noon") });
    expect(writer()).toBe(anna);
  });
  it("does not get the name of a person who changes it, also when they sign what they wrote", () => {
    const { s, id, as, writer } = begun();
    s.editNote(id, { body: text("A quay") }); // somebody without a name
    as(ben);
    s.editNote(id, { signs: true });
    expect(writer()).toBe(nobody);
    expect(toHeadsPage(s.entries, "page").items[0]).not.toHaveProperty("archie:writer");
  });
  it("joins with a copy from before the name, without a question", () => {
    const { s, id, as, writer } = begun(), before = new AnnotationSession(ben, s.entries);
    as(anna);
    s.editNote(id, { signs: true });
    expect(s.importChanges(before.entries)).toEqual([]);
    expect(before.importChanges(s.entries)).toEqual([]);
    expect(writer()).toBe(anna);
    expect(before.notes()).toEqual(s.notes());
  });
  it("is not known in a copy that has no beginning", () => {
    const { s, id } = begun();
    s.editNote(id, { body: text("A quay") });
    expect(writerVersion([{ ...s.notes()[0]!, parent: null }])).toBeUndefined();
  });
});

describe("what visitors are told", () => {
  const page = (s: AnnotationSession) => toHeadsPage(s.entries, "page").items[0] as unknown as Record<string, unknown>;
  it("is who wrote the note, and who wrote the words that it has now", () => {
    const { desk, id } = classroom();
    expect(page(desk)).not.toHaveProperty("archie:writer"); // the first version says it already: created is modified
    desk.editNote(id, { reading: "r1" });
    expect(page(desk)).toMatchObject({ creator: { name: "Anna" }, "archie:writer": "Anna" });
    desk.editNote(id, { body: text("A quay at noon") });
    expect(page(desk)).toMatchObject({ creator: { name: "Teacher Miller" }, "archie:writer": "Anna" });
  });
  it("is not who wrote only earlier words, in a public copy", () => {
    const { desk, id } = classroom();
    const shown = () => headsPageFromRecords(projectHeads(desk.entries), "page", { ...citationIdMap(desk.entries), hidesEarlierNames: true }).items[0];
    desk.editNote(id, { reading: "r1" });
    expect(shown()).toMatchObject({ creator: { name: "Anna" }, "archie:writer": "Anna" });
    desk.editNote(id, { body: text("A quay at noon") });
    expect(shown()).toMatchObject({ creator: { name: "Teacher Miller" } });
    expect(shown()).not.toHaveProperty("archie:writer");
  });
  it("is nothing where it is not known, or where the last writer gave no name", () => {
    const { desk, id } = classroom();
    desk.editNote(id, { body: text("New") });
    const { parent: _, ...now } = desk.notes()[0]!;
    const cut = page(new AnnotationSession(teacher, [{ ...now, parent: null }])); // a public copy that was opened again
    expect(cut).not.toHaveProperty("archie:writer");
    expect(cut).not.toHaveProperty("created");
    const nameless = new AnnotationSession(asClientId("anonymous"), desk.entries);
    nameless.editNote(id, { body: text("Newer") });
    expect(page(nameless)).not.toHaveProperty("archie:writer");
    expect(page(nameless)).not.toHaveProperty("creator");
  });
});
