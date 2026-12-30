import { expect, it } from "vitest";
import { addedItems } from "./added-items.js";

/** An exhibit with one old item, and the notes on its items. */
function exhibit(isRefused = () => false) {
  let items = ["old"], notes = [["old", "n0"]];
  const step = addedItems({
    names: (ids) => items.filter((i) => ids.has(i)),
    takeOut: (ids) => {
      if (isRefused()) return null;
      const was = { items, notes };
      items = items.filter((i) => !ids.has(i));
      notes = notes.filter(([on]) => !ids.has(on!));
      return () => { ({ items, notes } = was); };
    },
  });
  const come = (...more: string[]) => { items = [...items, ...more]; step.add(more); };
  return { step, come, note: (on: string) => { notes = [...notes, [on, "n1"]]; }, state: () => [items.join(), notes.length] };
}

it("is one step for all that came, with the notes that are on it by then, and does it again", () => {
  const { step, come, note, state } = exhibit();
  come("a");
  expect(step.act.message()).toBe("Added “a”.");
  come("b", "c");
  step.end();
  note("b");
  expect(step.act.message()).toBe("Added 3 items.");
  void step.act.undo();
  expect([...state(), step.act.message()]).toEqual(["old", 1, null]);
  step.act.redo!();
  expect([...state(), step.act.message()]).toEqual(["old,a,b,c", 2, "Added 3 items."]);
});

it("is the last act as soon as the import runs, and Undo ends it", () => {
  const { step } = exhibit();
  expect(step.act.message()).toBe("Adding media.");
  void step.act.undo();
  expect([step.isStopped, step.act.message()]).toEqual([true, null]);
});

it("is no act when nothing came, and stays when the Undo is refused", async () => {
  const empty = exhibit();
  empty.step.end();
  expect(empty.step.act.message()).toBeNull();
  const kept = exhibit(() => true);
  kept.come("a");
  expect(await kept.step.act.undo()).toBe(false);
  expect([kept.step.isStopped, kept.step.act.message()]).toEqual([false, "Added “a”."]);
});
