import { describe, expect, it } from "vitest";
import { newRecord } from "./log.js";
import { putBack } from "./put-back.js";
import { asClientId } from "../wadm/brand.js";
import type { AnnotationRecord, W3CBody } from "../wadm/types.js";

const text = (value: string): W3CBody => ({ type: "TextualBody", value, purpose: "commenting" });
const tag = (value: string): W3CBody => ({ type: "TextualBody", value, purpose: "tagging" });
const was = newRecord({ target: "https://x.test/c", body: [text("one"), tag("a")], reading: "r1", lastEditor: asClientId("ada"), now: 1 });
const by = (from: AnnotationRecord, editor: string, change: Partial<AnnotationRecord>): AnnotationRecord =>
  ({ ...from, modifiedAt: `2026-01-01T00:00:0${editor.length}.000Z`, lastEditor: asClientId(editor), ...change });

describe("putBack", () => {
  it("is the old record when nothing came after the change", () => {
    const wrote = by(was, "bea", { body: [text("two")] });
    expect(putBack(wrote, wrote, was)).toBe(was);
    const { rev: _, ...content } = putBack({ ...wrote }, wrote, was); // stored again, with the same content
    const { rev: __, ...old } = was;
    expect(content).toEqual(old);
  });
  it.each<[string, W3CBody[], W3CBody[], W3CBody[]]>([
    // what the change wrote, what is there now, what is there after
    ["a text goes back beside a new tag", [text("two"), tag("a")], [text("two"), tag("a"), tag("b")], [text("one"), tag("a"), tag("b")]],
    ["a new tag goes from beside a new text", [text("one"), tag("a"), tag("b")], [text("three"), tag("a"), tag("b")], [text("three"), tag("a")]],
    ["a text that was changed since stays", [text("two"), tag("a")], [text("three"), tag("a")], [text("three"), tag("a")]],
    ["a removed tag comes back", [text("one")], [text("three")], [text("three"), tag("a")]],
    ["a removed text comes back only where there is none", [tag("a")], [tag("a"), tag("b")], [tag("a"), tag("b"), text("one")]],
    ["a tag is not taken for the text", [text("one"), tag("b")], [text("one"), tag("b"), tag("c")], [text("one"), tag("c"), tag("a")]],
  ])("%s", (_, wrote, now, after) => {
    const w = by(was, "bea", { body: wrote });
    expect(putBack(by(w, "cemal", { body: now }), w, was).body).toEqual(after);
  });
  it("puts a field back only when it still has what the change wrote, and says so when nothing is left", () => {
    const wrote = by(was, "bea", { reading: "r2" });
    const moved = by(wrote, "cemal", { reading: "r3" });
    expect(putBack(moved, wrote, was)).toBe(moved);
    expect(putBack(by(wrote, "cemal", { emphasis: "strong" }), wrote, was)).toMatchObject({ reading: "r1", emphasis: "strong", lastEditor: "cemal" });
    const { reading: _, ...general } = was;
    expect("reading" in putBack({ ...wrote }, wrote, general)).toBe(false);
  });
});
