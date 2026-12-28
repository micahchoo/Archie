import { describe, expect, it } from "vitest";
import { parseClock } from "./typed-time.js";

describe("parseClock — a time that a person typed", () => {
  it("reads seconds, minutes and hours", () => {
    expect(["90", " 1:30 ", "1:30.5", "1:30,5", "1:02:30", "62:05"].map(parseClock)).toEqual([90, 90, 90.5, 90.5, 3750, 3725]);
  });
  it("is null for what is not a time, and never a guess", () => {
    expect(["", "abc", "1:", ":30", "-3", "1:75", "1:75:10", "1:2:3:4", "1.5:10", "1e3"].map(parseClock)).toEqual(Array(10).fill(null));
  });
});
