import { describe, it, expect } from "vitest";
import { computeDelta } from "./delta.js";
import type { FileContent } from "./snapshot.js";

const text = (s: string): FileContent => ({ text: s });
const b64 = (s: string): FileContent => ({ base64: s });

describe("computeDelta — Archie-c85f: does an unchanged file come out byte-identical?", () => {
  it("identical maps: everything unchanged, nothing added/removed/changed", () => {
    const prev = { "a.json": text("{}"), "b.jpg": b64("AAA") };
    const next = { "a.json": text("{}"), "b.jpg": b64("AAA") };
    expect(computeDelta(prev, next)).toEqual({ added: [], removed: [], changed: [], unchanged: ["a.json", "b.jpg"] });
  });

  it("a text file's content differing is CHANGED, not unchanged", () => {
    const prev = { "a.json": text('{"v":1}') };
    const next = { "a.json": text('{"v":2}') };
    expect(computeDelta(prev, next)).toEqual({ added: [], removed: [], changed: ["a.json"], unchanged: [] });
  });

  it("a new path is ADDED", () => {
    const prev = { "a.json": text("{}") };
    const next = { "a.json": text("{}"), "c/manifest.json": text("{}") };
    expect(computeDelta(prev, next)).toEqual({ added: ["c/manifest.json"], removed: [], changed: [], unchanged: ["a.json"] });
  });

  it("a path missing from next is REMOVED — rclone sync would delete it", () => {
    const prev = { "a.json": text("{}"), "stale/manifest.json": text("{}") };
    const next = { "a.json": text("{}") };
    expect(computeDelta(prev, next)).toEqual({ added: [], removed: ["stale/manifest.json"], changed: [], unchanged: ["a.json"] });
  });

  it("same path, prev binary vs next text at the SAME string value is CHANGED (representation flip), never a false unchanged", () => {
    // Regression guard for the encodedOf tag: without the t:/b: prefix, base64("AAA") happening to
    // equal text("AAA") would report unchanged — silently wrong (rclone would skip a real content change).
    const prev = { "x": b64("AAA") };
    const next = { "x": text("AAA") };
    expect(computeDelta(prev, next).changed).toEqual(["x"]);
    expect(computeDelta(prev, next).unchanged).toEqual([]);
  });

  it("reports paths sorted, whatever the input key order", () => {
    const prev = { d: text("1"), c: text("1"), b: text("1"), a: text("1") };
    const next = { d: text("2"), c: text("1"), b: text("2"), a: text("1") };
    expect(computeDelta(prev, next)).toEqual({ added: [], removed: [], changed: ["b", "d"], unchanged: ["a", "c"] });
  });
});
