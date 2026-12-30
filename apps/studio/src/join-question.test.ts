import { expect, it } from "vitest";
import type { JoinPlan } from "./library-join.js";
import { choicesOf, joinLines, joinedMessage, overMessage } from "./join-question.js";

const plan = (more: Partial<JoinPlan> = {}): JoinPlan => ({
  changes: true, joined: { meta: { exhibits: [] }, logs: {}, sections: {} }, media: [], exhibits: [], leftOut: [], items: [], notes: { came: 0, back: 0 }, cameBy: {}, newer: [],
  review: { notes: 0, sections: 0, in: [] }, came: [], sections: 0, gone: [], deleted: [], kept: { notes: 0, sections: 0 }, readings: [], changed: [], unlisted: [], lacks: [], filled: [], differs: [], taken: [], hidden: [], reordered: [], isSameWork: false, turned: [], replaced: [], waits: [], returns: [], out: { notes: 0, sections: 0 }, addresses: [], history: { notes: 0, sections: 0 }, lastWork: "", ...more,
});
const lines = (more: Partial<JoinPlan>) => joinLines(plan(more), (slug) => slug.toUpperCase());
const media = (n: number) => Array.from({ length: n }, (_, i) => ({ item: `${i}`, from: "a", to: "a" }));

it("says what is new, and names the exhibits in a list", () => {
  expect(lines({ media: media(3), exhibits: [{ title: "Maps", exhibit: "maps" }], notes: { came: 1, back: 0 } }))
    .toEqual([{ text: "New in your library: 1 exhibit, 3 items and 1 note.", list: ["Exhibit “Maps”"] }]);
});
it("names items that somebody can have removed on purpose: a few in the line, many in a list", () => {
  expect(lines({ items: [{ title: "Choir", item: "1" }] })).toEqual([{ text: "“Choir” comes into an exhibit that you have. If you removed it on purpose, remove it again after this.", mark: true }]);
  const many = lines({ items: ["A", "B", "C", ""].map((title) => ({ title, item: "x" })) })[0]!;
  expect([many.text.slice(0, 7), many.list, many.mark]).toEqual(["4 items", ["“A”", "“B”", "“C”", "“Untitled item”"], true]);
});
it("names an exhibit that somebody can have removed on purpose, when the two are copies of one library", () => {
  const maps = { title: "Maps", exhibit: "maps" };
  expect(lines({ exhibits: [maps], isSameWork: true })[1]).toEqual({ text: "The exhibit “Maps” comes into your library. If you removed it on purpose, remove it again after this.", mark: true });
  expect(lines({ exhibits: [maps] })).toHaveLength(1);
  expect(lines({ exhibits: [maps, maps, maps, maps], isSameWork: true })[1]).toEqual({ text: "4 exhibits come into your library. If you removed some on purpose, remove them again after this.", list: ["“Maps”", "“Maps”", "“Maps”", "“Maps”"], mark: true });
});
it("says that another order does not come by itself, with a choice for each", () => {
  const maps = { title: "Maps", exhibit: "maps", key: "m" };
  expect(lines({ reordered: [maps, { title: "Mill", key: "l" }] }).map((l) => [l.text, l.keep?.keys])).toEqual([["The items of “Maps” are in another order there. Yours stays.", ["m"]], ["The exhibits are in another order there. Yours stays.", ["l"]]]);
  expect(lines({ reordered: [maps, maps, maps, maps] })).toMatchObject([{ text: "The items of 4 exhibits are in another order there. Yours stay.", list: ["“Maps”", "“Maps”", "“Maps”", "“Maps”"], keep: { all: "Take their order for all of them" } }]);
});
it("lists each detail that it fills, also of the library", () => {
  const filled = [{ title: "Choir", item: "1", exhibit: "a", fields: ["description", "credit"] }, { title: "Mill", fields: ["licence"] }];
  expect(lines({ filled })).toEqual([{ text: "3 empty details are filled in.", list: ["“Choir”: description, credit", "The library: licence"] }]);
});
const differing = (field: string, mine: string, theirs: string) => ({ title: "Choir", item: "1", exhibit: "a", key: field, field, mine, theirs });
it("says how many details are not the same, and counts those that were taken", () => {
  expect(lines({ differs: [differing("title", "A", "B")] })).toEqual([{ text: "1 detail is not the same in the two libraries. Yours stays, unless you take the other one below." }]);
  expect(lines({ differs: [differing("title", "A", "B"), differing("credit", "A", "B")] })[0]!.text).toBe("2 details are not the same in the two libraries. Yours stay, unless you take the other ones below.");
  expect(joinedMessage(plan({ taken: [{ title: "Choir", item: "1", fields: ["title", "credit"] }] }), "bo", String)).toBe("Added “bo”: 2 of its details in place of yours.");
});
it("shows the two values of a detail as a person reads them", () => {
  const shown = (field: string, mine: string, theirs: string) => { const { of, mine: a, theirs: b } = choicesOf([differing(field, mine, theirs)])[0]!; return [of, a, b]; };
  expect(shown("licence", "http://creativecommons.org/licenses/by/4.0/", "https://my.example/terms")).toEqual(["“Choir”: licence", "CC BY 4.0", "https://my.example/terms"]);
  expect(shown("description", "**Old** [mill](archie:a/#/o/1)", "New mill")).toEqual(["“Choir”: description", "Old mill", "New mill"]);
  // Without the marks these would look the same.
  expect(shown("description", "**Old** mill", "Old mill")).toEqual(["“Choir”: description", "**Old** mill", "Old mill"]);
  expect(choicesOf([{ title: "Mill", key: "k", field: "title", mine: "Mill", theirs: "Big mill" }])[0]!.of).toBe("The library: title");
});
it("a long text is shown from where the two begin to differ", () => {
  const start = "word ".repeat(100), [choice] = choicesOf([differing("description", `${start}ends here.`, `${start}stops there.`)]);
  expect(choice!.short!.mine).toMatch(/^…(word )+ends here\.$/);
  expect(choice!.short!.theirs).toMatch(/^…(word )+stops there\.$/);
  expect(choice!.mine).toBe(`${start}ends here.`);
  expect(choicesOf([differing("title", "A", "B")])[0]!.short).toBeUndefined();
});
it("says what waits, what does not come, and why", () => {
  expect(lines({ review: { notes: 2, sections: 1, in: ["maps"] } })[0]!.text).toBe("You both changed 2 notes and 1 section. They wait in Review, in the exhibit “MAPS”, where you choose.");
  expect(lines({ review: { notes: 1, sections: 1, in: ["a", "b"] } })[0]!.text).toContain("in the exhibits “A” and “B”");
  expect(lines({ review: { notes: 5, sections: 0, in: ["a", "b", "c", "d"] } })[0]).toMatchObject({ text: expect.stringContaining("in 4 exhibits"), list: ["“A”", "“B”", "“C”", "“D”"] });
  expect(lines({ leftOut: [{ title: "New", why: "items are here" }], waits: [{ title: "Choir", item: "1", exhibit: "a", text: "odd", why: "x" }] })).toEqual([
    { text: "The exhibit “New” does not come: all its items are in other exhibits here.", mark: true },
    { text: "1 note or section does not come: its picture was turned, and its place can't be turned with it.", list: ["“Choir” in “A”: odd"], mark: true },
  ]);
});
it("says that a turn does not come, whoever made it", () => {
  const choir = { title: "Choir", item: "1", exhibit: "a" };
  expect(lines({ turned: [choir] })).toEqual([{ text: "“Choir” is turned another way there. It stays as it is here, and notes and sections that come are put in the right place on it." }]);
  expect(lines({ turned: [choir, choir, choir, choir] })).toEqual([{ text: "4 items are turned another way there. They stay as they are here, and notes and sections that come are put in the right place on them.", list: ["“Choir”", "“Choir”", "“Choir”", "“Choir”"] }]);
});
it("says that another file does not come", () => {
  const choir = { title: "Choir", item: "1", exhibit: "a" };
  expect(lines({ replaced: [choir] })).toEqual([{ text: "“Choir” has another file there. The one here stays, and notes and sections that come are put in the right place on it." }]);
  expect(lines({ replaced: [choir], waits: [{ ...choir, text: "odd", why: "x" }] })[1]!.text).toBe("1 note or section does not come: its picture is another one there, and its place can't be brought over.");
});
it("the line after it counts the same, and its end names the copy", () => {
  expect(joinedMessage(plan({ media: media(1), review: { notes: 1, sections: 0, in: ["maps"] }, filled: [{ title: "", fields: ["credit"] }] }), "bo.archie.zip", () => "Maps")).toBe("Added “bo.archie.zip”: 1 item and 1 filled detail. 1 note waits in Review, in the exhibit “Maps”.");
  expect(joinedMessage(plan({ notes: { came: 0, back: 0 } }), "bo", String)).toBe("Added “bo”.");
  expect(overMessage("bo", null)).not.toContain("file");
  expect(overMessage("bo", "mill.archie.zip")).toContain("is in the file “mill.archie.zip”.");
});
it("names what goes, what changes, what leaves the gallery, and an item without its file", () => {
  const section = (title: string) => ({ title, exhibit: "maps", section: true as const });
  expect(lines({ gone: [{ title: "Choir", exhibit: "maps", item: "1", note: "It is old" }], changed: [section("Third")], unlisted: [{ title: "Plans", exhibit: "p" }], lacks: [{ title: "Choir", exhibit: "maps", item: "1" }] })).toEqual([
    { text: "The note “It is old” in “MAPS” goes, because it was deleted there.", mark: true },
    { text: "The section “Third” in “MAPS” gets the newer version from there." },
    { text: "Not in the public gallery after this, as it is there: “Plans”.", mark: true },
    { text: "“Choir” comes without its picture or recording: it is missing there.", mark: true },
  ]);
  const many = lines({ gone: ["A", "B", "", "D"].map(section) })[0]!;
  expect(many).toEqual({ text: "4 sections go, because they were deleted there.", list: [...["The section “A”", "The section “B”", "A section without a title", "The section “D”"].map((s) => `${s} in “MAPS” goes, because it was deleted there.`)], mark: true });
});
it("says who deleted what, whose it was, and offers it back", () => {
  const note = <T extends object>(more: T) => ({ title: "Choir", exhibit: "maps", item: "1", note: "It is old", wrote: "Bo", ...more });
  expect(lines({ gone: [note({ by: "Cem", key: "k" })] })).toEqual([{ text: "The note “It is old” by Bo in “MAPS” goes, because Cem deleted it there.", mark: true, keep: { act: "Keep it", all: "", keys: ["k"] } }]);
  const [others, own] = lines({ deleted: [note({ by: "you", key: "a", where: "here" as const }), note({ by: "Cem", key: "b", where: "there" as const })] });
  expect(others).toEqual({ text: "The note “It is old” by Bo in “MAPS” does not come, because Cem deleted it.", mark: true, keep: { act: "Bring it back", all: "", keys: ["b"] } });
  expect([own!.text, own!.mark]).toEqual(["The note “It is old” by Bo in “MAPS” does not come, because you deleted it.", undefined]);
  const [many] = lines({ deleted: ["a", "b", undefined, "d"].map((key) => note({ where: "there" as const, ...(key ? { key } : {}) })) });
  expect([many!.text, many!.list!.length, many!.keep]).toEqual(["4 notes do not come, because they were deleted.", 4, { act: "Bring it back", all: "Bring all of them back", keys: ["a", "b", undefined, "d"] }]);
});
it("says who wrote the notes that come, and the words of each that changes", () => {
  const came = (cameBy: Record<string, number>) => lines({ notes: { came: Object.values(cameBy).reduce((a, b) => a + b), back: 0 }, cameBy })[0]!.text;
  expect(came({ Bo: 4 })).toBe("New in your library: 4 notes. The notes are by Bo.");
  expect(came({ Bo: 1, Cem: 3, "": 1 })).toBe("New in your library: 5 notes. Of the notes, 3 are by Cem, 1 is by Bo and 1 has no name.");
  expect(came({ "": 2 })).toBe("New in your library: 2 notes.");
  const mill = { title: "Mill", exhibit: "maps", item: "1", note: "The wheel is gone", wrote: "Anna" };
  expect(lines({ newer: [{ ...mill, next: "The wheel is NOT gone", by: "Emil" }, { ...mill, next: mill.note }] })).toEqual([{ text: "2 notes get the newer version from there.",
    list: ["“Mill”: “The wheel is gone” by Anna becomes “The wheel is NOT gone” by Emil.", "“Mill”: “The wheel is gone” by Anna keeps its words. Its tags, its place or its reading changed."] }]);
});
it("names what comes back, with the choice to leave it out", () => {
  const n = { title: "Mill", exhibit: "maps", item: "1", note: "The wheel", wrote: "Ines", by: "you", key: "k" };
  expect(lines({ returns: [n] })).toEqual([{ text: "The note “The wheel” by Ines in “MAPS” comes back: you deleted it, and it was kept there.", mark: true, keep: { act: "Leave it out", all: "", keys: ["k"] } }]);
  expect(lines({ returns: [n, n, n, { ...n, by: "Olga" }] })[0]).toMatchObject({ text: "4 notes come back: they were deleted here, and kept there.", keep: { all: "Leave all of them out" } });
});
it("says which addresses are not the same, and offers their order", () => {
  expect(lines({ addresses: [{ title: "Maps", exhibit: "maps", theirs: "old-maps" }] })).toEqual([{ text: "The address of “Maps” is “old-maps” there, and “maps” here. Yours stays. When both of you publish it, each website has it at another address." }]);
  expect(lines({ reordered: [{ title: "Maps", exhibit: "maps", key: "o" }] })).toEqual([{ text: "The items of “Maps” are in another order there. Yours stays.", keep: { act: "Take their order", all: "", keys: ["o"] } }]);
  expect(lines({ reordered: [{ title: "L", key: "l" }] })).toEqual([{ text: "The exhibits are in another order there. Yours stays.", keep: { act: "Take their order", all: "", keys: ["l"] } }]);
});
it("says it when only the history of something comes", () => {
  expect(lines({ history: { notes: 2, sections: 1 } })).toEqual([{ text: "Earlier versions of 2 notes and 1 section come into their history. Nothing that you see changes." }]);
});
it("the line after it says what went and what came back too", () => {
  const n = { title: "Mill", exhibit: "maps", item: "1", note: "x" }, s = { title: "S", exhibit: "maps", section: true as const };
  const said = (more: Partial<JoinPlan>) => joinedMessage(plan(more), "b.zip", (slug) => slug);
  expect(said({ notes: { came: 1, back: 0 }, gone: [n, s], newer: [{ ...n, next: "y" }] })).toBe("Added “b.zip”: 1 note and 1 newer note. 1 note and 1 section went.");
  expect(said({ returns: [n, n], out: { notes: 1, sections: 0 } })).toBe("Added “b.zip”. 2 notes came back. 1 note is left out.");
});
