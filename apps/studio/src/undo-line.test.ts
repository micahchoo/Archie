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
