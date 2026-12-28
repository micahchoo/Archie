import { describe, it, expect } from "vitest";
import { foldForSearch, matchesTitle, searchFor } from "./match.js";

describe("matchesTitle — shared title-search primitive (spike-0004 §4)", () => {
  it("is case-insensitive", () => {
    expect(matchesTitle("Coastal Survey", "coastal")).toBe(true);
    expect(matchesTitle("coastal survey", "SURVEY")).toBe(true);
  });

  it("is a SUBSTRING match, anywhere in the title", () => {
    expect(matchesTitle("Field Notes", "eld")).toBe(true);
    expect(matchesTitle("Field Notes", "notes")).toBe(true);
    expect(matchesTitle("Field Notes", "xyz")).toBe(false);
  });

  it("ignores diacritics on BOTH sides", () => {
    expect(matchesTitle("Müller", "muller")).toBe(true);
    expect(matchesTitle("café society", "cafe")).toBe(true);
    expect(matchesTitle("cafe", "café")).toBe(true); // query carries the accent
    expect(matchesTitle("naïve", "naive")).toBe(true);
  });

  it("an empty / whitespace-only query matches everything", () => {
    expect(matchesTitle("anything", "")).toBe(true);
    expect(matchesTitle("anything", "   ")).toBe(true);
    expect(matchesTitle("", "")).toBe(true);
  });
});

describe("searchFor — what is typed in any search field", () => {
  const note = "The horse was called Captain. Bread was 1 shilling in 1962.";
  it("finds a text that has every word, in any order", () => {
    for (const q of ["horse captain", "captain horse", "bread 1962", "  HORSE   capt "]) expect(matchesTitle(note, q), q).toBe(true);
    expect(matchesTitle(note, "horse milk")).toBe(false);
  });
  it("counts a number beside another word from its first digit", () => {
    const found = (q: string) => ["Plate 1", "Plate 12", "Plate 21", "plate_001", "Plate 101"].filter((t) => matchesTitle(t, q));
    expect(found("plate 1")).toEqual(["Plate 1", "Plate 12", "plate_001", "Plate 101"]);
    expect(found("1")).toHaveLength(5);
  });
  it("takes words in quotation marks as they stand, and curly marks too", () => {
    for (const q of ['"was called"', "“was  called” horse", "«was called»", '"was cal']) expect(matchesTitle(note, q), q).toBe(true);
    for (const q of ['"horse captain"', '"called was"', '"was called" milk']) expect(matchesTitle(note, q), q).toBe(false);
    expect(matchesTitle(note, '"')).toBe(true); // the first mark of what is still to be typed
  });
  it("knows the phrase itself from its words apart", () => {
    expect(searchFor("Horse was").findsPhrase(foldForSearch(note))).toBe(true);
    expect(searchFor("horse captain").findsPhrase(foldForSearch(note))).toBe(false);
  });
});
