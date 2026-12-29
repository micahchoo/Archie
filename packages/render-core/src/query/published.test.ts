import { describe, it, expect } from "vitest";
import { commentOfAnnotation, commentTextOf, commentAs, tagsOfAnnotation, readingIdOf, transcriptTextOf, overlay, wholeObjectFlagOf, emphasisOf, emphasisModifiers } from "./published.js";
import { ARCHIE_READING } from "../wadm/types.js";
import type { W3CAnnotation } from "../wadm/types.js";

// Accessors over the PUBLISHED W3CAnnotation shape (reading under the archie:reading JSON-LD key),
// distinct from filter.ts which is typed for the internal flat AnnotationRecord (record.reading).
const anno = (body: unknown, extra: Record<string, unknown> = {}): W3CAnnotation =>
  ({ id: "a", type: "Annotation", target: "c", body, ...extra }) as unknown as W3CAnnotation;

describe("published-annotation accessors", () => {
  it("commentOfAnnotation: comment/undefined-purpose body value, (untitled) fallback", () => {
    expect(commentOfAnnotation(anno({ type: "TextualBody", value: "hi", purpose: "commenting" }))).toBe("hi");
    expect(commentOfAnnotation(anno({ type: "TextualBody", value: "plain" }))).toBe("plain"); // undefined purpose counts as comment
    expect(commentOfAnnotation(anno([{ type: "TextualBody", value: "t", purpose: "tagging" }]))).toBe("(untitled)");
  });

  it("an imported caption reads as its own words, and a comment beside it wins", () => {
    const cue = { type: "TextualBody", value: "The voice enters", purpose: "supplementing" } as const;
    const tag = { type: "TextualBody", value: "t", purpose: "tagging" } as const;
    expect(commentOfAnnotation(anno([tag, cue]))).toBe("The voice enters");
    expect(commentOfAnnotation(anno([cue, { type: "TextualBody", value: "c", purpose: "commenting" }]))).toBe("c");
  });

  it("commentTextOf: skips tag bodies, keeps an empty comment distinct from an absent one", () => {
    const tag = { type: "TextualBody" as const, value: "t", purpose: "tagging" as const };
    expect(commentTextOf({ body: [tag, { type: "TextualBody", value: "c", purpose: "commenting" }] })).toBe("c");
    expect(commentTextOf({ body: { type: "TextualBody", value: "" } })).toBe("");
    expect(commentTextOf({ body: tag })).toBeUndefined();
    expect(commentTextOf({})).toBeUndefined();
  });

  it("commentAs: words that change keep the purpose they had, and those of a new note get `commenting`", () => {
    const line = { type: "TextualBody" as const, value: "Helo", format: "text/plain", purpose: "supplementing" };
    expect(commentAs({ body: line }, "Hello")).toEqual({ ...line, value: "Hello" });
    expect(commentAs({ body: [{ ...line, value: "" }] }, "Hello")).toEqual({ ...line, value: "Hello" }); // emptied, and typed again
    const own = { type: "TextualBody", value: "Hello", purpose: "commenting" };
    expect(commentAs({ body: [{ type: "TextualBody", value: "", purpose: "supplementing" }] }, "Hello")).toEqual(own); // a moment that was marked by hand
    expect(commentAs({ body: [line, { type: "TextualBody", value: "x", purpose: "commenting" }] }, "Hello")).toEqual(own); // its words are not the line
    expect(commentAs({}, "Hello")).toEqual(own);
  });

  it("tagsOfAnnotation: purpose:tagging values, KEEPS empties (viewer parity, unlike filter.ts)", () => {
    const a = anno([
      { type: "TextualBody", value: "c", purpose: "commenting" },
      { type: "TextualBody", value: "x", purpose: "tagging" },
      { type: "TextualBody", value: "", purpose: "tagging" },
    ]);
    expect(tagsOfAnnotation(a)).toEqual(["x", ""]);
  });

  it("readingIdOf: reads the archie:reading JSON-LD key", () => {
    expect(readingIdOf(anno(undefined, { [ARCHIE_READING]: "cipher" }))).toBe("cipher");
    expect(readingIdOf(anno(undefined))).toBeUndefined();
  });

  it("transcriptTextOf: joins all non-tagging textual bodies incl. supplementing (the AV cue purpose)", () => {
    const a = anno([
      { type: "TextualBody", value: "cue", purpose: "supplementing" },
      { type: "TextualBody", value: "note", purpose: "commenting" },
      { type: "TextualBody", value: "tag", purpose: "tagging" },
    ]);
    expect(transcriptTextOf(a)).toBe("cue note"); // supplementing + comment joined; tag excluded
    expect(transcriptTextOf(anno({ type: "TextualBody", value: "solo", purpose: "supplementing" }))).toBe("solo");
  });

  it("overlay: base alone when no reading notes; base+reading when present (ADR-0007/Q16)", () => {
    const base = [anno({ type: "TextualBody", value: "b" })];
    const rd = [anno({ type: "TextualBody", value: "r" })];
    expect(overlay(base, undefined)).toBe(base); // same ref, no copy
    expect(overlay(base, [])).toBe(base);
    expect(overlay(base, rd)).toEqual([...base, ...rd]);
  });

  it("wholeObjectFlagOf: reads archie:wholeObject === true (7e1f), else false", () => {
    expect(wholeObjectFlagOf(anno(undefined, { "archie:wholeObject": true }))).toBe(true);
    expect(wholeObjectFlagOf(anno(undefined, { "archie:wholeObject": false }))).toBe(false);
    expect(wholeObjectFlagOf(anno(undefined, { "archie:wholeObject": "true" }))).toBe(false); // not literal true
    expect(wholeObjectFlagOf(anno(undefined))).toBe(false);
  });

  it("emphasisOf: reads archie:emphasis, defaults to normal (1489)", () => {
    expect(emphasisOf(anno(undefined, { "archie:emphasis": "strong" }))).toBe("strong");
    expect(emphasisOf(anno(undefined, { "archie:emphasis": "muted" }))).toBe("muted");
    expect(emphasisOf(anno(undefined, { "archie:emphasis": "normal" }))).toBe("normal");
    expect(emphasisOf(anno(undefined, { "archie:emphasis": "loud" }))).toBe("normal"); // unknown → normal
    expect(emphasisOf(anno(undefined))).toBe("normal");
  });

  it("emphasisModifiers: normal {1,1} · strong {1.4,1.5} · muted {0.5,0.75}", () => {
    expect(emphasisModifiers("normal")).toEqual({ opacityMul: 1, strokeWidthMul: 1 });
    expect(emphasisModifiers("strong")).toEqual({ opacityMul: 1.4, strokeWidthMul: 1.5 });
    expect(emphasisModifiers("muted")).toEqual({ opacityMul: 0.5, strokeWidthMul: 0.75 });
  });
});
