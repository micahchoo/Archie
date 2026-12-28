import { describe, expect, it } from "vitest";
import type { ExhibitCard, ImageIndexEntry, SearchItem } from "@render/core";
import { corpusOf, findInLibrary } from "./library-search.js";

const cards: ExhibitCard[] = [{ slug: "a", title: "Letters", description: "Found in a dry attic", order: 0 }, { slug: "b", title: "Café maps", order: 1 }];
const images: ImageIndexEntry[] = [{ exhibitSlug: "a", objectId: "o1", title: "Sheet one" }, { exhibitSlug: "a", objectId: "o2", title: "Harbour in May" }, { exhibitSlug: "b", objectId: "o1", title: "Sheet three" }];
const words: SearchItem[] = [
  { exhibitSlug: "a", objectId: "o1", words: "Sheet one\nTo her sister\n3 May 1887", notes: [{ id: "n1", text: "The ink is brown here", tags: ["ink"] }, { id: "n2", text: "Brown ink" }] },
  { exhibitSlug: "a", objectId: "o2", words: "Harbour in May" },
  { exhibitSlug: "b", objectId: "o1", words: "Sheet three", notes: [{ id: "n3", text: "A scale bar" }] },
  { exhibitSlug: "gone", objectId: "o9", words: "Ink", notes: [{ id: "n9", text: "ink" }] },
];
const all = corpusOf(cards, images, words);
const find = (query: string, corpus = all, guess = true) => {
  const { search, cards, items, notes } = findInLibrary(corpus, query, guess);
  return { cards: cards.map((c) => c.of.slug), items: items.map((i) => `${i.of.exhibitSlug}/${i.of.objectId}`), notes: notes.map((n) => n.id), close: search.close };
};
const nothing = { cards: [], items: [], notes: [], close: false };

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
  it("without words finds nothing", () => expect(find(" ")).toEqual(nothing));
});
