// Headless tests for the structure-log reconcile (Archie-42f3): array-shaped editor mutations →
// rev-log appends, and the working projection the App snapshots into library.json.
import { describe, it, expect } from "vitest";
import { catchUp, headsNow, reconcileSections, workingStructure } from "./structure-reconcile.js";
import {
  appendNewSection,
  asClientId,
  asExhibitId,
  mintRevId,
  sectionKey,
  type Section,
  type SectionLog,
  type SectionRecord,
  type SectionStamp,
} from "@render/core";

const ex = asExhibitId("ex1");
const alice = asClientId("alice");
// Deterministic stamps (mintRevId consumes now+rng; a fresh counter per call keeps revs unique + ordered).
let tick = 0;
const stamp = (): SectionStamp => ({ lastEditor: alice, now: ++tick, rng: () => (tick % 97) / 97 });

const sec = (id: string, title: string, objectId = "o1", rest: Partial<Section> = {}): Section => ({ id, title, objectId, ...rest });
const projected = (log: SectionLog) => workingStructure(log, new Set());

describe("reconcileSections — create / edit / reorder / delete / un-delete as appends", () => {
  it("seeds an empty log from a working array and round-trips it (then reconciles idempotently)", () => {
    const next = [sec("a", "Alpha", "o1", { prose: "p1" }), sec("b", "Beta", "o2", { start: "xywh=pixel:1,2,3,4" })];
    const r1 = reconcileSections([], ex, next, stamp());
    expect(r1.changed).toBe(true);
    expect(r1.gated).toEqual([]);
    expect(r1.log).toHaveLength(2); // one v1 root per section
    expect(projected(r1.log).sections).toEqual(next);

    const r2 = reconcileSections(r1.log, ex, next, stamp()); // projection back against its own log
    expect(r2.changed).toBe(false);
    expect(r2.log).toBe(r1.log);
  });

  it("a content edit appends ONE record and lands exactly on the desired working shape (start/prose clear via tri-state)", () => {
    const base = reconcileSections([], ex, [sec("a", "Alpha", "o1", { start: "xywh=pixel:1,2,3,4", prose: "p" })], stamp()).log;
    const want = [sec("a", "Alpha renamed", "o1", { prose: "p2" })]; // start REMOVED, prose changed
    const r = reconcileSections(base, ex, want, stamp());
    expect(r.log).toHaveLength(base.length + 1);
    expect(projected(r.log).sections).toEqual(want);
  });

  it("a single ▲/▼ swap appends ONE order edit (neighbors keep their keys)", () => {
    const base = reconcileSections([], ex, [sec("a", "A"), sec("b", "B"), sec("c", "C")], stamp()).log;
    const want = [sec("a", "A"), sec("c", "C"), sec("b", "B")]; // swap b/c
    const r = reconcileSections(base, ex, want, stamp());
    expect(r.log).toHaveLength(base.length + 1); // exactly one reorder append
    expect(projected(r.log).sections.map((s) => s.id)).toEqual(["a", "c", "b"]);
  });

  it("an insertion between neighbors mints a between-key without touching them", () => {
    const base = reconcileSections([], ex, [sec("a", "A"), sec("b", "B")], stamp()).log;
    const r = reconcileSections(base, ex, [sec("a", "A"), sec("m", "Mid"), sec("b", "B")], stamp());
    expect(r.log).toHaveLength(base.length + 1); // just the new v1 root
    expect(projected(r.log).sections.map((s) => s.id)).toEqual(["a", "m", "b"]);
  });

  it("a removal appends a tombstone: the key leaves the working set and enters `tombstoned`", () => {
    const base = reconcileSections([], ex, [sec("a", "A"), sec("b", "B")], stamp()).log;
    const r = reconcileSections(base, ex, [sec("a", "A")], stamp());
    const ws = projected(r.log);
    expect(ws.sections.map((s) => s.id)).toEqual(["a"]);
    expect([...ws.tombstoned]).toEqual([sectionKey(ex, "b")]);
  });

  it("re-adding a tombstoned id UN-deletes losslessly (content restored from the carried tombstone)", () => {
    const seeded = reconcileSections([], ex, [sec("a", "A"), sec("b", "Beta", "o2", { prose: "kept" })], stamp()).log;
    const afterDelete = reconcileSections(seeded, ex, [sec("a", "A")], stamp()).log;
    // The UI's un-delete shape: the array shows up with the id again, content as it was.
    const r = reconcileSections(afterDelete, ex, [sec("a", "A"), sec("b", "Beta", "o2", { prose: "kept" })], stamp());
    const ws = projected(r.log);
    expect(ws.tombstoned.size).toBe(0);
    expect(ws.sections).toEqual([sec("a", "A"), sec("b", "Beta", "o2", { prose: "kept" })]);
    // One un-delete append restored it — no extra edit needed when content matches the tombstone.
    expect(r.log).toHaveLength(afterDelete.length + 1);
  });
});

/** A log whose key "a" holds a genuine conflict: two concurrent children of the same v1 root. */
function conflictedLog(): SectionLog {
  const { log, record: v1 } = appendNewSection([], { key: sectionKey(ex, "a"), order: "i", objectId: "o1", title: "A", ...stamp() });
  const child = (n: number, title: string): SectionRecord => ({
    logicalId: v1.logicalId,
    rev: mintRevId(1000 + n, () => 0.5),
    version: 2,
    parent: v1.rev,
    modifiedAt: "t",
    lastEditor: alice,
    deleted: false,
    order: v1.order,
    objectId: v1.objectId,
    title,
  });
  return [...log, child(1, "A mine"), child(2, "A theirs")];
}

describe("reconcileSections — plural-head GATE (merge contract C4)", () => {
  it("an edit to a conflicted section is REFUSED (no append) and reported in `gated`", () => {
    const log = conflictedLog();
    const ws = projected(log);
    expect(ws.conflicted).toEqual(new Set(["a"]));
    const r = reconcileSections(log, ex, [sec("a", "A renamed")], stamp());
    expect(r.changed).toBe(false);
    expect(r.log).toBe(log);
    expect(r.gated).toEqual(["a"]);
  });

  it("a delete of a conflicted section is REFUSED (no tombstone) and reported in `gated`", () => {
    const log = conflictedLog();
    const r = reconcileSections(log, ex, [], stamp());
    expect(r.changed).toBe(false);
    expect(r.gated).toEqual(["a"]);
  });

  it("non-conflicted neighbors still reconcile around a gated section", () => {
    const log = conflictedLog();
    const r = reconcileSections(log, ex, [sec("a", "A ignored-rename"), sec("b", "B new")], stamp());
    expect(r.gated).toEqual(["a"]);
    expect(r.log).toHaveLength(log.length + 1); // only b's v1 root appended
    expect(projected(r.log).sections.map((s) => s.id)).toEqual(["a", "b"]);
  });
});

describe("workingStructure — plural heads dedupe to ONE row (keyed {#each} safety)", () => {
  it("emits a single Section per conflicted key and flags it", () => {
    const ws = projected(conflictedLog());
    expect(ws.sections).toHaveLength(1);
    expect(ws.sections[0]!.id).toBe("a");
    expect(ws.conflicted).toEqual(new Set(["a"]));
  });
});

describe("catchUp — library.json and the history do not say the same", () => {
  const T = 1_700_000_000_000;
  let at = T;
  const by = () => ({ lastEditor: alice, now: ++at });
  const step = (log: SectionLog, next: Section[]) => reconcileSections(log, ex, next, by()).log;
  const A = sec("a", "Alpha", "o1", { prose: "p" }), B = sec("b", "Beta"), C = sec("c", "Gamma");
  const caught = (log: SectionLog, next: Section[]) => {
    const once = catchUp(log, ex, next, { lastEditor: alice });
    expect(catchUp(once, ex, next, { lastEditor: alice })).toBe(once);
    return once;
  };

  it("nothing is made when they agree", () => {
    const log = step([], [A, B]);
    expect(catchUp(log, ex, [A, B], { lastEditor: alice })).toBe(log);
  });
  for (const [what, next] of [["text", { ...A, prose: "p and more" }], ["title", { ...A, title: "New" }], ["item", { ...A, objectId: "o2" }], ["start", { ...A, start: "xywh=pixel:1,2,3,4" }]] as const)
    it(`${what} that no version has is the newest: the page closed before the history had it`, () => {
      const log = step([], [A, B]), made = caught(log, [next, B]);
      expect(projected(made).sections).toEqual([next, B]);
      expect(made.slice(0, log.length)).toEqual(log);
      expect(made).toHaveLength(log.length + 1);
    });
  it("words that an older version has are old: the history stands, also with another section that is new", () => {
    const log = step(step([], [A, B]), [{ ...A, prose: "newer" }, B]);
    expect(catchUp(log, ex, [A, B], { lastEditor: alice })).toBe(log);
    expect(projected(caught(log, [A, { ...B, prose: "open field" }])).sections).toEqual([{ ...A, prose: "newer" }, { ...B, prose: "open field" }]);
  });
  it("an order that was never in the history is the newest, and one that was is old", () => {
    const first = step([], [A, B, C]), log = step(first, [B, A, C]);
    expect(projected(caught(log, [C, B, A])).sections).toEqual([C, B, A]);
    expect(catchUp(log, ex, [A, B, C], { lastEditor: alice })).toBe(log);
  });
  it("a section that only one of the two has", () => {
    const log = step(step([], [A, C]), [A, B, C]);
    expect(catchUp(log, ex, [A, C], { lastEditor: alice })).toBe(log); // B came last, and library.json is from before it
    expect(projected(caught(log, [B, C])).sections).toEqual([B, C]); // A went, and the history does not know it
    expect(catchUp(log, ex, [], { lastEditor: alice })).toBe(log); // nothing says that all of them went
    const without = step(log, [A, C]);
    expect(catchUp(without, ex, [A, B, C], { lastEditor: alice })).toBe(without); // it was deleted since
    expect(projected(caught(without, [A, { ...B, prose: "new" }, C])).sections).toContainEqual({ ...B, prose: "new" });
    expect(projected(caught(step([], [A]), [A, B])).sections).toEqual([A, B]); // only some of the first pages were written
  });
  it("two versions that wait for Review both stay, and the new words go on from the one that is shown", () => {
    const root = step([], [A, B]), one = step(root, [{ ...A, prose: "one" }, B]), two = step(root, [{ ...A, prose: "two" }, B]);
    const log = [...one, ...two.filter((v) => !one.some((o) => o.rev === v.rev))], shown = projected(log).sections[0]!;
    const next = caught(log, [{ ...shown, prose: `${shown.prose} and more` }, B]);
    expect(projected(next).conflicted).toEqual(new Set(["a"]));
    expect(projected(next).sections[0]!.prose).toBe(`${shown.prose} and more`);
    expect(next).toHaveLength(log.length + 1);
  });
  it("two people with one copy make the same version", () => {
    const log = step([], [A, B]), next = [{ ...A, prose: "open" }, B], other = asExhibitId("ex2");
    const rekeyed = log.map((v) => ({ ...v, logicalId: sectionKey(other, v.logicalId.split("/")[1]!) }));
    expect(catchUp([...rekeyed].reverse(), other, next, { lastEditor: asClientId("bo") }).map((v) => v.rev).sort()).toEqual(catchUp(log, ex, next, { lastEditor: alice }).map((v) => v.rev).sort());
  });

  // The mark: the present versions that the sections were made from.
  const P = (prose: string) => ({ ...A, prose });
  const older = () => step([], [P("first"), B]);
  it.each([
    // [what, sections in library.json, the mark: of the history now / before the last edits / none / one that is not there, what counts]
    ["a sentence deleted", [P("first"), B, C], "now", [P("first"), B, C]],
    ["a sentence deleted", [P("first"), B, C], "none", [P("first, and private"), B, C]],
    ["a sentence deleted", [P("first"), B, C], "lost", [P("first"), B, C]],
    ["the browser died", [P("first"), B], "before", [P("first, and private"), B, C]],
    ["the browser died, and words that no version has", [P("open"), B], "before", [P("open"), B, C]],
    ["an emptied text", [{ ...A, prose: "" }, B, C], "now", [{ ...A, prose: "" }, B, C]],
    ["a section removed", [P("first, and private"), B], "now", [P("first, and private"), B]],
    ["a section removed", [P("first, and private"), B], "none", [P("first, and private"), B, C]],
    ["all removed", [], "now", []],
    ["all removed", [], "none", [P("first, and private"), B, C]],
    ["nothing", [P("first, and private"), B, C], "now", [P("first, and private"), B, C]],
  ] as [string, Section[], string, Section[]][])("%s: %j with the mark “%s”", (_, sections, mark, counts) => {
    const before = older(), log = [...before, ...step(step(before, [P("first, and private"), B]), [P("first, and private"), B, C]).slice(before.length)];
    const from = { now: headsNow(log), before: headsNow(before), none: undefined, lost: [...headsNow(log), mintRevId(at + 99)] }[mark];
    const once = catchUp(log, ex, sections, { lastEditor: alice, from });
    expect(projected(once).sections).toEqual(counts);
    if (mark !== "lost") expect(catchUp(once, ex, sections, { lastEditor: alice, from: headsNow(once) })).toEqual(mark === "now" ? once : expect.anything());
    expect(once.slice(0, log.length)).toEqual(log);
  });
  it("a title and an order that were put back, and an open edit of a section that waits for Review", () => {
    const first = step([], [A, B]), log = step(step(first, [{ ...A, title: "Wrong" }, B]), [B, { ...A, title: "Wrong" }]);
    expect(projected(catchUp(log, ex, [A, B], { lastEditor: alice, from: headsNow(log) })).sections).toEqual([A, B]);
    const one = step(first, [P("one"), B]), two = step(first, [P("two"), B]), waits = [...one, ...two.filter((v) => !one.some((o) => o.rev === v.rev))];
    const back = catchUp(waits, ex, [{ ...projected(waits).sections[0]!, prose: "p" }, B], { lastEditor: alice, from: headsNow(waits) });
    expect(projected(back).conflicted).toEqual(new Set(["a"]));
    expect(projected(back).sections[0]!.prose).toBe("p");
  });
});
