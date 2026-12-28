import { describe, expect, it } from "vitest";
import { noteRows, scaleTimes } from "./av-timeline.js";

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
});

describe("scaleTimes", () => {
  it("uses round steps that fit", () => {
    expect(scaleTimes(16, 10)).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16]);
    expect(scaleTimes(3725, 5)).toEqual([0, 900, 1800, 2700, 3600]);
  });
  it("never has more steps than fit, also for a recording of many hours", () => {
    expect(scaleTimes(40 * 3600, 4)).toEqual([0, 36000, 72000, 108000, 144000]);
  });
  it("has no scale while the length is not known", () => {
    expect(scaleTimes(0, 8)).toEqual([]);
    expect(scaleTimes(Infinity, 8)).toEqual([]);
    expect(scaleTimes(NaN, 8)).toEqual([]);
  });
});
