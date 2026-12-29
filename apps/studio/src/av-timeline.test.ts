import { describe, expect, it } from "vitest";
import { scaleTimes } from "./av-timeline.js";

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
