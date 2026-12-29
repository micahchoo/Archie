import { expect, it } from "vitest";
import type { JoinPlan } from "./library-join.js";
import { joinLines, joinedMessage, overMessage } from "./join-question.js";

const plan = (more: Partial<JoinPlan> = {}): JoinPlan => ({
  changes: true, joined: { meta: { exhibits: [] }, logs: {}, sections: {} }, media: [], exhibits: [], leftOut: [], items: [], notes: { came: 0, changed: 0, deleted: 0, back: 0 },
  review: { notes: 0, sections: 0 }, sections: 0, filled: [], differs: [], hidden: [], waits: [], ...more,
});
const lines = (more: Partial<JoinPlan>) => joinLines(plan(more), (slug) => slug.toUpperCase());
const media = (n: number) => Array.from({ length: n }, (_, i) => ({ item: `${i}`, from: "a", to: "a" }));

it("says what is new, and names the exhibits in a list", () => {
  expect(lines({ media: media(3), exhibits: [{ title: "Maps", exhibit: "maps" }], notes: { came: 1, changed: 0, deleted: 0, back: 0 } }))
    .toEqual([{ text: "New in your library: 1 exhibit, 3 items and 1 note.", list: ["Exhibit “Maps”"] }]);
});
it("names items that somebody can have removed on purpose: a few in the line, many in a list", () => {
  expect(lines({ items: [{ title: "Choir", item: "1" }] })).toEqual([{ text: "“Choir” comes into an exhibit that you have. If you removed it on purpose, remove it again after this.", mark: true }]);
  const many = lines({ items: ["A", "B", "C", ""].map((title) => ({ title, item: "x" })) })[0]!;
  expect([many.text.slice(0, 7), many.list, many.mark]).toEqual(["4 items", ["“A”", "“B”", "“C”", "“Untitled item”"], true]);
});
it("lists each detail that it fills, also of the library", () => {
  const filled = [{ title: "Choir", item: "1", exhibit: "a", fields: ["description", "credit"] }, { title: "Mill", fields: ["license"] }];
  expect(lines({ filled })).toEqual([{ text: "3 empty details are filled in.", list: ["“Choir”: description, credit", "The library: license"] }]);
});
it("says what waits, what does not come, and why", () => {
  expect(lines({ review: { notes: 2, sections: 1 } })[0]!.text).toBe("You both changed 2 notes and 1 section. They wait in Review, where you choose.");
  expect(lines({ leftOut: [{ title: "New", why: "items are here" }], waits: [{ title: "Choir", item: "1", exhibit: "a", text: "odd", why: "x" }] })).toEqual([
    { text: "The exhibit “New” does not come: all its items are in other exhibits here.", mark: true },
    { text: "1 note or section does not come: its picture was turned, and its place can't be turned with it.", list: ["“Choir” in “A”: odd"], mark: true },
  ]);
});
it("the line after it counts the same, and its end names the copy", () => {
  expect(joinedMessage(plan({ media: media(1), review: { notes: 1, sections: 0 }, filled: [{ title: "", fields: ["credit"] }] }), "bo.archie.zip")).toBe("Added “bo.archie.zip”: 1 item and 1 filled detail. 1 note waits in Review.");
  expect(joinedMessage(plan({ notes: { came: 0, changed: 1, deleted: 0, back: 0 } }), "bo")).toBe("Added “bo”.");
  expect(overMessage("bo", null)).not.toContain("file");
  expect(overMessage("bo", "mill.archie.zip")).toContain("is in the file “mill.archie.zip”.");
});
