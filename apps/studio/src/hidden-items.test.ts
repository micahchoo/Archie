import { describe, expect, it } from "vitest";
import { publicLibrary, asExhibitId, asLibraryId, asObjectId, type Library } from "@render/core";
import { detailsAct, type DetailsOf, type DetailsPatches } from "./details-edits.js";
import { patchObjectsIn } from "./library-meta-reducers.js";
import type { LibraryMeta, ObjectMeta } from "./store.js";
import { depositLeavesOutText, emptyExhibitsText, hiddenAct, hiddenStayText, hidePatches, lostLinksText, stillHasThemText } from "./hidden-items.js";

/** The items of one exhibit, changed by the store's own reducer. */
function itemsOf(objects: Pick<ObjectMeta, "id" | "label" | "hidden">[]) {
  let meta: LibraryMeta = { exhibits: [{ id: "e", slug: "e", title: "E", objects: objects as ObjectMeta[] }] };
  const items = () => meta.exhibits[0]!.objects;
  const of: DetailsOf = { now: () => new Map(items().map((o) => [o.id, o])), put: (patches) => { meta = patchObjectsIn(meta, "e", patches); }, many: "items", offer: () => {}, show: () => {} };
  const were = (ids: string[]): DetailsPatches => new Map(items().filter((o) => ids.includes(o.id)).map((o) => [o.id, { label: o.label, hidden: o.hidden }]));
  return { of, items, were, put: of.put, hidden: () => items().filter((o) => o.hidden).map((o) => o.id) };
}

const titles = ["Letter", "Map", "Portrait"];
describe("hide items from visitors", () => {
  it("changes only the chosen items, says where they still are, and one Undo brings back what was there before", () => {
    const store = itemsOf([{ id: "1", label: "Letter" }, { id: "2", label: "Map", hidden: true }, { id: "3", label: "Portrait" }]);
    const were = store.were(["1", "2"]);
    store.put(hidePatches(["1", "2"], true));
    expect(store.hidden()).toEqual(["1", "2"]);
    const act = detailsAct(store.of, were, hiddenAct(["Letter"], true))!;
    expect(act.message()).toBe("“Letter” is hidden from visitors. What you published before still has it, until you publish there again.");
    void act.undo();
    expect(store.hidden()).toEqual(["2"]); // it was hidden before
    store.put(hidePatches(["2"], false));
    expect(store.items()[1]).toEqual({ id: "2", label: "Map" }); // no field is left
  });
  it("speaks of many, and of showing them again", () => {
    expect(hiddenAct(titles, true)).toBe("3 items are hidden from visitors. What you published before still has them, until you publish there again.");
    expect(hiddenAct(titles, false)).toBe("Visitors see 3 items again after your next publish.");
    expect(hiddenAct(["Map"], false)).toBe("Visitors see “Map” again after your next publish.");
  });
});

describe("what a publish says of hidden items", () => {
  const o = (id: string, label: string, hidden = true) => ({ id: asObjectId(id), source: "s", label, ...(hidden ? { hidden: true as const } : {}) });
  const library: Library = { id: asLibraryId("l"), title: "L", exhibits: [
    { id: asExhibitId("a"), slug: "a", title: "Letters", summary: "See [the letter](archie:b/#/o/1)", objects: [o("9", "Shown", false)] },
    { id: asExhibitId("b"), slug: "b", title: "Post", objects: [o("1", "Letter"), o("2", "Map")] },
  ] };
  const { hidden } = publicLibrary(library, () => []);
  const none = publicLibrary({ ...library, exhibits: [library.exhibits[0]!] }, () => []).hidden;
  it("how many stay here", () => {
    expect(hiddenStayText(hidden)).toBe("2 hidden items stay here. Visitors get nothing of them.");
    expect(hiddenStayText({ ...hidden, items: hidden.items.slice(1) })).toBe("1 hidden item stays here. Visitors get nothing of it.");
    expect(hiddenStayText(none)).toBeNull();
  });
  it("which links lose their place", () => {
    expect(lostLinksText(hidden)).toBe("1 link leads to a hidden item. Visitors see its words without the link: “the letter” in “Letters”.");
    expect(lostLinksText(none)).toBeNull();
  });
  it("which exhibit has nothing to show", () => {
    expect(emptyExhibitsText(hidden)).toBe("“Post” goes online without any item, because all of its items are hidden.");
    expect(emptyExhibitsText(none)).toBeNull();
  });
  it("that a deposit does not have them", () => {
    expect(depositLeavesOutText(hidden)).toBe("Archives show what they get, so your 2 hidden items are not in this copy.");
    expect(depositLeavesOutText(none)).toBeNull();
  });
  it("that a copy to work on has them", () => {
    expect(stillHasThemText(hidden)).toBe("This copy has your 2 hidden items too. Give it only to people who may see them, and do not put it on a website.");
    expect(stillHasThemText(none)).toBeNull();
  });
});
