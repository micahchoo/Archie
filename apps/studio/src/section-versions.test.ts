import { describe, it, expect } from "vitest";
import { MemoryFilesystem, appendDeleteSection, appendEditSection, asClientId, asExhibitId, localSectionId, mergeLogs, readStructureReport, writeStructure, type FsDirectory, type Section, type SectionLog, type SectionStamp } from "@render/core";
import { createStructureSession } from "./structure-session.svelte.js";
import { reviewCases } from "./review-cases.js";
import { reviewLine } from "./review-line.js";
import type { Act } from "./undo-line.svelte.js";

const asha = asClientId("Asha"), bob = asClientId("bob");
const by = (lastEditor: SectionStamp["lastEditor"], modifiedAt: string): SectionStamp => ({ lastEditor, modifiedAt });

/** An exhibit of three sections. `yours` and `bobs` are what each person did to the second one, from the same start. */
async function conflict(yours: (log: SectionLog, key: SectionLog[number]["logicalId"]) => SectionLog, bobs: typeof yours) {
  const root = await new MemoryFilesystem().root();
  const deps = {
    author: () => asha, isTemplate: () => false, enabled: () => true,
    openStructDir: async (): Promise<FsDirectory> => root.getDirectory("s", { create: true }),
    enqueue: async (_k: string, _l: string, job: () => Promise<void>) => { await job(); return true; },
  };
  const seed: Section[] = [{ id: "a", title: "The gate", objectId: "o1" }, { id: "b", title: "The market", objectId: "o1", start: "xywh=1,1,2,2", prose: "Boats." }, { id: "c", title: "The end", objectId: "o2" }];
  const first = createStructureSession(deps);
  await first.ensureLoaded("ex", "ex-id", seed);
  await first.flush("ex");
  const dir = await deps.openStructDir(), read = async () => (await readStructureReport(dir, "working", asExhibitId("ex-id"))).log;
  const base = await read(), key = base.find((r) => localSectionId(r.logicalId) === "b")!.logicalId;
  await writeStructure(dir, "working", mergeLogs(yours(base, key), bobs(base, key)));

  const structure = createStructureSession(deps);
  let sections: Section[] = seed;
  await structure.ensureLoaded("ex", "ex-id", seed);
  const acts: Act[] = [];
  const cases = () => reviewCases({
    you: () => asha, readings: () => [], structure, slug: () => "ex", itemName: (id) => ({ o1: "herbal", o2: "script" })[id],
    wire: { conflicts: () => [], conflictHeads: () => [], keepVersion: () => { throw new Error("no notes"); }, keepAllVersions: () => { throw new Error("no notes"); } },
    sections: () => ({ write: (next) => { sections = structure.apply("ex", "ex-id", next)!.sections; } }),
    offerUndo: (act) => acts.push(act),
  });
  return { structure, cases, acts, now: () => sections, write: (next: Section[]) => { sections = structure.apply("ex", "ex-id", next)!.sections; }, stored: async () => { await structure.flush("ex"); return read(); } };
}
const edit = (words: Parameters<typeof appendEditSection>[2] extends infer T ? Partial<T> : never, stamp: SectionStamp) =>
  (log: SectionLog, key: SectionLog[number]["logicalId"]) => appendEditSection(log, key, { ...words, ...stamp }).log;

const yours = edit({ prose: "Twelve boats." }, by(asha, "2026-12-01T10:00:00.000Z"));
const bobs = edit({ title: "The fish market", start: null, prose: null }, by(bob, "2026-12-02T10:00:00.000Z"));

describe("a section that was changed in two places", () => {
  it("shows both versions, the author's own first, each with its person and time", async () => {
    const x = await conflict(yours, bobs), [c] = x.cases();
    expect(c!.versions.map((v) => [v.who, v.title, v.text])).toEqual([["You", "The market", "Twelve boats."], ["bob", "The fish market", ""]]);
    expect(c!.versions[0]!.when).toMatch(/2026/);
    expect(c!.versions.map((v) => v.facts)).toEqual([["Shows a part of herbal"], ["Shows herbal"]]);
    expect(reviewLine(0, x.structure.conflictCount("ex"))).toBe("1 section needs a look.");
    expect(reviewLine(1, 2)).toBe("1 note and 2 sections need a look.");
  });

  it("becomes the chosen version exactly, and takes no text or view from the other one", async () => {
    const x = await conflict(yours, bobs), [c] = x.cases();
    c!.keep(c!.versions[1]!.rev);
    expect(x.now()[1]).toEqual({ id: "b", title: "The fish market", objectId: "o1" });
    expect(x.cases()).toEqual([]);
    x.write(x.now().map((s) => (s.id === "b" ? { ...s, title: "Written again" } : s))); // it can be written in
    expect(x.now()[1]!.title).toBe("Written again");
  });

  it("Undo brings back both, with what was written in the kept one since", async () => {
    const x = await conflict(yours, bobs), [c] = x.cases();
    c!.keep(c!.versions[0]!.rev);
    expect(x.acts[0]!.message()).toBe("Kept your version of the section.");
    x.write(x.now().map((s) => (s.id === "b" ? { ...s, prose: "Thirteen boats." } : s)));
    void x.acts[0]!.undo();
    expect(x.cases()[0]!.versions.map((v) => [v.who, v.title, v.text])).toEqual([["You", "The market", "Thirteen boats."], ["bob", "The fish market", ""]]);
    expect(x.acts[0]!.message()).toBeNull();
    const heads = (await x.stored()).filter((r) => localSectionId(r.logicalId) === "b").slice(-2);
    expect(heads.map((h) => [h.lastEditor, h.prose])).toContainEqual(["bob", undefined]); // in storage too
  });

  it("Keep both makes the other version a section below it; Undo takes that away and keeps its words", async () => {
    const x = await conflict(yours, bobs), [c] = x.cases();
    c!.keepAll();
    expect(x.now().map((s) => s.title)).toEqual(["The gate", "The market", "The fish market", "The end"]);
    x.write(x.now().map((s) => (s.title === "The fish market" ? { ...s, prose: "Written in the copy." } : s)));
    void x.acts[0]!.undo();
    expect(x.now().map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(x.cases()[0]!.versions.map((v) => v.text).sort()).toEqual(["Twelve boats.", "Written in the copy."]);
  });

  it("a deletion is a version: it can be chosen and taken back, and there are no two to keep", async () => {
    const x = await conflict(yours, (log, key) => appendDeleteSection(log, key, by(bob, "2026-12-02T10:00:00.000Z")).log), [c] = x.cases();
    expect(c!.canKeepAll).toBe(false);
    c!.keep(c!.versions.find((v) => v.deleted)!.rev);
    expect(x.now().map((s) => s.id)).toEqual(["a", "c"]);
    expect(x.acts[0]!.message()).toBe("Deleted the section.");
    void x.acts[0]!.undo();
    expect(x.now().map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(x.cases()[0]!.versions.map((v) => v.deleted)).toEqual([false, true]);
  });

  it("only another place: says the place, and offers no copy", async () => {
    const x = await conflict(edit({ order: "zz" }, by(asha, "2026-12-01T10:00:00.000Z")), edit({ order: "01" }, by(bob, "2026-12-02T10:00:00.000Z"))), [c] = x.cases();
    expect(c!.versions.map((v) => v.facts)).toEqual([["Place: section 3"], ["Place: section 1"]]);
    expect([c!.same, c!.canKeepAll]).toEqual([false, false]);
    c!.keep(c!.versions[0]!.rev);
    expect(x.now().map((s) => s.id)).toEqual(["a", "c", "b"]);
  });
});
