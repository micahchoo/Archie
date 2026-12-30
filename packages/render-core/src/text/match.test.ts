import { describe, it, expect } from "vitest";
import { alsoTry, foldForSearch, matchesTitle, searchFor, searchIn } from "./match.js";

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

  it("finds the letters that Unicode does not take apart, typed either way", () => {
    for (const [written, typed] of [["Łódź", "lodz"], ["Ærø", "aero"], ["Đorđe", "dorde"], ["STRAẞE, Straße", "strasse"], ["Œuvre", "oeuvre"], ["Ilıca", "ilica"], ["İzmir", "izmir"], ["Þingvellir", "thingvellir"], ["Għarb", "gharb"]] as const) {
      expect(matchesTitle(written, typed), written).toBe(true);
      expect(matchesTitle(typed, written.split(",")[0]!), written).toBe(true);
    }
  });

  it.each<[string, string, string]>([
    ["آية قرآنية", "ايه قرانيه", "the marks and the hamza of an alef, and the two forms of a last h"],
    ["أولاً", "اولا", "a hamza over the alef"],
    ["سعدی شیرازی", "سعدي شيرازي", "the Persian and the Arabic y"],
    ["کتاب", "كتاب", "the Persian and the Arabic k"],
    ["موسى", "موسي", "a last y without its dots"],
    ["ہندوستان", "هندوستان", "the Urdu h"],
    ["می‌خواهم", "میخواهم", "the sign that keeps two letters apart"],
    ["كتـــاب", "كتاب", "a stretched line"],
    ["ٱلرَّحْمَٰن", "الرحمن", "the small signs of the Quran"],
    ["سنة ٨٥٠", "850", "Arabic digits"],
    ["۱۳۲۰", "1320", "Persian digits"],
    ["१८५७", "1857", "Hindi digits"],
    ["１９２３年", "1923", "wide digits"],
  ])("%s is found with %s: %s", (written, typed) => {
    expect(searchFor(typed).finds(foldForSearch(written))).toBe(true);
  });
  it("keeps the vowels of Hindi: they are letters", () => {
    expect(matchesTitle("कि", "का")).toBe(false);
    expect(foldForSearch("हिन्दी")).toContain("ि");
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

describe("searchIn, when nothing in the list has what was typed", () => {
  const texts = ["The Voynich manuscript, f85v", "Rosettes of page 86", "A herb with a leaf", "Constantinople, plate 12"].map(foldForSearch);
  const found = (query: string) => { const s = searchIn(texts, query); return { close: s.close, at: texts.flatMap((t, i) => (s.finds(t) ? [i] : [])) }; };
  const none = { close: false, at: [] };

  it("forgives one slip in a word of five letters or more, and two from nine on", () => {
    expect(found("Voynitch")).toEqual({ close: true, at: [0] });
    expect(found("roseta")).toEqual({ close: true, at: [1] });
    expect(found("voynihc")).toEqual({ close: true, at: [0] }); // a swapped pair
    expect(found("vonich")).toEqual({ close: true, at: [0] });
    expect(found("constentinopel")).toEqual({ close: true, at: [3] });
    expect(found("vaynitch")).toEqual(none); // two slips in eight letters
  });
  it("keeps the other words as they were typed", () => {
    expect(found("voynitch f85v")).toEqual({ close: true, at: [0] });
    expect(found("voynitch f86v")).toEqual(none);
    expect(found("constantinopel 2")).toEqual(none);
  });
  it("does not guess at a short word, a number, a shelf mark or a phrase", () => {
    for (const query of ["leef", "hreb", "86012", "f85w", "ms-f85w", '"voynitch"', '"voynitch manuscript"']) expect(found(query), query).toEqual(none);
  });
  it("looks at the start of words only", () => expect(found("tinopla")).toEqual(none));
  it("does not guess while one text has it", () => {
    expect(searchIn([...texts, "voynitch"], "voynitch").close).toBe(false);
    expect(found("")).toEqual({ close: false, at: [0, 1, 2, 3] });
  });
});

describe("words of a thing and of the place that it is in, typed together", () => {
  const place = foldForSearch("Letters to the baker, Box 050"), text = foldForSearch("scan0007, the oven");
  const at = (query: string) => searchFor(query).findsAt(text, place);
  it("are found when each is in one of the two", () => {
    expect([at("Box 050 scan0007"), at("scan0007 bäker"), at("box 50 oven 8")]).toEqual([true, true, false]);
    expect([at("Box 050 scan0008"), at("Box 051 scan0007"), at("scan0007")]).toEqual([false, false, true]);
  });
  it("say nothing of the thing when the place has them all, or each thing in a box would be found by the box", () => {
    expect([at("Box 050"), at("letters to the baker")]).toEqual([false, false]); // "the" is in the text too
    expect(searchFor("the").findsAt(text, place)).toBe(true); // it is in the text itself
  });
  it("a phrase must be in one of them as it stands", () => {
    expect([at('"Box 050" oven'), at('"050 scan0007"')]).toEqual([true, false]);
  });
  it("one that is there is found before a slip is forgiven, and a slip is forgiven in both", () => {
    const list = (query: string) => { const s = searchIn([place, text, foldForSearch("Bakery scan0007")], query, ["", place, ""]); return [s.close, s.findsAt(text, place)]; };
    expect(list("baker oven")).toEqual([false, true]);
    expect(list("lettres scan0007")).toEqual([true, true]);
    expect(list("lettres baker")).toEqual([true, false]); // the place itself
  });
});

describe("alsoTry — a shorter word that finds more", () => {
  const texts = ["a boat at sea", "the boats", "boatman", "Two boats", "barcos de vela", "un barco", "flores", "una flor", "flor y barco", "a map", "maps", "board", "the port", "ports then"].map(foldForSearch);
  const count = (query: string) => { const by = searchIn(texts, query); return texts.filter((t) => by.finds(t)).length; };
  const tried = (query: string) => alsoTry(query, texts, count);
  it("offers the word without its last letter or two, in any language, with what it finds", () => {
    expect(tried("boats")).toEqual({ query: "boat", count: 4 });
    expect(tried("Barcos")).toEqual({ query: "Barco", count: 3 });
    expect(tried("flores")).toEqual({ query: "flor", count: 3 });
    expect(tried("two BOATS")).toBeUndefined(); // "two boat" finds no more
    expect(tried("maps")).toEqual({ query: "map", count: 2 });
  });
  it("offers only a whole word of these texts, and nothing for a phrase, a number or a word that finds all there is", () => {
    for (const query of ["boat", "\"boats\"", "boa", "f85v", "1961", "", "  ", "zzzz"]) expect(tried(query), query).toBeUndefined();
    expect(alsoTry("then", ["the port", "then"], () => 2)).toBeUndefined();
  });
  it("takes the words of other scripts too", () => {
    const own = ["किताब", "किताबें", "кораблі", "корабль", "кораблів"].map(foldForSearch), n = (query: string) => own.filter(searchFor(query).finds).length;
    expect(alsoTry("किताबें", own, n)).toEqual({ query: "किताब", count: 2 });
    expect(alsoTry("кораблів", own, n)).toEqual({ query: "кораблі", count: 2 });
  });
});
