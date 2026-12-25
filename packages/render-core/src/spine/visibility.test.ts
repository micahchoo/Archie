// Hide-by-ancestry (Archie-6b8e; spine-gate #6) — production tests for
// spine/visibility.ts.

import { describe, it, expect } from "vitest";
import { asClientId, asExhibitId } from "../wadm/brand.js";
import type { AnnotationLog } from "../wadm/types.js";
import { appendNew, appendEdit, appendDelete } from "./log.js";
import { mergeLogs } from "./merge.js";
import { projectHeads } from "./heads.js";
import {
  sectionKey,
  orderKeyBetween,
  appendNewSection,
  appendDeleteSection,
  appendUndeleteSection,
  projectSections,
  type SectionLog,
} from "./structure.js";
import { hiddenNoteIds } from "./visibility.js";

const alice = asClientId("alice");
const bob = asClientId("bob");
const EX = asExhibitId("ex-vis");
const rng = () => 0.5;
const T0 = 1_700_000_000_000;
const S1 = sectionKey(EX, "s1");
const liveObjects = new Set(["o1"]);

function oneSection(): SectionLog {
  return appendNewSection([], {
    key: S1,
    order: orderKeyBetween(null, null),
    objectId: "o1",
    title: "Section one",
    lastEditor: alice,
    now: T0,
    rng,
  }).log;
}

function note(log: AnnotationLog, section: string | undefined, now: number) {
  return appendNew(log, {
    target: "https://example.org/canvas/1",
    body: { type: "TextualBody", value: "note" },
    ...(section !== undefined ? { section } : {}),
    lastEditor: alice,
    now,
    rng,
  });
}

describe("hide-by-ancestry read derivation", () => {
  it("hides an attributed note while its section is tombstoned; un-delete restores visibility atomically with ZERO note writes", () => {
    let structure = oneSection();
    const n = note([], "s1", T0 + 1);
    const annotations = n.log;

    // live section: nothing hidden
    expect(hiddenNoteIds(annotations, projectSections(structure, liveObjects).tombstoned).size).toBe(0);

    // tombstone the section: the note is hidden — derivation only, annotation log untouched
    structure = appendDeleteSection(structure, S1, { lastEditor: alice, now: T0 + 2, rng }).log;
    const hidden = hiddenNoteIds(annotations, projectSections(structure, liveObjects).tombstoned);
    expect(hidden.has(n.record.logicalId)).toBe(true);
    expect(annotations).toHaveLength(1); // zero cascade writes
    expect(projectHeads(annotations)).toHaveLength(1); // the note record itself is NOT tombstoned

    // un-delete: the SAME annotation log reads visible again — pure derivation, atomic
    structure = appendUndeleteSection(structure, S1, { lastEditor: alice, now: T0 + 3, rng }).log;
    expect(hiddenNoteIds(annotations, projectSections(structure, liveObjects).tombstoned).size).toBe(0);
  });

  it("leaves unattributed and dangling-attributed notes visible (referential tolerance, semantic #5)", () => {
    let structure = oneSection();
    structure = appendDeleteSection(structure, S1, { lastEditor: alice, now: T0 + 2, rng }).log;
    const tombstoned = projectSections(structure, liveObjects).tombstoned;

    const unattributed = note([], undefined, T0 + 1);
    expect(hiddenNoteIds(unattributed.log, tombstoned).size).toBe(0);
    const dangling = note([], "ghost-section", T0 + 2);
    expect(hiddenNoteIds(dangling.log, tombstoned).size).toBe(0);
    const attributed = note([], "s1", T0 + 3);
    expect(hiddenNoteIds(attributed.log, tombstoned).has(attributed.record.logicalId)).toBe(true);
  });

  it("keeps note tombstones independent: an independently-deleted note is not in the hidden set and stays deleted across section delete/un-delete", () => {
    let structure = oneSection();
    const n1 = note([], "s1", T0 + 1);
    const n2 = note(n1.log, "s1", T0 + 2);
    // n2 deleted independently, on its own tombstone
    const annotations = appendDelete(n2.log, n2.record.logicalId, { lastEditor: bob, now: T0 + 3 }).log;

    structure = appendDeleteSection(structure, S1, { lastEditor: alice, now: T0 + 4, rng }).log;
    const hidden = hiddenNoteIds(annotations, projectSections(structure, liveObjects).tombstoned);
    expect(hidden.has(n1.record.logicalId)).toBe(true);
    expect(hidden.has(n2.record.logicalId)).toBe(false); // no live head — its own tombstone governs

    structure = appendUndeleteSection(structure, S1, { lastEditor: alice, now: T0 + 5, rng }).log;
    // n1 visible again; n2 still deleted (section un-delete never touches note tombstones)
    expect(hiddenNoteIds(annotations, projectSections(structure, liveObjects).tombstoned).size).toBe(0);
    expect(projectHeads(annotations).map((h) => h.logicalId)).toEqual([n1.record.logicalId]);
  });

  it("hides a plural-head note only when ALL live heads are attributed to tombstoned sections", () => {
    let structure = oneSection();
    const base = note([], "s1", T0 + 1);
    const id = base.record.logicalId;
    // concurrent: alice keeps s1, bob moves the note OUT of the section
    const a = appendEdit(base.log, id, { body: { type: "TextualBody", value: "a" }, lastEditor: alice, now: T0 + 10 });
    const b = appendEdit(base.log, id, { section: null, lastEditor: bob, now: T0 + 20 });
    const merged = mergeLogs(a.log, b.log);

    structure = appendDeleteSection(structure, S1, { lastEditor: alice, now: T0 + 30, rng }).log;
    const tombstoned = projectSections(structure, liveObjects).tombstoned;
    // one live branch says "not in s1" — hiding would suppress live authored content
    expect(hiddenNoteIds(merged, tombstoned).has(id)).toBe(false);
    // both-branches-attributed IS hidden
    const b2 = appendEdit(base.log, id, { body: { type: "TextualBody", value: "b" }, lastEditor: bob, now: T0 + 20 });
    expect(hiddenNoteIds(mergeLogs(a.log, b2.log), tombstoned).has(id)).toBe(true);
  });
});
