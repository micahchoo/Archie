import { describe, it, expect, vi } from "vitest";
import { AnnotationSession } from "./session.js";
import { AnnotationUndoManager, type Step } from "./undo.js";
import { MemoryFilesystem } from "../fs/memory.js";
import { asClientId, type LogicalId } from "../wadm/brand.js";
import type { AnnotationLog, W3CSpecificResource } from "../wadm/types.js";

// Undo and Redo append versions (ADR-0003). So most tests look at the notes and at the log, and the last part checks,
// over random sequences, that a session made from the stored log has the notes that the screen has.

const alice = asClientId("alice");
const canvas = "https://archie.demo/sample/canvas/o1";
const rect = (x: number, y: number, w: number, h: number): W3CSpecificResource => ({
  type: "SpecificResource",
  source: canvas,
  selector: { type: "FragmentSelector", value: `xywh=pixel:${x},${y},${w},${h}` },
});
const text = (value: string) => ({ type: "TextualBody" as const, value });
const bodyText = (record: { body?: unknown }): string | undefined => {
  const body = record.body as { value?: string } | undefined;
  return body?.value;
};

function fresh(opts?: ConstructorParameters<typeof AnnotationUndoManager>[1]): { session: AnnotationSession; undo: AnnotationUndoManager } {
  const session = new AnnotationSession(alice);
  return { session, undo: new AnnotationUndoManager(session, opts) };
}

const reopened = (session: AnnotationSession) => new AnnotationSession(alice, JSON.parse(JSON.stringify(session.entries)));

describe("acts on other things than notes are in the same list", () => {
  function other(name: string, done: string[]) {
    const act = { left: true, message: () => (act.left ? name : null), undo: (): void | Promise<boolean> => { done.push(name); } };
    return act;
  }
  it("Undo takes the newest act of all, and skips one that has nothing left", () => {
    const { session, undo } = fresh(), done: string[] = [];
    const texts = () => session.notes().map(bodyText);
    const id = undo.createNote({ target: canvas, body: text("one") });
    const first = other("first", done), empty = other("empty", done), last = other("last", done);
    undo.offer(first);
    undo.editNote(id, { body: text("two") }); // no mark: the act between them ends the step
    undo.offer(empty);
    undo.offer(last);
    empty.left = false;
    expect(undo.newest).toBe(last);
    void undo.undo();
    expect([done, texts(), undo.newest]).toEqual([["last"], ["two"], "notes"]);
    void undo.undo();
    expect([done, texts(), undo.newest]).toEqual([["last"], ["one"], first]);
    void undo.undo();
    undo.redo();
    expect([done, texts()]).toEqual([["last", "first"], ["two"]]);
    void undo.undo();
    void undo.undo();
    expect([texts(), undo.newest]).toEqual([[], null]);
  });

  it("says which notes Undo and Redo change next, and none for another act", () => {
    const { undo } = fresh();
    const [a, b] = [undo.createNote({ target: canvas }), undo.createNote({ target: canvas })];
    undo.mark();
    undo.editNote(b, { body: text("two") });
    expect([undo.undoes, undo.redoes]).toEqual([[b], []]);
    void undo.undo();
    expect([undo.undoes, undo.redoes]).toEqual([[a, b], [b]]);
    void undo.undo();
    expect([undo.undoes, undo.redoes]).toEqual([[], [a, b]]);
    undo.offer(other("other", []));
    expect(undo.undoes).toEqual([]);
  });

  it("one that did not work stays in its place; one with its own button goes alone", async () => {
    const { session, undo } = fresh(), done: string[] = [];
    const first = other("first", done), fails = other("fails", done);
    fails.undo = async () => false;
    undo.offer(first);
    undo.offer(fails);
    await undo.undo();
    expect(undo.newest).toBe(fails);
    undo.createNote({ target: canvas });
    await undo.undoOther(first);
    await undo.undoOther(first);
    expect([done, undo.others(), undo.newest, session.notes().length]).toEqual([["first"], [fails], "notes", 1]);
    undo.forgetOthers();
    void undo.undo();
    expect(undo.newest).toBeNull();
  });
});

describe("Undo and Redo append versions", () => {
  it("a new note: a tombstone, and the note again", () => {
    const { session, undo } = fresh();
    const id = undo.createNote({ target: canvas, body: text("one") });
    const made = session.notes()[0]!;
    undo.undo();
    expect(reopened(session).notes()).toEqual([]);
    expect(session.entries).toMatchObject([made, { logicalId: id, deleted: true, parent: made.rev, version: 2 }]);
    undo.redo();
    const { rev: _, version, parent: __, ...again } = reopened(session).notes()[0]!;
    expect(version).toBe(3);
    expect(made).toMatchObject(again); // with its editor and its time
  });

  it("an edit: the text of before, as the child of the edit", () => {
    const { session, undo } = fresh();
    const id = undo.createNote({ target: canvas, body: text("one") });
    undo.mark();
    undo.editNote(id, { body: text("two") });
    const edit = session.notes()[0]!;
    undo.undo();
    expect(reopened(session).notes()).toMatchObject([{ body: text("one"), parent: edit.rev, version: 3 }]);
    undo.redo();
    expect(reopened(session).notes()).toMatchObject([{ body: text("two"), version: 4, modifiedAt: edit.modifiedAt }]);
  });

  it("a delete: the note again, and the tombstone stays in the log", () => {
    const { session, undo } = fresh();
    const id = undo.createNote({ target: canvas, body: text("one"), section: "s1" });
    undo.mark();
    undo.deleteNote(id);
    const tombstone = session.entries.at(-1)!;
    undo.undo();
    expect(reopened(session).notes()).toMatchObject([{ body: text("one"), section: "s1", parent: tombstone.rev }]);
    undo.redo();
    expect(reopened(session).notes()).toEqual([]);
    expect(session.entries.at(-1)).toMatchObject({ deleted: true, modifiedAt: tombstone.modifiedAt });
  });

  it("the notes on the screen are the session's own array", () => {
    const { session, undo } = fresh();
    undo.createNote({ target: canvas });
    undo.undo();
    undo.redo();
    expect(undo.notes()).toBe(session.notes());
  });

  it("is saved with the edits, in the pages that changed", async () => {
    const dir = await new MemoryFilesystem().root();
    const { session, undo } = fresh();
    const id = undo.createNote({ target: canvas, body: text("one") });
    undo.mark();
    undo.editNote(id, { body: text("two") });
    await session.save(dir);
    undo.undo();
    await session.save(dir);
    expect((await AnnotationSession.load(dir, alice)).notes()).toEqual(undo.notes());
    expect(bodyText(undo.notes()[0]!)).toBe("one");
  });
});

describe("AnnotationUndoManager — marks", () => {
  it("undo reverses one marked block at a time", () => {
    const { undo } = fresh();
    undo.mark();
    const a = undo.createNote({ target: rect(0, 0, 10, 10), body: text("A") });
    undo.mark();
    undo.createNote({ target: rect(20, 20, 10, 10), body: text("B") });
    undo.createNote({ target: rect(40, 40, 10, 10), body: text("C") });

    undo.undo(); // the whole "two" block — B and C together, because no mark separates them
    expect(undo.notes().map((n) => n.logicalId)).toEqual([a]);

    undo.undo();
    expect(undo.notes()).toHaveLength(0);
  });
});

describe("AnnotationUndoManager — the log is append-only", () => {
  it("every version survives undo and redo (ADR-0003 immutability pin)", () => {
    const { session, undo } = fresh();
    const id = undo.createNote({ target: rect(0, 0, 10, 10), body: text("v1") });
    undo.mark();
    undo.editNote(id, { body: text("v2") });
    undo.mark();
    undo.editNote(id, { body: text("v3") });
    const afterAuthoring = [...session.entries];
    expect(afterAuthoring).toHaveLength(3);

    undo.undo();
    expect(bodyText(undo.notes()[0]!)).toBe("v2");
    undo.undo();
    expect(bodyText(undo.notes()[0]!)).toBe("v1");
    undo.redo();
    expect(bodyText(undo.notes()[0]!)).toBe("v2");

    expect(session.entries.slice(0, 3)).toEqual(afterAuthoring);
    expect(session.entries.map((r) => bodyText(r))).toEqual(["v1", "v2", "v3", "v2", "v1", "v2"]);
  });

  it("an undone note stays deleted when a colleague's notes come in", () => {
    const { session, undo } = fresh();
    undo.createNote({ target: canvas, body: text("mine, undone") });
    undo.undo();
    const bob = new AnnotationSession(asClientId("bob"));
    bob.createNote({ target: canvas, body: text("theirs") });
    session.importChanges(bob.entries);
    undo.resyncLog();
    expect(undo.notes().map((n) => bodyText(n))).toEqual(["theirs"]);
  });
});

/** A real conflict: bob forks alice's log at `base` (BEFORE alice's own edit) and edits the same
 *  note; importing the fork unions SIBLING revs — plural heads, the state the conflict card
 *  resolves. Alice must have edited after `base` was taken, or the union is a fast-forward. */
function importBobEdit(session: AnnotationSession, undo: AnnotationUndoManager, base: AnnotationLog, id: LogicalId): void {
  const bob = new AnnotationSession(asClientId("bob"), base);
  bob.editNote(id, { body: text("bob") });
  session.importChanges(bob.entries);
  undo.resyncLog(); // the merge bypasses the manager by design — re-baseline the tripwire
}

describe("AnnotationUndoManager — composite gestures (feasibility rec 2)", () => {
  it("a drag of many edits between one mark pair is ONE undo step", () => {
    const { session, undo } = fresh();
    const id = undo.createNote({ target: rect(0, 0, 10, 10) });
    undo.mark();
    for (let i = 0; i < 10; i++) undo.editNote(id, { body: text(`v${i}`) });
    undo.mark();

    undo.undo(); // the whole block — not ten fragments
    expect(undo.notes()[0]!.body).toBeUndefined(); // back to the created state
    expect(session.entries).toHaveLength(12); // the ten edits stay in the log, and the Undo is one version
    undo.redo();
    expect(bodyText(undo.notes()[0]!)).toBe("v9");
  });

  it("mark() with nothing pending is a no-op — an empty gesture cannot fragment history", () => {
    const { undo } = fresh();
    const a = undo.createNote({ target: rect(0, 0, 10, 10), body: text("A") });
    undo.mark();
    undo.mark(); // empty gesture re-arms
    undo.mark(); // and again — still one boundary, not three
    undo.createNote({ target: rect(20, 20, 10, 10), body: text("B") });

    undo.undo(); // B's block alone
    expect(undo.notes().map((n) => n.logicalId)).toEqual([a]);
  });
});

describe("AnnotationUndoManager — the ring cap (feasibility rec 1)", () => {
  it("undo depth is capped at `limit` blocks; oldest drop first; the log never shrinks", () => {
    const { session, undo } = fresh({ limit: 2 });
    for (let i = 0; i < 3; i++) {
      undo.createNote({ target: rect(i * 20, 0, 10, 10), body: text(`n${i}`) });
      undo.mark();
    }
    expect(undo.notes()).toHaveLength(3);

    undo.undo();
    expect(undo.notes()).toHaveLength(2);
    undo.undo();
    expect(undo.notes()).toHaveLength(1); // depth 2 held — two full blocks
    undo.undo();
    expect(undo.notes()).toHaveLength(1); // n0's block was trimmed — depth lost, not corrupted
    expect(undo.canUndo).toBe(false);
    expect(session.entries).toHaveLength(5); // three notes, and the two that were undone
  });
});

describe("Undo while a colleague's text is there", () => {
  /** Alice has "mine", Bob has "bob", both from "v1". */
  function conflict() {
    const { session, undo } = fresh();
    const id = undo.createNote({ target: canvas, body: text("v1") });
    const base = session.entries;
    undo.mark();
    undo.editNote(id, { body: text("mine") });
    undo.mark();
    importBobEdit(session, undo, base, id);
    const sides = () => reopened(session).conflictHeads(id).map((h) => (h.deleted ? "deleted" : bodyText(h))).sort();
    return { session, undo, id, sides };
  }

  it("Undo of a settled conflict lets both versions compete again, and Redo settles it as before", () => {
    const { session, undo, id, sides } = conflict();
    const before = session.conflictHeads(id).map(({ lastEditor, modifiedAt }) => ({ lastEditor, modifiedAt }));
    undo.resolveNote(id, { body: text("both of them") });
    const settled = session.notes()[0]!;
    undo.undo();
    expect(sides()).toEqual(["bob", "mine"]);
    expect(session.conflicts()).toEqual([id]);
    expect(session.conflictHeads(id)).toMatchObject(before);
    undo.redo();
    expect(sides()).toEqual(["both of them"]);
    expect(session.notes()[0]).toMatchObject({ modifiedAt: settled.modifiedAt, mergeParents: [expect.any(String)] });
    expect(session.conflicts()).toEqual([]);
    undo.undo();
    expect(sides()).toEqual(["bob", "mine"]);
  });

  it("a colleague who has the settled version gets the conflict again too", () => {
    const { session, undo, id } = conflict();
    undo.resolveNote(id, { body: text("both of them") });
    const bob = new AnnotationSession(asClientId("bob"), session.entries);
    undo.undo();
    expect(bob.importChanges(session.entries)).toEqual([id]);
  });

  it("a tag that was given after the choice goes to both versions", () => {
    const { undo, id, session } = conflict();
    undo.resolveNote(id, { body: text("both of them") });
    undo.aside(() => undo.editNote(id, { emphasis: "strong" }));
    undo.undo();
    expect(session.conflictHeads(id).map((h) => h.emphasis)).toEqual(["strong", "strong"]);
  });

  it("of a deletion and a text, the deletion competes again", () => {
    const { session, undo } = fresh();
    const id = undo.createNote({ target: canvas, body: text("v1") });
    const base = session.entries;
    undo.mark();
    undo.deleteNote(id);
    undo.mark();
    importBobEdit(session, undo, base, id);
    undo.resolveNote(id, { body: text("kept") });
    undo.undo();
    expect(session.conflictHeads(id).map((h) => h.deleted).sort()).toEqual([false, true]);
  });

  it("an older Undo takes back this side of an open conflict only", () => {
    const { undo, sides } = conflict();
    undo.undo();
    expect(sides()).toEqual(["bob", "v1"]);
    undo.redo();
    expect(sides()).toEqual(["bob", "mine"]);
    undo.undo();
    undo.undo(); // the note itself
    expect(sides()).toEqual(["bob", "deleted"]);
  });

  it("goes on past a conflict that it opened again, and all the way back", () => {
    const { undo, id, sides } = conflict();
    undo.resolveNote(id, { body: text("both of them") });
    undo.undo();
    undo.undo();
    expect(sides()).toEqual(["bob", "v1"]);
    undo.redo();
    undo.redo();
    expect(sides()).toEqual(["both of them"]);
  });

  it("a colleague's later edit of the settled note is not lost", () => {
    const { session, undo, id, sides } = conflict();
    undo.resolveNote(id, { body: text("both of them") });
    undo.mark();
    const bob = new AnnotationSession(asClientId("bob"), session.entries);
    bob.editNote(id, { body: text("bob again") });
    session.importChanges(bob.entries);
    undo.resyncLog();
    undo.undo();
    expect(sides()).toEqual(["bob again"]); // there is no choice left to take back
  });

  it("Redo does not settle a conflict that has one version more by now", () => {
    const { session, undo, id, sides } = conflict();
    const base = session.entries.slice(0, 1);
    undo.resolveNote(id, { body: text("both of them") });
    undo.undo();
    const cem = new AnnotationSession(asClientId("cem"), base);
    cem.editNote(id, { body: text("cem") });
    session.importChanges(cem.entries);
    undo.resyncLog();
    undo.redo();
    expect(sides()).toEqual(["bob", "cem", "mine"]);
  });

  it("the Undo of a new note does not delete what a colleague wrote in it", () => {
    const { session, undo } = fresh();
    const id = undo.createNote({ target: canvas, body: text("v1") });
    importBobEdit(session, undo, session.entries, id);
    undo.mark();
    undo.aside(() => undo.editNote(id, { emphasis: "strong" })); // his text, but not his version any more
    undo.undo();
    expect(session.notes()).toMatchObject([{ body: text("bob"), emphasis: "strong" }]);
  });

  it("resolveNote refuses a note that is not conflicted (session.resolve's own contract)", () => {
    const { undo } = fresh();
    const id = undo.createNote({ target: rect(0, 0, 10, 10), body: text("v1") });
    expect(() => undo.resolveNote(id, {})).toThrow(/no conflict/);
  });
});

describe("AnnotationUndoManager — the bypass tripwire (a missed call site must not fail silently)", () => {
  it("a mutation that skips the manager is reported loudly on the next projection read", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { session, undo } = fresh();
    undo.notes(); // baseline
    session.createNote({ target: rect(50, 50, 10, 10), body: text("bypass") }); // NOT through the manager
    undo.notes(); // the observation
    expect(err).toHaveBeenCalledTimes(1);
    expect(err.mock.calls[0]?.[0]).toMatch(/did not go through this manager/);
    err.mockRestore();
  });

  it("resyncLog clears the report after a legitimate importChanges", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { session, undo } = fresh();
    undo.notes();
    const colleague = new AnnotationSession(asClientId("bob"));
    colleague.createNote({ target: rect(50, 50, 10, 10), body: text("theirs") });
    session.importChanges(colleague.entries);
    undo.resyncLog();
    undo.notes();
    expect(err).not.toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("any sequence of acts", () => {
  // UNDO_SEQUENCES=100000 for the long run.
  const SEQUENCES = Number(process.env["UNDO_SEQUENCES"]) || 400;
  const random = (seed: number) => () => { // mulberry32
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const content = (session: AnnotationSession) => {
    const { notes, open } = { notes: session.notes(), open: session.conflicts().flatMap((id) => session.conflictHeads(id)) };
    const plain = ({ rev: _, version: __, parent: ___, mergeParents: ____, ...note }: (typeof notes)[number]) => JSON.stringify(note, Object.keys(note).sort());
    return [...notes.map((n) => JSON.stringify(plain(n))), "—", ...open.map(plain)].sort();
  };

  it("stores what the screen shows, keeps the log and every colleague's version, and Redo is the way back", () => {
    let now = Date.parse("2026-01-01");
    const clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 1));
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (let seed = 1; seed <= SEQUENCES; seed++) {
        const next = random(seed), pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]!;
        const { session, undo } = fresh();
        const bob = new AnnotationSession(asClientId("bob"));
        const asides: { step: Step; id: LogicalId; tag?: string }[] = [];
        let known = 0; // the length of the log after the last Undo
        const acts: string[] = [];
        let serial = 0, outside = false;
        const start = content(session);
        const note = () => pick(session.notes().filter((n) => session.conflictHeads(n.logicalId).length === 1).map((n) => n.logicalId));
        const partsOf = (id: LogicalId, note = session.notes().find((n) => n.logicalId === id)) => [note?.body ?? []].flat() as { value: string; purpose?: string }[];
        const withTag = (id: LogicalId, value: string) => ({ body: [...partsOf(id), { ...text(value), purpose: "tagging" as const }] as never });
        const change = () => pick([
          () => ({ body: [{ ...text(`t${++serial}`), purpose: "commenting" as const }, ...partsOf(at!).filter((p) => p.purpose === "tagging")] as never }),
          () => withTag(at!, `#${++serial}`),
          () => ({ reading: pick(["cipher", "hoax", null]) }),
          () => ({ emphasis: pick(["strong", "muted", null] as const) }),
          () => ({ target: rect(++serial, 0, 5, 5) }),
        ])();
        let at: LogicalId | undefined;
        for (let step = 0; step < 14; step++) {
          const act = pick(["create", "create", "edit", "edit", "edit", "delete", "aside", "aside delete", "aside undo", "bob", "resolve", "undo", "undo", "undo", "redo", "redo"]);
          acts.push(act);
          const log = session.entries;
          at = note();
          if (!act.includes("undo") && act !== "redo") undo.mark();
          if (act === "create") undo.createNote({ target: canvas, body: text(`n${++serial}`) });
          else if (act === "edit" && at) { undo.editNote(at, change()); if (next() < 0.3) undo.editNote(at, change()); }
          else if (act === "delete" && at) undo.deleteNote(at);
          else if (act === "aside" && at) { const id = at, tag = `aside${++serial}`; asides.push({ step: undo.aside(() => undo.editNote(id, withTag(id, tag))), id, tag }); outside = true; }
          else if (act === "aside delete" && at) { const id = at; asides.push({ step: undo.aside(() => undo.deleteNote(id)), id }); outside = true; }
          else if (act === "aside undo" && asides.length > 0) undo.takeBack(asides.splice(Math.floor(next() * asides.length), 1)[0]!.step);
          else if (act === "bob") {
            if (next() < 0.5) bob.importChanges(session.entries); // else he works on an older copy
            const his = bob.notes().filter((n) => bob.conflictHeads(n.logicalId).length === 1);
            if (his.length > 0) { const id = pick(his).logicalId; if (next() < 0.2) bob.deleteNote(id); else bob.editNote(id, { body: text(`bob${++serial}`) }); }
            session.importChanges(bob.entries);
            undo.resyncLog();
            outside = true;
          } else if (act === "resolve" && session.conflicts().length > 0) undo.resolveNote(pick(session.conflicts()), next() < 0.5 ? {} : { body: text(`r${++serial}`) });
          else if (act === "undo" || act === "redo") {
            // What Bob has in an open conflict stays, unless Redo settles that same conflict again.
            const isNew = new Set(session.entries.slice(act === "undo" ? 0 : known).map((r) => r.rev));
            const before = content(session), competing = session.conflicts().flatMap((id) => session.conflictHeads(id)).filter((h) => h.lastEditor === "bob" && isNew.has(h.rev));
            const texts = () => new Set(session.notes().flatMap((n) => partsOf(n.logicalId, n).map((p) => p.value).filter((v) => v.startsWith("bob"))));
            const could = undo.canUndo, his = texts();
            undo[act]();
            known = session.entries.length;
            if (act === "undo") expect([...texts()], `seed ${seed}: ${acts}`).toEqual(expect.arrayContaining([...his])); // Undo never takes his text away
            for (const h of competing) expect(session.conflictHeads(h.logicalId).map((x) => bodyText({ body: [x.body].flat()[0] })), `seed ${seed}: ${acts}`).toContain(bodyText({ body: [h.body].flat()[0] }));
            if (act === "undo" && could && undo.canRedo && next() < 0.5) {
              const after = content(session);
              if (JSON.stringify(after) !== JSON.stringify(before)) {
                undo.redo();
                expect(content(session), `redo, seed ${seed}: ${acts}`).toEqual(before);
              }
            }
          }
          // A tag that was given beside the history stays until its own Undo. A conflict, or Bob, can take it away.
          for (const { id, tag } of asides) {
            const all = session.entries.filter((r) => r.logicalId === id);
            if (!tag || all.some((r) => r.lastEditor === "bob" || r.mergeParents) || !session.notes().some((n) => n.logicalId === id)) continue;
            expect(partsOf(id).map((p) => p.value), `seed ${seed}: ${acts}`).toContain(tag);
          }
          const stored = reopened(session);
          expect(stored.notes(), `seed ${seed}: ${acts}`).toEqual(undo.notes());
          expect(stored.conflicts(), `seed ${seed}: ${acts}`).toEqual(session.conflicts());
          expect(session.entries.slice(0, log.length).every((r, i) => r === log[i]), `seed ${seed}: ${acts}`).toBe(true);
        }
        if (!outside) {
          while (undo.canUndo) undo.undo();
          expect(content(session), `all the way back, seed ${seed}: ${acts}`).toEqual(start);
        }
      }
      expect(report).not.toHaveBeenCalled(); // every change was counted
    } finally { clock.mockRestore(); report.mockRestore(); }
  }, 3_600_000);

  it("does an act on something else again in its turn, if the act can do that", () => {
    const { undo } = fresh();
    const now = new Set<string>(), act = (name: string) => {
      now.add(name);
      undo.offer({ message: () => (now.has(name) ? name : null), undo: () => { now.delete(name); }, redo: () => { now.add(name); } });
    };
    act("one");
    const id = undo.createNote({ target: canvas });
    act("two");
    undo.undo(); undo.undo(); undo.undo();
    expect([undo.newest, undo.notes().length, now.size]).toEqual([null, 0, 0]);
    expect((undo.redo() as { message(): string }).message()).toBe("one");
    expect(undo.redo()).toBe("notes");
    expect(undo.newestUndone).toMatchObject({ message: expect.any(Function) });
    undo.redo();
    expect([undo.newestUndone, undo.notes()[0]!.logicalId, [...now]]).toEqual([null, id, ["one", "two"]]);
    undo.undo();
    act("three"); // a new act ends what could be done again
    expect(undo.newestUndone).toBeNull();
  });
});
