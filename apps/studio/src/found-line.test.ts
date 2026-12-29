import { expect, it } from "vitest";
import { searchFor } from "@render/core";
import { filterExhibits, flattenLibraryImages, whyItemFound } from "./gallery-data.js";
import type { ExhibitMeta } from "./store.js";
import { foundLine, searchItems, wordsToFind } from "./found-line.js";

const o = { label: "scan_02", summary: "A walk along the river, past the church and on to the old mill", metadata: [{ property: "dcterms:date", value: "3 May 1887" }, { property: "dcterms:creator", value: "Zoë Weaver" }] };
const why = (query: string) => foundLine(o, query, searchFor(query));

it("shows the words that were found, from near the place", () => expect(why("mill")).toBe("…n to the old mill"));
it("shows a short value as it is", () => { expect(why("1887")).toBe("3 May 1887"); expect(why("zoe")).toBe("Zoë Weaver"); });
it("says only where, when the words are in different fields", () => expect(why("zoe 1887")).toBe("found in its details"));
it("reads the words of a museum's HTML, and not its code", () => {
  const given = { label: "Page", summary: `<span>See <a href="https://a.example/">the mill</a></span>`, metadata: [{ property: "dcterms:date", value: "<span>3 May 1887</span>" }] };
  const line = (query: string) => foundLine(given, query, searchItems([wordsToFind(given)], query));
  expect([line("mill"), line("1887-05-03")]).toEqual(["See the mill", "3 May 1887"]);
  for (const code of ["span", "href", "example"]) expect(searchItems([wordsToFind(given)], code).finds(wordsToFind(given)), code).toBe(false);
  const e = { id: "e", slug: "e", title: "E", summary: given.summary, metadata: given.metadata, objects: [{ id: "o", source: "a.jpg", ...given }] } as unknown as ExhibitMeta;
  expect([filterExhibits([e], "href").length, filterExhibits([e], "mill").length]).toEqual([0, 1]);
  expect(whyItemFound(flattenLibraryImages([e])[0]!, "mill")).toBe("Description: See the mill");
});
it("finds the credit and the name of the author's file, and names both", () => {
  const photo = { label: "The quay", requiredStatement: { label: "Credit", value: "Tollmar Studio" }, fileName: "TA-0257 (2).tif" };
  const line = (query: string) => foundLine(photo, query, searchItems([wordsToFind(photo)], query));
  expect([line("tollmar"), line("ta-0257"), line("quay")]).toEqual(["Credit: Tollmar Studio", "File name: TA-0257 (2).tif", ""]);
  const e = { id: "e", slug: "e", title: "E", requiredStatement: { label: "Credit", value: "The parish" }, objects: [{ id: "o", source: "a.jpg", ...photo }] } as unknown as ExhibitMeta;
  const [im] = flattenLibraryImages([e]);
  expect([whyItemFound(im!, "tollmar"), whyItemFound(im!, "ta-0257")]).toEqual(["Credit: Tollmar Studio", "File name: TA-0257 (2).tif"]);
  expect(filterExhibits([e], "parish")).toHaveLength(1);
});
it("is silent when the name says it, or nothing is searched", () => { expect(why("scan")).toBe(""); expect(why(" ")).toBe(""); });
it("finds a date that was written in another way, and shows it as it is", () => {
  for (const [query, finds] of [["May 1887", true], ["1887-05-03", true], ["3.5.1887", false], ["June 1887", false]] as const) {
    expect(searchItems([wordsToFind(o)], query).finds(wordsToFind(o)), query).toBe(finds); // 3.5. can be March
  }
  expect(foundLine(o, "1887-05", searchItems([wordsToFind(o)], "1887-05"))).toBe("3 May 1887");
});
