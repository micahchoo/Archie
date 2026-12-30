// UndoWire tests (Archie-9da0) — headless. The manager's own semantics are pinned in
// packages/render-core/src/session/undo.test.ts; what is proven HERE is the studio seam: routing,
// notify pulses, the importChanges re-baseline, session-following (history never crosses an
// exhibit switch), and the ⌘Z / ⇧⌘Z matcher vocabulary.
import { describe, it, expect, vi } from "vitest";
import { AnnotationSession, asClientId, commentAs, type AnnotationLog } from "@render/core";
import { createUndoWire } from "./undo-wire.js";
import { matches } from "./shortcuts.js";

const alice = asClientId("alice");
const rect = { type: "SpecificResource" as const, source: "https://x.test/c", selector: { type: "FragmentSelector" as const, value: "xywh=pixel:0,0,10,10" } };

const ev = (key: string, mod: Partial<KeyboardEvent> = {}): KeyboardEvent =>
  ({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mod }) as KeyboardEvent;

describe("createUndoWire — routing", () => {
  it("every routed mutation pulses notify once and lands in the log exactly as before", () => {
    const session = new AnnotationSession(alice);
    const notify = vi.fn();
    const wire = createUndoWire(() => session, notify);

    const id = wire.createNote({ target: rect });
    wire.editNote(id, { body: [{ type: "TextualBody", value: "v2", purpose: "commenting" }] });
    wire.deleteNote(id);

    expect(notify).toHaveBeenCalledTimes(3); // one pulse per routed mutation
    expect(session.entries).toHaveLength(3); // v1 + edit + tombstone — the log is unchanged
    // Each user act is independently reversible, even when create+delete net to empty.
    expect(wire.canUndo).toBe(true);
    expect(wire.notes()).toHaveLength(0);
  });

  it("routed mutations form undoable blocks without caller marks", () => {
    const session = new AnnotationSession(alice);
    const notify = vi.fn();
    const wire = createUndoWire(() => session, notify);
    const id = wire.createNote({ target: rect });
    wire.editNote(id, { body: [{ type: "TextualBody", value: "v2", purpose: "commenting" }] });
    expect(wire.canUndo).toBe(true);

    notify.mockClear();
    wire.undo(); // the edit block
    expect(notify).toHaveBeenCalledTimes(1);
    expect(wire.notes()[0]!.body).toBeUndefined(); // back to the created state
    expect(session.notes()).toEqual(wire.notes()); // and stored
    expect(session.entries).toHaveLength(3); // v1 and v2 are both still in the log
  });

  it("undo and redo pulse notify once and are in the log", () => {
    const session = new AnnotationSession(alice);
    const notify = vi.fn();
    const wire = createUndoWire(() => session, notify);
    const id = wire.createNote({ target: rect });

    notify.mockClear();
    wire.undo();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(wire.notes()).toHaveLength(0);
    expect(session.entries.map((r) => r.deleted)).toEqual([false, true]);

    wire.redo();
    expect(wire.notes().map((n) => n.logicalId)).toEqual([id]);
  });

  it("the wire FOLLOWS the session: a replaced session starts with EMPTY history", () => {
    // The exhibit-session store swaps `sess.session` on every open — the wire must swap its manager
    // with it, or an Undo in exhibit B would take back a change of exhibit A.
    let session = new AnnotationSession(alice);
    const wire = createUndoWire(() => session, () => {});
    wire.createNote({ target: rect });
    expect(wire.canUndo).toBe(true);

    session = new AnnotationSession(alice); // the exhibit switch
    expect(wire.canUndo).toBe(false); // fresh manager — nothing to undo
    expect(wire.notes()).toHaveLength(0);
    expect(wire.conflicts()).toEqual([]);
    expect(wire.conflictHeads("nope" as never)).toEqual([]);
  });
});

describe("createUndoWire — notes a new exhibit starts with", () => {
  it("are live and in the log, but undo stops at them", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const session = new AnnotationSession(alice);
    const notify = vi.fn();
    const wire = createUndoWire(() => session, notify);
    wire.notes(); // the editor has already read the empty exhibit

    wire.startWith([{ target: rect }, { target: rect }]);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(session.entries).toHaveLength(2);
    expect(wire.canUndo).toBe(false);
    wire.undo();
    expect(wire.notes()).toHaveLength(2);

    wire.createNote({ target: rect });
    wire.undo();
    expect(wire.notes()).toHaveLength(2);
    expect(wire.canUndo).toBe(false);
    expect(err).not.toHaveBeenCalled(); // not reported as a mutation that skipped the wire
    err.mockRestore();
  });
});

describe("createUndoWire — the importChanges re-baseline", () => {
  it("a colleague's merge does NOT trip the bypass report", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const session = new AnnotationSession(alice);
    const notify = vi.fn();
    const wire = createUndoWire(() => session, notify);
    wire.notes(); // baseline the tripwire

    const colleague = new AnnotationSession(asClientId("bob"));
    colleague.createNote({ target: rect, body: [{ type: "TextualBody", value: "theirs", purpose: "commenting" }] });
    wire.importChanges(colleague.entries as AnnotationLog);

    wire.notes();
    expect(err).not.toHaveBeenCalled(); // the ONE legit bypass was re-baselined by the wire
    err.mockRestore();
  });

  it("a raw session mutation that skips the wire still trips the report (loud, not silent)", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const session = new AnnotationSession(alice);
    const wire = createUndoWire(() => session, () => {});
    wire.notes();
    session.createNote({ target: rect }); // bypass
    wire.notes();
    expect(err).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });
});

describe("⌘Z / ⇧⌘Z matcher vocabulary (registry rows in shortcuts.ts)", () => {
  it("⌘Z fires on meta+z and ctrl+z, without shift", () => {
    expect(matches(ev("z", { metaKey: true }), "⌘Z")).toBe(true);
    expect(matches(ev("z", { ctrlKey: true }), "⌘Z")).toBe(true);
    expect(matches(ev("z"), "⌘Z")).toBe(false); // bare z is not undo
    expect(matches(ev("s", { metaKey: true }), "⌘Z")).toBe(false);
  });

  it("⇧⌘Z takes the shift modifier — and ⌘Z must not fire on it", () => {
    expect(matches(ev("z", { metaKey: true, shiftKey: true }), "⇧⌘Z")).toBe(true);
    expect(matches(ev("z", { ctrlKey: true, shiftKey: true }), "⇧⌘Z")).toBe(true);
    expect(matches(ev("z", { metaKey: true, shiftKey: true }), "⌘Z")).toBe(false); // shift = redo, not undo
    expect(matches(ev("z", { metaKey: true }), "⇧⌘Z")).toBe(false);
  });
});


describe("a reading that is removed", () => {
  const sceptic = { id: "sceptic", name: "Sceptic" };
  const text = (value: string) => [{ type: "TextualBody" as const, value, purpose: "commenting" as const }];
  /** Two notes in Sceptic and one general note, in an exhibit whose readings the test can change. */
  function withSceptic() {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const session = new AnnotationSession(alice);
    let readings = [sceptic];
    const wire = createUndoWire(() => session, () => {}, () => readings);
    const a = wire.createNote({ target: rect, reading: "sceptic" });
    const b = wire.createNote({ target: rect, reading: "sceptic" });
    const general = wire.createNote({ target: rect });
    return { session, wire, a, b, general, err, setReadings: (next: typeof readings) => { readings = next; } };
  }

  it("moves its notes to general notes in the saved log, and back again with the reading", () => {
    const { session, wire, a, b, err, setReadings } = withSceptic();
    const moved = wire.clearReading("sceptic");
    setReadings([]);
    expect([...moved.ids].sort()).toEqual([a, b].sort());
    expect(session.notes().map((n) => n.reading)).toEqual([undefined, undefined, undefined]);

    setReadings([sceptic]);
    moved.undo();
    expect(session.notes().filter((n) => n.reading === "sceptic").map((n) => n.logicalId).sort()).toEqual([a, b].sort());
    wire.notes();
    expect(err).not.toHaveBeenCalled(); // the move is not reported as a mutation that skipped the wire
    err.mockRestore();
  });

  it("note undo does not bring the removed reading back, in the list or in what is saved", () => {
    const { session, wire, a, err, setReadings } = withSceptic();
    wire.editNote(a, { body: text("second") });
    wire.clearReading("sceptic");
    setReadings([]);

    wire.undo(); // the text edit: the older version named Sceptic
    const older = wire.notes().find((n) => n.logicalId === a)!;
    expect(older.body).toBeUndefined();
    expect(older.reading).toBeUndefined();
    expect(JSON.stringify(wire.workingAnnotations())).not.toContain("sceptic");

    wire.editNote(a, { body: text("third") });
    expect(session.notes().find((n) => n.logicalId === a)!.reading).toBeUndefined();
    err.mockRestore();
  });

  it("a new note cannot be saved in a reading that is gone", () => {
    const { session, wire, err, setReadings } = withSceptic();
    setReadings([]);
    const id = wire.createNote({ target: rect, reading: "sceptic" });
    expect(session.notes().find((n) => n.logicalId === id)!.reading).toBeUndefined();
    err.mockRestore();
  });
});

describe("production action grouping", () => {
  it("groups a synchronous bulk import as one action", () => {
    const session = new AnnotationSession(alice);
    const wire = createUndoWire(() => session, () => {});
    const first = wire.createNote({ target: rect });
    wire.batch(() => { wire.createNote({ target: rect }); wire.createNote({ target: rect }); });
    wire.undo();
    expect(wire.notes().map(n => n.logicalId)).toEqual([first]);
  });

  it("groups a text burst but starts a new action after a pause", () => {
    vi.useFakeTimers();
    try {
      const session = new AnnotationSession(alice);
      const wire = createUndoWire(() => session, () => {});
      const id = wire.createNote({ target: rect });
      wire.editNote(id, { body: [{ type: "TextualBody", value: "h" }] });
      vi.advanceTimersByTime(100);
      wire.editNote(id, { body: [{ type: "TextualBody", value: "hi" }] });
      vi.advanceTimersByTime(1000);
      wire.editNote(id, { body: [{ type: "TextualBody", value: "hi there" }] });
      wire.undo();
      expect(wire.notes()[0]!.body).toEqual([{ type: "TextualBody", value: "hi" }]);
      wire.undo();
      expect(wire.notes()[0]!.body).toBeUndefined();
    } finally { vi.useRealTimers(); }
  });
});

 it("redo preserves separate action stops for the next undo", () => {
   const session = new AnnotationSession(alice);
   const wire = createUndoWire(() => session, () => {});
   const first = wire.createNote({ target: rect });
   wire.createNote({ target: rect });
   wire.undo(); wire.undo(); wire.redo(); wire.redo(); wire.undo();
   expect(wire.notes().map(n => n.logicalId)).toEqual([first]);
 });

describe("removeNotes — the notes of an item that goes", () => {
  it("comes back in the log with its text, editor and time, and leaves the note history alone", () => {
    const mine = { type: "TextualBody" as const, value: "by Bea", purpose: "commenting" as const };
    const bea = new AnnotationSession(asClientId("bea"));
    const id = bea.createNote({ target: rect, body: [mine], reading: "r1" });
    const was = bea.notes()[0]!;
    const session = new AnnotationSession(alice, bea.entries);
    const wire = createUndoWire(() => session, vi.fn());

    const bringBack = wire.removeNotes([id]);
    expect(session.notes()).toHaveLength(0);
    expect(wire.canUndo).toBe(false); // the item's own Undo owns this act

    bringBack();
    const { rev, version, parent, ...now } = session.notes()[0]!;
    const { rev: _r, version: _v, parent: _p, ...before } = was;
    expect(now).toEqual(before);
    expect(version).toBe(3);
    expect(session.entries.find((r) => r.rev === parent)!.deleted).toBe(true);
    expect(rev).not.toBe(was.rev);
    bringBack(); // twice changes nothing
    expect(session.entries).toHaveLength(3);
  });

  it("leaves a note alone that an Undo took away, and Redo brings it back", () => {
    const session = new AnnotationSession(alice);
    const wire = createUndoWire(() => session, vi.fn());
    const id = wire.createNote({ target: rect });
    wire.undo();
    const bringBack = wire.removeNotes([id]);
    bringBack();
    expect(wire.notes()).toHaveLength(0);
    wire.redo();
    expect(wire.notes()).toHaveLength(1);
  });
});

describe("an act beside the note history", () => {
  const cipher = { id: "cipher", name: "Cipher" }, hoax = { id: "hoax", name: "Hoax" };
  const comment = (value: string) => ({ type: "TextualBody" as const, value, purpose: "commenting" as const });
  const tag = (value: string) => ({ type: "TextualBody" as const, value, purpose: "tagging" as const });
  function setUp() {
    let editor = "alice", readings = [cipher, hoax];
    const session = new AnnotationSession(() => asClientId(editor));
    const wire = createUndoWire(() => session, () => {}, () => readings);
    const x = wire.createNote({ target: rect, body: [comment("one")], reading: "cipher" });
    const y = wire.createNote({ target: rect, body: [comment("other")] });
    return {
      session, wire, x, y,
      shown: () => wire.notes().find((n) => n.logicalId === x)!, stored: () => session.notes().find((n) => n.logicalId === x)!,
      addTag: () => wire.changeNotes([x], (r) => ({ body: [...(r.body as any[]), tag("boat")] })),
      as: (who: string) => { editor = who; }, setReadings: (next: typeof readings) => { readings = next; },
    };
  }

  it("⌘Z over an older edit keeps the tag, and the next edit stores it", () => {
    const { wire, x, y, shown, stored, addTag } = setUp();
    wire.editNote(x, { body: [comment("two")] });
    addTag();
    wire.editNote(y, { body: [comment("other, edited")] });
    wire.undo();
    wire.undo();
    expect(shown().body).toEqual([comment("one"), tag("boat")]);
    wire.redo();
    expect(shown().body).toEqual([comment("two"), tag("boat")]);
    wire.undo();
    wire.editNote(x, { emphasis: "strong" });
    expect(stored()).toMatchObject({ body: [comment("one"), tag("boat")], emphasis: "strong" });
  });

  it("⌘Z over an older edit keeps the reading that the note was moved to", () => {
    const { wire, x, shown, stored } = setUp();
    wire.editNote(x, { body: [comment("two")] });
    wire.changeNotes([x], () => ({ reading: "hoax" }));
    wire.undo();
    expect(shown()).toMatchObject({ body: [comment("one")], reading: "hoax" });
    wire.editNote(x, { emphasis: "strong" });
    expect(stored().reading).toBe("hoax");
  });

  it("⌘Z over an older edit does not bring back a note that was deleted beside it", () => {
    const { wire, x, shown } = setUp();
    wire.editNote(x, { body: [comment("two")] });
    const bringBack = wire.removeNotes([x]);
    wire.undo();
    expect(shown()).toBeUndefined();
    bringBack();
    expect(shown().body).toEqual([comment("two")]);
  });

  it("its Undo keeps the editor and the time, as the Undo of a delete does", () => {
    const { wire, x, stored, addTag, as } = setUp();
    const { modifiedAt, lastEditor } = stored();
    as("bea");
    const act = addTag();
    expect(stored().lastEditor).toBe(lastEditor); // a tag is no writing
    act.undo();
    expect(stored()).toMatchObject({ body: [comment("one")], modifiedAt, lastEditor });
    // After a later edit they are of that edit.
    const again = addTag();
    as("cem");
    wire.editNote(x, { target: { ...rect, selector: { ...rect.selector, value: "xywh=pixel:5,5,10,10" } } });
    again.undo();
    expect(stored()).toMatchObject({ body: [comment("one")], lastEditor: "cem" });
    expect(again.isLeft()).toBe(false);
  });

  it.each(["move", "delete"])("the Undo of a %s stores no reading that was removed in the meantime", (kind) => {
    const { wire, x, stored, setReadings } = setUp();
    const undo = kind === "move" ? wire.changeNotes([x], () => ({ reading: "hoax" })).undo : wire.removeNotes([x]);
    wire.clearReading("cipher");
    setReadings([hoax]);
    undo();
    expect(stored()).toBeDefined();
    expect(stored().reading).toBeUndefined();
    setReadings([hoax, cipher]); // a new one with the old name
    expect(wire.notes().filter((n) => n.reading === "cipher")).toEqual([]);
  });

  it.each(["move", "delete"])("the Undo of a %s, then of the reading's removal, puts the note in its reading again", (kind) => {
    const { wire, x, stored, setReadings } = setUp();
    const before = stored().reading;
    expect(before).toBe("cipher");
    const undo = kind === "move" ? wire.changeNotes([x], () => ({ reading: "hoax" })).undo : wire.removeNotes([x]);
    const cleared = wire.clearReading("cipher");
    setReadings([hoax]);
    undo();
    expect(stored().reading).toBeUndefined();
    setReadings([hoax, cipher]);
    cleared.undo();
    expect(stored().reading).toBe("cipher");
  });

  it("the Undo of a reading's removal leaves a note where the author put it after it came back", () => {
    const { wire, x, stored, setReadings } = setUp();
    const undo = wire.removeNotes([x]);
    const cleared = wire.clearReading("cipher");
    setReadings([hoax]);
    undo();
    wire.editNote(x, { reading: "hoax" });
    setReadings([hoax, cipher]);
    cleared.undo();
    expect(stored().reading).toBe("hoax");
  });

  it("an act on a note whose reading is gone stores it as the general note that it is", () => {
    const { stored, addTag, setReadings } = setUp();
    setReadings([hoax]);
    addTag();
    expect(stored().reading).toBeUndefined();
  });

  it("the Undo of a removed reading leaves a note general that an Undo made general before", () => {
    const { wire, x, session, shown, setReadings } = setUp();
    wire.editNote(x, { reading: null });
    wire.editNote(x, { reading: "cipher" });
    wire.undo(); // general
    const cleared = wire.clearReading("cipher");
    setReadings([hoax]);
    expect(session.notes().map((n) => n.reading)).toEqual([undefined, undefined]);
    setReadings([hoax, cipher]);
    cleared.undo();
    expect(shown().reading).toBeUndefined();
  });

  it("a note keeps its reading over Undo, Redo and Undo while the reading is gone", () => {
    const { wire, x, stored, setReadings } = setUp();
    wire.deleteNote(x);
    const cleared = wire.clearReading("cipher");
    setReadings([hoax]);
    wire.undo();
    expect(stored().reading).toBeUndefined();
    wire.redo();
    wire.undo();
    setReadings([hoax, cipher]);
    cleared.undo();
    expect(stored().reading).toBe("cipher");
  });

  it("many acts: what is stored is what is shown, and no note is stored in a reading that is gone", () => {
    let seed = 1; // a fixed row of numbers: a failure comes again
    const below = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    for (let round = 0; round < 300; round++) {
      const { wire, x, y, session, addTag, setReadings } = setUp();
      let readings = [cipher, hoax], removed: { reading: typeof cipher; undo(): void } | null = null;
      const beside: (() => void)[] = [], done: string[] = [];
      for (let step = 0; step < 14; step++) {
        const id = below(2) ? x : y, isThere = wire.notes().some((n) => n.logicalId === id), act = below(10);
        done.push(`${act}${id === x ? "x" : "y"}`);
        if (act === 0 && isThere) wire.deleteNote(id);
        else if (act === 1 && isThere) wire.editNote(id, { reading: [null, ...readings.map((r) => r.id)][below(readings.length + 1)]! });
        else if (act === 2 && isThere) wire.editNote(id, { body: [comment(`text ${step}`)] });
        else if (act === 3) beside.push(addTag().undo);
        else if (act === 4) beside.push(wire.removeNotes([id]));
        else if (act === 5) beside.splice(below(beside.length || 1), 1)[0]?.();
        else if (act === 6 && !removed) {
          const reading = readings[below(2)]!;
          removed = { reading, undo: wire.clearReading(reading.id).undo };
          setReadings(readings = readings.filter((r) => r !== reading));
        } else if (act === 7 && removed) {
          setReadings(readings = [...readings, removed.reading]);
          removed.undo();
          removed = null;
        } else if (act === 8) wire.redo();
        else wire.undo();
        const stored = new AnnotationSession(alice, JSON.parse(JSON.stringify(session.entries))).notes();
        expect(stored, `round ${round}: ${done}`).toEqual(wire.notes());
        expect(stored.filter((n) => n.reading && !readings.some((r) => r.id === n.reading)), `round ${round}: ${done}`).toEqual([]);
      }
    }
  });
});

describe("createUndoWire — the name on the notes of other people", () => {
  it("stays when all of them move to a reading or get a tag, and through Undo and Redo", () => {
    const comment = (value: string) => ({ type: "TextualBody" as const, value, purpose: "commenting" as const });
    const class4 = new AnnotationSession(alice), teacher = new AnnotationSession(asClientId("teacher"));
    const id = class4.createNote({ target: rect, body: comment("start") });
    teacher.importChanges(class4.entries);
    const wire = createUndoWire(() => teacher, () => {}), names = () => wire.notes().map((n) => n.lastEditor);
    const tagged = wire.changeNotes([id], () => ({ body: [comment("start"), { type: "TextualBody", value: "grade 4", purpose: "tagging" }] }));
    wire.changeNotes([id], () => ({ reading: "r1" }));
    expect(names()).toEqual(["alice"]);
    tagged.undo();
    expect(wire.notes()[0]).toMatchObject({ reading: "r1", lastEditor: "alice", body: comment("start") });
    wire.editNote(id, { body: comment("other words") });
    expect(names()).toEqual(["teacher"]);
    wire.undo();
    expect(names()).toEqual(["alice"]);
    wire.redo();
    expect(names()).toEqual(["teacher"]);
  });
});

describe("createUndoWire — a note with two versions", () => {
  const words = (value: string) => [{ type: "TextualBody" as const, value, purpose: "commenting" as const }];
  /** Alice gave the note a reading; bob, from the same start, wrote other words or deleted it. */
  function conflict(bobDeletes = false) {
    vi.useFakeTimers({ now: Date.now() - 60_000 }); // nobody chooses in the same millisecond
    const session = new AnnotationSession(alice), other = new AnnotationSession(asClientId("bob"));
    const id = session.createNote({ target: rect, body: words("start") });
    other.importChanges(session.entries);
    session.editNote(id, { reading: "r1" });
    if (bobDeletes) other.deleteNote(id); else other.editNote(id, { body: words("bob's words") });
    session.importChanges(other.entries);
    vi.useRealTimers();
    const wire = createUndoWire(() => session, () => {});
    const heads = wire.conflictHeads(id);
    return { id, wire, alices: heads.find((h) => h.lastEditor === "alice")!, bobs: heads.find((h) => h.lastEditor === "bob")! };
  }

  it("becomes the chosen version exactly, and Undo lets both compete again", () => {
    const { id, wire, bobs } = conflict();
    const change = wire.keepVersion(id, bobs.rev);
    expect(wire.notes()).toHaveLength(1);
    expect(wire.notes()[0]).toMatchObject({ body: words("bob's words"), lastEditor: "bob" }); // alice chose, and bob wrote
    expect(wire.notes()[0]!.reading).toBeUndefined(); // not alice's
    expect(change.isLeft()).toBe(true);
    change.undo();
    expect(wire.conflictHeads(id).map((h) => [h.lastEditor, h.reading])).toEqual(expect.arrayContaining([["alice", "r1"], ["bob", undefined]]));
    expect(change.isLeft()).toBe(false);
  });

  it("keeps both: the other version is a note of its own, under the name of its author", () => {
    const { id, wire, alices } = conflict();
    const change = wire.keepAllVersions(id, alices.rev);
    expect(wire.conflicts()).toEqual([]);
    expect(wire.notes().map((n) => [n.logicalId === id, n.lastEditor, n.reading])).toEqual(expect.arrayContaining([[true, "alice", "r1"], [false, "bob", undefined]]));
    change.undo();
    expect(wire.conflicts()).toEqual([id]);
    expect(new Set(wire.notes().map((n) => n.logicalId))).toEqual(new Set([id]));
  });

  it("keeps both under two names, whoever chooses and whichever stays in its place", () => {
    const { id, wire, bobs } = conflict();
    wire.keepAllVersions(id, bobs.rev);
    expect(wire.notes().map((n) => [n.logicalId === id, n.lastEditor])).toEqual(expect.arrayContaining([[true, "bob"], [false, "alice"]]));
  });

  it("a deletion can be chosen, and taken back", () => {
    const { id, wire, bobs } = conflict(true);
    const change = wire.keepVersion(id, bobs.rev);
    expect(wire.notes()).toEqual([]);
    change.undo();
    expect(wire.conflicts()).toEqual([id]);
  });

  it("a corrected line of the captions stays a line: in both versions, in the chosen one, and through Undo and Redo", () => {
    const line = (value: string) => ({ type: "TextualBody" as const, value, format: "text/plain", purpose: "supplementing" });
    const session = new AnnotationSession(alice), other = new AnnotationSession(asClientId("bob"));
    const id = session.createNote({ target: rect, body: line("Helo"), motivation: "supplementing" });
    other.importChanges(session.entries);
    other.editNote(id, { body: [commentAs(other.notes()[0]!, "Hello, all")] });
    const wire = createUndoWire(() => session, () => {});
    wire.editNote(id, { body: [commentAs(wire.notes()[0]!, "Hello")] });
    wire.undo();
    expect(wire.notes()[0]!.body).toEqual(line("Helo"));
    wire.redo();
    expect(wire.notes()[0]!.body).toEqual([line("Hello")]);
    wire.importChanges(other.entries);
    wire.keepVersion(id, wire.conflictHeads(id).find((h) => h.lastEditor === "bob")!.rev);
    expect(wire.notes()[0]).toMatchObject({ motivation: "supplementing", body: [line("Hello, all")] });
  });
});
