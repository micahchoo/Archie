import { describe, expect, it } from "vitest";
import { publicLibrary, asExhibitId, asLibraryId, asObjectId, type Library } from "@render/core";
import { detailsAct, type DetailsOf, type DetailsPatches } from "./details-edits.js";
import { patchObjectsIn } from "./library-meta-reducers.js";
import type { LibraryMeta, ObjectMeta } from "./store.js";
import { hiddenAct, hiddenFileNames, hidePatches, namedAfterHidden, stillNamed } from "./hidden-items.js";
import { depositLeavesOutText, emptyExhibitsText, sectionsAboutHidden, hiddenStayText, lostLinksText, sectionsStayText, stillHasThemText } from "./hidden-texts.js";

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
    expect(act.message()).toBe("“Letter” is hidden from visitors. What you published before has it until you publish there again; GitHub keeps older versions even then.");
    void act.undo();
    expect(store.hidden()).toEqual(["2"]); // it was hidden before
    store.put(hidePatches(["2"], false));
    expect(store.items()[1]).toEqual({ id: "2", label: "Map" }); // no field is left
  });
  it("speaks of many, and of showing them again", () => {
    expect(hiddenAct(titles, true)).toBe("3 items are hidden from visitors. What you published before has them until you publish there again; GitHub keeps older versions even then.");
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
    expect(hiddenStayText(hidden)).toBe("2 hidden items stay here: visitors do not get their pictures, their details or their notes.");
    expect(hiddenStayText({ ...hidden, items: hidden.items.slice(1) })).toBe("1 hidden item stays here: visitors do not get its picture, its details or its notes.");
    expect(hiddenStayText(hidden, true)).toBe("2 hidden items are not in the copies for visitors.");
    expect(hiddenStayText(none)).toBeNull();
  });
  it("which sections about one keep their words", () => {
    expect(sectionsStayText({ ...hidden, sections: [{ exhibitSlug: "b", sectionId: "s", title: "The night" }] })).toBe("1 section is about a hidden item. Visitors still read its title and text: “The night”.");
    expect(sectionsStayText(hidden)).toBeNull();
  });
  it("the same before a publish, from the library as Studio has it: of all hidden items, or only of these", () => {
    const told: Library = { ...library, exhibits: library.exhibits.map((e) => ({ ...e, sections: e.objects.map((item) => ({ id: `s-${item.id}`, title: item.label, objectId: item.id })) })) };
    const all = sectionsAboutHidden(told.exhibits);
    expect(all).toEqual(publicLibrary(told, () => []).hidden.sections);
    expect(all.map((s) => s.title)).toEqual(["Letter", "Map"]);
    expect(sectionsAboutHidden(told.exhibits, (slug, id) => slug === "b" && id === "2").map((s) => s.title)).toEqual(["Map"]);
    expect(sectionsStayText({ sections: [{ exhibitSlug: "b", sectionId: "s", title: "" }] })).toBe("1 section is about a hidden item. Visitors still read its title and text: “Untitled”.");
  });
  it("which links lose their place", () => {
    expect(lostLinksText(hidden)).toEqual({ says: "1 link to a hidden item becomes plain text.", links: ["“the letter” in “Letters”"] });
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

describe("an exhibit that still has the name of a hidden file", () => {
  const ID = "01KX0000000000000000000001";
  const made = (title: string, slug: string, more: object = {}) => ({ slug, title, objects: [{ id: ID, source: `/assets/${ID}-Letter_Elm.JPG`, hidden: true as const }, { id: "2", source: "/assets/2-map.png" }], ...more });
  type Exhibit = ReturnType<typeof made>;
  /** `others`: the rest of the library. */
  const said = (e: Parameters<typeof namedAfterHidden>[0] & Parameters<typeof hiddenFileNames>[0][number], ...others: Pick<Exhibit, "objects">[]) => { const n = namedAfterHidden(e, hiddenFileNames([e, ...others])); return n && stillNamed(n); };
  it("says which of its names it is", () => {
    expect(said(made("Letter_Elm", "letter-elm"))).toBe("The title and the address of “Letter_Elm” are still the name of a hidden file. Visitors see them.");
    expect(said(made("letter elm", "post"))).toBe("The title of “letter elm” is still the name of a hidden file. Visitors see it.");
    expect(said(made("Post", "letter-elm-2"))).toBe("The address of “Post” is still the name of a hidden file: letter-elm-2. Visitors see it.");
    expect(said(made("Post", "post", { sections: [{ id: "s", title: "Letter_Elm" }] }))).toBe("The title of the section “Letter_Elm” is still the name of a hidden file. Visitors see it.");
  });
  it("knows the address that this Archie or an earlier one made from the name", () => {
    for (const slug of ["strasse", "stra-e"]) expect(said({ slug, title: "Post", objects: [{ id: "1", label: "Own", source: "/assets/1-Stra_e.jpg", fileName: "Straße.jpg", hidden: true }] }), slug).toContain("The address of “Post”");
  });
  it("knows a name in another script, which an import stores as lines, by the title that the item got from it", () => {
    expect(said({ slug: "exhibit", title: "手紙", objects: [{ id: "1", label: "手紙", source: "/assets/1-__.jpg", hidden: true }] })).toBe("The title of “手紙” is still the name of a hidden file. Visitors see it.");
  });
  it("knows it by the name that the file had, also when the item has another title", () => {
    expect(said({ slug: "exhibit", title: "手紙", objects: [{ id: "1", label: "Own", source: "/assets/1-__.jpg", fileName: "手紙.jpg", hidden: true }] })).toBe("The title of “手紙” is still the name of a hidden file. Visitors see it.");
  });
  it("says nothing when no name is left, or when the item is shown or has no file of its own", () => {
    expect(said(made("Post", "post"))).toBeNull();
    expect(said(made("map", "map"))).toBeNull();
    expect(said({ slug: "exhibit", title: "日本", objects: [{ id: "1", label: "手紙", source: "/assets/1-__.jpg", hidden: true }] })).toBeNull();
    expect(said({ slug: "", title: "日本", objects: [{ id: "1", source: "/assets/1-手紙.jpg", hidden: true }] })).toBeNull();
    expect(said({ slug: "info", title: "info", objects: [{ id: "1", source: "https://iiif.example/1/info.json", hidden: true }] })).toBeNull();
  });
  it("still knows it when the hidden item is in another exhibit now, moved there or from a join", () => {
    const { objects, ...left } = made("Letter_Elm", "letter-elm"), [gone, ...rest] = objects;
    expect(said({ ...left, objects: rest }, { objects: [gone!] })).toBe("The title and the address of “Letter_Elm” are still the name of a hidden file. Visitors see them.");
    // The name was taken there, so the file got an id more before its name.
    for (const more of [ID, `${ID}-2`, "01KX0000000000000000000009"]) expect(said({ ...left, objects: [] }, { objects: [{ ...gone!, source: `/assets/${more}-${ID}-Letter_Elm.JPG` }] })).toContain("still the name of a hidden file");
    expect(said({ ...left, objects: [] }, { objects: [{ ...gone!, hidden: undefined as never }] })).toBeNull(); // shown there
  });
  it("reads the items of the library once, however many exhibits ask", () => {
    let reads = 0;
    const objects = Array.from({ length: 5000 }, (_, i) => ({ id: `${i}`, get source() { reads++; return `/assets/${i}-scan ${i}.jpg`; }, hidden: true as const }));
    const names = hiddenFileNames([{ objects }]), once = reads;
    const named = objects.filter((_, i) => namedAfterHidden({ slug: `e${i}`, title: i % 2 ? `Scan ${i}` : "Own" }, names));
    expect([named.length, reads]).toEqual([2500, once]);
  });
  it("is in the line after hiding, for the items that go now", () => {
    const exhibit = made("map", "post");
    expect(hiddenAct(["Map"], true, namedAfterHidden(exhibit, hiddenFileNames([exhibit], ["2"])))).toContain("The title of “map” is still the name of a hidden file.");
    expect(hiddenAct(["Map"], false, namedAfterHidden(exhibit, hiddenFileNames([exhibit], ["2"])))).not.toContain("file");
  });
});
