import { describe, expect, it } from "vitest";
import type { ExhibitCard, ImageIndexEntry, SearchExhibit, SearchItem } from "@render/core";
import { corpusOf, findInLibrary, lesser, type Credited } from "./library-search.js";

const cards: ExhibitCard[] = [{ slug: "a", title: "Letters", description: "Found in a dry attic", order: 0 }, { slug: "b", title: "Café maps", order: 1 }];
const images: ImageIndexEntry[] = [{ exhibitSlug: "a", objectId: "o1", title: "Sheet one" }, { exhibitSlug: "a", objectId: "o2", title: "Harbour in May" }, { exhibitSlug: "b", objectId: "o1", title: "Sheet three" }];
const words: Credited<SearchItem>[] = [
  { exhibitSlug: "a", objectId: "o1", words: "Sheet one\nTo her sister\n3 May 1887", notes: [{ id: "n1", text: "The ink is brown here", tags: ["ink"] }, { id: "n2", text: "Brown ink" }] },
  { exhibitSlug: "a", objectId: "o2", words: "Harbour in May" },
  { exhibitSlug: "b", objectId: "o1", words: "Sheet three", notes: [{ id: "n3", text: "A scale bar" }] },
  { exhibitSlug: "gone", objectId: "o9", words: "Ink", notes: [{ id: "n9", text: "ink" }] },
];
const more: Credited<SearchExhibit>[] = [
  { slug: "a", words: "Inês Falk", texts: [{ title: "The bridge", text: "An island by noon", sectionId: "s1" }, { title: "Noon", text: "Water", sectionId: "s2" }] },
  { slug: "gone", words: "Island", texts: [{ title: "Island", text: "island", sectionId: "s9" }] },
];
const all = corpusOf(cards, images, words, more);
const find = (query: string, corpus = all, guess = true) => {
  const { search, cards, items, notes, texts } = findInLibrary(corpus, query, guess);
  return { cards: cards.map((c) => c.of.slug), items: items.map((i) => `${i.of.exhibitSlug}/${i.of.objectId}`), notes: notes.map((n) => n.id), texts: texts.map((t) => t.sectionId), close: search.close };
};
const nothing = { cards: [], items: [], notes: [], texts: [], close: false };

describe("a search in the whole library", () => {
  it("finds an exhibit by its title and description, without its accents", () => {
    expect(find("cafe")).toEqual({ ...nothing, cards: ["b"] });
    expect(find("attic")).toEqual({ ...nothing, cards: ["a"] });
    expect(findInLibrary(all, "attic", true).cards[0]!.where).toBe("Description: Found in a dry attic");
  });
  it("finds an item by each of its words, those in a title first, and says what it found", () => {
    expect(find("may").items).toEqual(["a/o2", "a/o1"]);
    expect(findInLibrary(all, "may", true).items.map((i) => i.where)).toEqual([null, "Details: 3 May 1887"]);
  });
  it("finds a note by its text and tags, the whole phrase first, and no note of an exhibit that is not shown", () => {
    expect(find("brown ink").notes).toEqual(["n2", "n1"]);
    expect(find("#ink").notes).toEqual(["n1"]);
    expect(findInLibrary(all, "scale", true).notes[0]).toMatchObject({ exhibitSlug: "b", objectId: "o1", itemTitle: "Sheet three" });
  });
  it("finds titles before the notes are here, and guesses no typing mistake until then", () => {
    const titles = corpusOf(cards, images);
    expect(find("sheet", titles, false).items).toEqual(["a/o1", "b/o1"]);
    expect(find("harbuor", titles, false)).toEqual(nothing);
    expect(find("harbuor")).toEqual({ ...nothing, items: ["a/o2"], close: true });
    expect(find("scael")).toMatchObject({ notes: ["n3"], close: true });
  });
  it("finds the texts of an exhibit, those with the words in the title first, and its details, and none of an exhibit that is not shown", () => {
    expect(find("noon").texts).toEqual(["s2", "s1"]);
    expect(find("island")).toEqual({ ...nothing, texts: ["s1"] });
    expect(find("falk")).toEqual({ ...nothing, cards: ["a"] });
    expect(findInLibrary(all, "falk", true).cards[0]!.where).toBe("Details: Inês Falk");
  });
  it("finds an item and an exhibit by the credit, and says so", () => {
    const at = corpusOf(cards, images, [{ ...words[0]!, credit: "Tollmar Studio" }, words[1]!], [{ ...more[0]!, credit: "Tollmar heirs" }]);
    expect(find("tollmar", at)).toEqual({ ...nothing, cards: ["a"], items: ["a/o1"] });
    const { cards: [card], items: [item] } = findInLibrary(at, "tollmar", true);
    expect([card!.where, item!.where]).toEqual(["Credit: Tollmar heirs", "Credit: Tollmar Studio"]);
    expect(find("tollmar ink", at).notes).toEqual(["n1", "n2"]);
  });
  it("two sites in one gallery say no more than the lesser of them", () => {
    expect([lesser("whole", "items"), lesser("absent", "items"), lesser("whole", "failed"), lesser("whole", "whole"), lesser("whole", "no-credits")]).toEqual(["items", "absent", "failed", "whole", "no-credits"]);
  });
  it("finds what has words of the exhibit and of the item, the note or the text together, and not all that is in an exhibit by its name", () => {
    expect(find("letters sheet")).toEqual({ ...nothing, items: ["a/o1"] });
    expect(findInLibrary(all, "letters sister", true).items[0]!.where).toBe("Details: To her sister");
    expect(findInLibrary(all, "letters sheet", true).items[0]!.where).toBeNull();
    expect(find("letters sheet ink").notes).toEqual(["n1", "n2"]);
    expect(find("letters bridge").texts).toEqual(["s1"]);
    expect(find("letters")).toEqual({ ...nothing, cards: ["a"] });
    expect(find("letters harbour", corpusOf(cards, images), false).items).toEqual(["a/o2"]); // before the notes are here
  });
  it("without words finds nothing", () => expect(find(" ")).toEqual(nothing));
});
