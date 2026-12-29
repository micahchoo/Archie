import { describe, it, expect } from "vitest";
import { asClientId, type AnnotationRecord, type ClientId } from "@render/core";
import { distinctEditors, hasMultipleEditors, editorLabel, relativeTime, attributionChip } from "./collab-attribution.js";

// Fixture shape matches what every call site needs (Pick<AnnotationRecord, "lastEditor" | "modifiedAt">,
// both fields non-optional on the real model). Individual tests still pass `undefined` at the call site
// to exercise collab-attribution.ts's defensive fallbacks (an absent stamp/time) — real AnnotationRecords
// always carry both, but legacy/imported data is not guaranteed to, which is exactly what those fallbacks
// are for. The casts below are type-only; the runtime value stays `undefined` for those cases.
const rec = (lastEditor?: string, modifiedAt?: string): Pick<AnnotationRecord, "lastEditor" | "modifiedAt"> =>
  ({ lastEditor: lastEditor as unknown as ClientId, modifiedAt: modifiedAt as unknown as string });

describe("distinctEditors / hasMultipleEditors — the ≥2 gate for all attribution chrome", () => {
  it("folds an absent stamp to one 'unknown' bucket", () => {
    expect(distinctEditors([rec("meera"), rec(undefined), rec(undefined)])).toEqual(new Set(["meera", "unknown"]));
  });
  it("a solo library (one editor) is NOT multi-editor", () => {
    expect(hasMultipleEditors([rec("meera"), rec("meera")])).toBe(false);
  });
  it("two distinct editors flips the gate on", () => {
    expect(hasMultipleEditors([rec("meera"), rec("priya")])).toBe(true);
  });
  it("empty set is not multi-editor", () => {
    expect(hasMultipleEditors([])).toBe(false);
  });
});

describe("editorLabel — the stamp IS the chosen name", () => {
  const you = asClientId("me");
  it("your own edits read 'You'", () => {
    expect(editorLabel("me", you)).toBe("You");
  });
  it("a chosen name shows verbatim", () => {
    expect(editorLabel("Meera", you)).toBe("Meera");
  });
  it("without a name it says so, and never 'You': two people who gave none look the same", () => {
    expect(editorLabel("anonymous", you)).toBe("No name");
    expect(editorLabel(undefined, you)).toBe("No name");
    expect(editorLabel("anonymous", asClientId("anonymous"))).toBe("No name");
  });
  it("a long opaque id falls back to a short prefix", () => {
    expect(editorLabel("01hzzk9q8r7m4v2b3n5x6y7z8w", you)).toBe("01hzzk…");
  });
});

describe("relativeTime — coarse 'N ago' buckets", () => {
  const now = Date.parse("2026-07-19T12:00:00Z");
  it.each([
    ["2026-07-19T11:59:30Z", "just now"], // under 45 s
    ["2026-07-19T11:30:00Z", "30m ago"],
    ["2026-07-19T09:00:00Z", "3h ago"],
    ["2026-07-17T12:00:00Z", "2d ago"],
    ["2026-06-14T12:00:00Z", "5w ago"],
  ])("%s → %s", (iso, expected) => { expect(relativeTime(iso, now)).toBe(expected); });
  it("absent / unparseable → empty", () => {
    expect(relativeTime(undefined, now)).toBe("");
    expect(relativeTime("not-a-date", now)).toBe("");
  });
});

describe("attributionChip — 'Meera · 2d ago'", () => {
  const now = Date.parse("2026-07-19T12:00:00Z");
  const you = asClientId("me");
  it("name + relative time", () => {
    expect(attributionChip(rec("Meera", "2026-07-17T12:00:00Z"), you, now)).toBe("Meera · 2d ago");
  });
  it("collapses to just the name when time is unknown", () => {
    expect(attributionChip(rec("Meera", undefined), you, now)).toBe("Meera");
  });
});
