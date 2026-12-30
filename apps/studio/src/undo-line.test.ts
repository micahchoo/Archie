import { expect, it } from "vitest";
import { AnnotationSession, asClientId } from "@render/core";
import { createExhibitLine, createUndoLine, undone } from "./undo-line.svelte.js";
import { createUndoWire } from "./undo-wire.js";

it("has the last act only: when nothing of it is left the line goes, and ⌘Z takes the one before", () => {
  const line = createUndoLine(() => true);
  const asked: string[] = [];
  const act = (name: string, live: () => boolean) => ({ message: () => { asked.push(name); return live() ? name : null; }, undo: () => {} });
  let third = true;
  line.offer(act("first", () => true));
  line.offer(act("second", () => true));
  line.offer(act("third", () => third));
  expect(line.message).toBe("third");
  expect(asked).not.toContain("second");
  third = false;
  expect([line.message, line.canUndo]).toEqual([null, true]);
  expect(asked).not.toContain("first");
});

it("the library's line says what was undone and what the next ⌘Z takes back, without a button for that", async () => {
  const line = createUndoLine(() => true);
  const done: string[] = [];
  const act = (name: string, works = true) => ({ message: () => name, undo: async () => { done.push(name); return works; } });
  line.offer(act("first"));
  line.offer(act("second"));
  await line.undo();
  expect([line.message, line.tells, line.canUndo]).toEqual(["Undone: second. Ctrl+Z again takes back: first.", true, true]);
  await line.undo();
  expect(done).toEqual(["second", "first"]);
  expect([line.message, line.tells, line.canUndo]).toEqual(["Undone: first.", true, false]);
  expect(undone.said).toBe(""); // the line is read out itself
  line.offer(act("third", false));
  expect(line.message).toBe("third");
  await line.undo();
  expect(line.message).toBe("third"); // it did not work
});

it("the library's line goes when it is dismissed, and ⌘Z still takes the acts back", async () => {
  const line = createUndoLine(() => true), done: string[] = [];
  const act = (name: string) => ({ message: () => name, undo: () => void done.push(name) });
  line.offer(act("first"));
  line.offer(act("second"));
  line.dismiss();
  expect([line.message, line.canUndo]).toEqual([null, true]);
  await line.undo();
  expect(line.message).toMatch(/^Undone: second\./);
  line.dismiss();
  expect([line.message, line.tells]).toEqual([null, false]);
  await line.undo();
  expect(done).toEqual(["second", "first"]);
  line.offer(act("third"));
  expect(line.message).toBe("third");
  line.clear(); // another library, or the pictures are gone
  expect([line.message, line.canUndo]).toEqual([null, false]);
});

it("the exhibit's line: an act has its place at once and its line later; the acts outlive the session, and a line that was dismissed", async () => {
  let session = new AnnotationSession(asClientId("alice"));
  const wire = createUndoWire(() => session, () => {}), line = createExhibitLine(wire, () => true, () => {});
  const done: string[] = [];
  const act = (name: string) => ({ message: () => name, undo: () => { done.push(name); } });
  let show!: () => void;
  line.offer(act("first"));
  line.offer(act("second"), new Promise((resolve) => { show = resolve; }));
  wire.createNote({ target: "https://example.org/canvas/1" });
  expect(line.message).toBe("first"); // the author still presses the button
  show();
  await Promise.resolve();
  await Promise.resolve();
  expect(line.message).toBe("second");
  await line.undoNewest();
  expect([wire.notes(), done]).toEqual([[], []]);
  line.offer(act("third"));
  await line.undo();
  expect([done.splice(0), line.message]).toEqual([["third"], null]);
  line.offer({ message: () => "fails", undo: async () => false });
  await line.undo();
  expect(line.message).toBe("fails");
  wire.forgetOthers();
  line.offer(act("first"));
  line.offer(act("second"));
  line.dismiss();
  expect(line.message).toBeNull();
  session = new AnnotationSession(asClientId("alice"));
  await line.undoNewest();
  await line.undoNewest();
  expect([done, wire.newest]).toEqual([["second", "first"], null]);
});

it("after an Undo that left something, both lines say so until the next act, and have no Undo for it", async () => {
  const wire = createUndoWire(() => new AnnotationSession(asClientId("alice")), () => {});
  for (const [line, first, last] of [[createUndoLine(() => true), "Undone: second. “Quay” keeps something. Ctrl+Z again takes back: first.", "Undone: third. Ctrl+Z again takes back: first."],
    [createExhibitLine(wire, () => true, () => {}), "“Quay” keeps something.", null]] as const) {
    line.offer({ message: () => "first", undo: () => {} });
    line.offer({ message: () => "second", undo: () => {}, kept: () => "“Quay” keeps something." });
    expect(line.tells).toBe(false);
    await line.undo();
    expect([line.message, line.tells]).toEqual([first, true]);
    line.offer({ message: () => "third", undo: () => {}, kept: () => null });
    expect([line.message, line.tells]).toEqual(["third", false]);
    await line.undo();
    expect([line.message, line.tells]).toEqual([last, last !== null]);
  }
});

it("says what was undone, when it is, and nothing when it did not work", async () => {
  const line = createUndoLine(() => true);
  let done!: () => void;
  line.offer({ message: () => "Moved 1 item.", undo: () => new Promise<boolean>((resolve) => { done = () => resolve(true); }) });
  const going = line.undo();
  expect(line.message).toBeNull();
  done();
  await going;
  expect(line.message).toBe("Undone: Moved 1 item.");
  line.offer({ message: () => "Deleted 1 exhibit.", undo: async () => false });
  await line.undo();
  expect(line.message).toBe("Deleted 1 exhibit.");

  const session = new AnnotationSession(asClientId("alice")), wire = createUndoWire(() => session, () => {}), here = createExhibitLine(wire, () => true, () => {});
  let hidden = true;
  here.offer({ message: () => (hidden ? "Hidden from visitors." : null), undo: () => { hidden = false; } }); // it has no words when it is taken back
  await here.undo();
  expect(undone.said).toBe("Undone: Hidden from visitors.");
  wire.createNote({ target: "https://example.org/canvas/1" });
  await here.undoNewest();
  expect(undone.said).toBe("Undone: note change.");
  here.redo();
  expect(undone.said).toBe("Redone: note change.");
  here.offer({ message: () => "fails", undo: async () => false });
  await here.undo();
  expect(undone.said).toBe("");
});

it("a newer act of any kind ends the line, and the old act keeps its place for ⌘Z", async () => {
  const session = new AnnotationSession(asClientId("alice")), acted: (() => void)[] = [];
  const wire = createUndoWire(() => session, () => {}, undefined, () => acted.forEach((f) => f()));
  const here = createExhibitLine(wire, () => true, () => {}), library = createUndoLine(() => true), done: string[] = [];
  acted.push(here.passed, library.passed);
  const act = (name: string) => ({ message: () => name, undo: () => void done.push(name) });
  const note = () => wire.createNote({ target: "https://example.org/canvas/1" });
  for (const line of [here, library]) {
    line.offer(act("title"));
    note(); // a note
    expect(line.message).toBeNull();
    line.offer(act("title"));
    line.passed(); // a section, a new item: what has no Undo itself
    expect(line.message).toBeNull();
    // The press that ends the typing in a field is not over: what it presses must not move away.
    let over!: () => void;
    const press = new Promise<void>((resolve) => { over = resolve; });
    line.offer(act("title"));
    line.passed(press);
    expect(line.message).toBe("title");
    over();
    await press.then(() => {});
    expect(line.message).toBeNull();
  }
  await library.undo();
  expect(done).toEqual(["title"]);
  await here.undoNewest(); // the note
  await here.undoNewest();
  expect(done).toEqual(["title", "title"]);
});

it("an act whose line waits for the end of a press does not take the line of what the press did", async () => {
  const session = new AnnotationSession(asClientId("alice")), wire = createUndoWire(() => session, () => {});
  const line = createExhibitLine(wire, () => true, () => {}), id = wire.createNote({ target: "https://example.org/canvas/1" });
  let over!: () => void;
  const press = new Promise<void>((resolve) => { over = resolve; });
  line.offer({ message: () => "title", undo: () => {} }, press);
  wire.deleteNote(id);
  line.deleted(id, "Deleted the note “Quay”.");
  over();
  await press.then(() => {});
  expect(line.message).toBe("Deleted the note “Quay”.");
});

it("a deleted note has a line, whose Undo is the ⌘Z of that moment", async () => {
  const session = new AnnotationSession(asClientId("alice"));
  let line!: ReturnType<typeof createExhibitLine>;
  const wire = createUndoWire(() => session, () => {}, undefined, () => line.passed());
  line = createExhibitLine(wire, () => true, () => {});
  line.offer({ message: () => "title", undo: () => {} });
  const id = wire.createNote({ target: "https://example.org/canvas/1" });
  wire.deleteNote(id);
  line.deleted(id, "Deleted the note “Quay”.");
  expect([line.message, line.deletedNote, line.tells]).toEqual(["Deleted the note “Quay”.", id, false]);
  const { undoNewest } = line; // as App hands it on
  await undoNewest();
  expect([wire.notes().length, line.message, line.deletedNote]).toEqual([1, null, null]);
  expect(undone.said).toBe("Undone: Deleted the note “Quay”.");
  line.redo(); // a deletion by ⇧⌘Z is still possible
  expect(wire.notes()).toEqual([]);
});

it("what an Undo writes is no newer act", async () => {
  const wire = createUndoWire(() => new AnnotationSession(asClientId("alice")), () => {});
  for (const line of [createUndoLine(() => true), createExhibitLine(wire, () => true, () => {})]) {
    line.offer({ message: () => "title", undo: () => line.passed(Promise.resolve()), kept: () => "“Quay” keeps something." });
    await line.undo();
    await Promise.resolve();
    expect(line.message).toMatch(/“Quay” keeps something\.$/);
  }
});

it("an Undo that comes before the end of the press of its act still says what it took back", async () => {
  const wire = createUndoWire(() => new AnnotationSession(asClientId("alice")), () => {}), exhibit = createExhibitLine(wire, () => true, () => {}), library = createUndoLine(() => true);
  let end = () => {};
  const press = () => new Promise<void>((go) => { end = go; }), act = { message: () => "Moved the box", undo: () => {}, redo: () => {} };
  for (const [line, offer] of [[exhibit, exhibit.offerSilently], [exhibit, exhibit.offer], [library, library.offer]] as const) {
    offer(act, press()); // a drag on a slow computer
    await line.undo();
    if (line === exhibit) await exhibit.undoNewest();
    const said = line.message;
    expect(said).toBe("Undone: Moved the box.");
    end();
    await new Promise((go) => setTimeout(go));
    expect(line.message).toBe(said);
  }
});
