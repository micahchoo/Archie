// After a join two exhibits can have one title. Where a person chooses between exhibits, each of the two has its address too.
import { createRawSnippet } from "svelte";
import { render } from "svelte/server";
import { expect, it } from "vitest";
import { asExhibitId, asLibraryId, asObjectId, type Library } from "@render/core";
import { buildCmdEntries } from "./cmdk-entry.js";
import { exhibitNames, namedExhibits } from "./exhibit-names.js";
import { flattenLibraryImages } from "./gallery-data.js";
import ZipExportFields from "./ZipExportFields.svelte";

const exhibits = [["map", "Map"], ["atlas", "Atlas"], ["map-2", "Map "], ["", ""]].map(([slug, title]) => ({ id: `ex-${slug}`, slug: slug!, title: title!, objects: [{ id: `o-${slug}`, source: "https://img/1.jpg", label: "Plate" }] }));

it("only a title that two exhibits have gets the address", () => {
  expect(exhibits.map(exhibitNames(exhibits))).toEqual(["Map (map)", "Atlas", "Map (map-2)", "Untitled exhibit"]);
});

it("the list of exhibits for a saved file tells them apart", () => {
  const actions = createRawSnippet(() => ({ render: () => "<i></i>" })), { body } = render(ZipExportFields, { props: { exhibits, actions } });
  expect([...body.matchAll(/class="cb-text[^>]*>([^<]*)/g)].map((m) => m[1])).toEqual(["Map (map)", "Atlas", "Map (map-2)", "Untitled exhibit"]);
});

it("All items and the found items and notes do too", () => {
  expect(flattenLibraryImages(exhibits).slice(0, 3).map((i) => i.exhibitTitle)).toEqual(["Map (map)", "Atlas", "Map (map-2)"]);
});

it("the list to link to does too, and the text of the link stays the title", () => {
  const library: Library = { id: asLibraryId("l"), exhibits: exhibits.slice(0, 3).map((e) => ({ ...e, id: asExhibitId(e.id), objects: e.objects.map((o) => ({ ...o, id: asObjectId(o.id) })) })) };
  const found = buildCmdEntries(library, () => [], { slug: "atlas" });
  expect(found.map((e) => [e.what, e.label, e.exhibitTitle])).toEqual([
    ["Exhibit", "Atlas", "Atlas"], ["Image", "Plate", "Atlas"],
    ["Exhibit (map)", "Map", "Map (map)"], ["Image", "Plate", "Map (map)"],
    ["Exhibit (map-2)", "Map", "Map (map-2)"], ["Image", "Plate", "Map (map-2)"],
  ]);
});

it("before a publish each exhibit that goes has its name on the screen, up to six", () => {
  expect(namedExhibits(["Our village"])).toBe("1 exhibit: “Our village”");
  expect(namedExhibits(["Map", "Atlas", "Draft"])).toBe("3 exhibits: “Map”, “Atlas” and “Draft”");
  expect(namedExhibits([..."abcdefgh"])).toBe("8 exhibits: “a”, “b”, “c”, “d”, “e”, “f” and 2 more");
});
