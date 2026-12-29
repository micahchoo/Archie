import { describe, expect, it } from "vitest";
import { noteRows } from "./note-rows.js";

describe("noteRows", () => {
  it("keeps notes that follow each other in one row", () => {
    expect(noteRows([{ start: 0, end: 2 }, { start: 2, end: 4 }])).toEqual([0, 0]);
  });
  it("puts notes that overlap in different rows, and uses a free row again", () => {
    expect(noteRows([{ start: 0, end: 10 }, { start: 3, end: 6 }, { start: 6, end: 8 }])).toEqual([0, 1, 1]);
  });
  it("answers in the order given, not in time order", () => {
    expect(noteRows([{ start: 3, end: 6 }, { start: 0, end: 10 }])).toEqual([1, 0]);
  });
  it("separates two moments whose bars would touch on screen", () => {
    expect(noteRows([{ start: 1, end: 1 }, { start: 1.5, end: 1.5 }], 1)).toEqual([0, 1]);
  });
  it("separates a note at the very end from the one before it, because its bar has to begin earlier", () => {
    expect(noteRows([{ start: 0, end: 9.5 }, { start: 9.8, end: 10 }], 1, 10)).toEqual([0, 1]);
  });
});
