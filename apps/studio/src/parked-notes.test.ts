import { beforeEach, expect, it } from "vitest";
import { AnnotationSession, MemoryFilesystem, asClientId, readAnnotationsReport, type AnnotationLog, type FsDirectory, type W3CTarget } from "@render/core";
import { followParkedNotes, hasParkedNotes, parkNotes, parkedNotes, restoreParkedNotes, unparkNotes } from "./parked-notes.js";
import { stubLocalStorage } from "./stub-local-storage.js";

const TARGET = { type: "SpecificResource", source: "https://x/ex-a.o0" } as unknown as W3CTarget;
const alice = asClientId("alice");
/** The log of a tab in which one note was written. */
const oneNote = (): AnnotationLog => { const s = new AnnotationSession(alice); s.createNote({ target: TARGET }); return s.entries; };

let dir: FsDirectory;
let storage: Map<string, string>;
beforeEach(async () => { dir = await new MemoryFilesystem().root(); storage = stubLocalStorage(); });
const restore = () => restoreParkedNotes("a", dir, () => alice, "/");
const stored = async () => (await readAnnotationsReport(dir, "working")).log.map((r) => r.rev).sort();

it("a second parking adds to the first", async () => {
  const first = oneNote(), second = oneNote();
  parkNotes("a", first);
  parkNotes("a", second);
  await restore();
  expect(await stored()).toEqual([first[0]!.rev, second[0]!.rev].sort());
  expect(hasParkedNotes("a")).toBe(false);
});

it("notes parked by an earlier version of Studio are restored once", async () => {
  const log = oneNote();
  storage.set("archie.parkedNotes.a", JSON.stringify(log));
  expect(hasParkedNotes("a")).toBe(true);
  await restore();
  expect(await stored()).toEqual([log[0]!.rev]);
  expect(storage.size).toBe(0);
});

it("a parked note stays with its exhibit when an example has the same item", () => {
  const log = oneNote();
  parkNotes("a-copy", log.map((r) => ({ ...r, target: { ...TARGET as object, source: "https://archie.demo/a-copy/canvas/1" } as unknown as W3CTarget })));
  followParkedNotes([{ slug: "a", objects: [{ id: "1" }] }, { slug: "a-copy", objects: [{ id: "1" }] }]); // a copy of an example keeps the item ids
  expect([parkedNotes("a").length, parkedNotes("a-copy").length]).toEqual([0, 1]);
});

it("clearing an exhibit takes its parked notes, new and old, and nobody else's", () => {
  parkNotes("a", oneNote());
  storage.set("archie.parkedNotes.a", JSON.stringify(oneNote()));
  parkNotes("a-2", oneNote());
  unparkNotes("a");
  expect([hasParkedNotes("a"), hasParkedNotes("a-2")]).toEqual([false, true]);
});
