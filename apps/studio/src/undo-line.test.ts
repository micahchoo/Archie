import { expect, it } from "vitest";
import { createUndoLine } from "./undo-line.svelte.js";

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

it("shows nothing after an Undo until the next act, and a key can still take the older acts back", async () => {
  const line = createUndoLine(() => true);
  const done: string[] = [];
  const act = (name: string, works = true) => ({ message: () => name, undo: async () => { done.push(name); return works; } });
  line.offer(act("first"));
  line.offer(act("second"));
  await line.undo();
  expect(line.message).toBeNull();
  expect(line.canUndo).toBe(true);
  await line.undo();
  expect(done).toEqual(["second", "first"]);
  expect(line.canUndo).toBe(false);
  line.offer(act("third", false));
  expect(line.message).toBe("third");
  await line.undo();
  expect(line.message).toBe("third"); // it did not work
});
