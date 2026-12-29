import { expect, it } from "vitest";
import { AnnotationSession, asClientId } from "@render/core";
import { createExhibitLine, createUndoLine, undone } from "./undo-line.svelte.js";
import { createUndoWire } from "./undo-wire.js";

it("offers the newest act that still has something to take back, and does not ask the older ones", () => {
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
  expect(line.message).toBe("second");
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
  wire.createNote({ target: "https://example.org/canvas/1" });
  await line.undo(); // its own button names it, so the newer note stays
  expect([wire.notes().length, done.splice(0), line.message]).toEqual([1, ["third"], null]);
  await line.undoNewest();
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
