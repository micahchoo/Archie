import { describe, expect, it } from "vitest";
import { asExhibitId, asLibraryId, asObjectId, type Library } from "@render/core";
import { buildCmdEntries } from "./cmdk-entry.js";
import { linksIn, placeOfLink, withLink, withoutLink } from "./note-links.js";

const LINK = "[DSC_1000](archie:a/#/o/o1)";

describe("withLink", () => {
  it("makes the link a word of its own, and leaves the caret after it", () => {
    expect(withLink("the leaf", 8, 8, LINK)).toEqual({ text: `the leaf ${LINK} `, caret: 10 + LINK.length });
    expect(withLink("see  here", 4, 4, LINK).text).toBe(`see ${LINK} here`);
    expect(withLink("see this.", 4, 8, LINK).text).toBe(`see ${LINK}.`);
    expect(withLink("(", 1, 1, LINK).text).toBe(`(${LINK} `);
    expect(withLink("", 0, 0, LINK).text).toBe(`${LINK} `);
  });
});

describe("withoutLink", () => {
  const without = (text: string, given?: string) => withoutLink(text, linksIn(text)[0]!, given);
  it("takes the name that Archie wrote, and the space that came with it", () => {
    expect(without(`See ${LINK} here.`, "DSC_1000")).toBe("See here.");
    expect(without(`See ${LINK}.`, "DSC_1000")).toBe("See .");
  });
  it("leaves words that the author wrote", () => {
    expect(without("See [the first leaf](archie:a/#/o/o1) here.", "DSC_1000")).toBe("See the first leaf here.");
    expect(without("See [the first leaf](archie:gone/) here.")).toBe("See the first leaf here.");
  });
});

describe("placeOfLink", () => {
  const library: Library = {
    id: asLibraryId("lib"),
    exhibits: [
      { id: asExhibitId("ex-a"), slug: "a", title: "Letters", objects: [{ id: asObjectId("o1"), source: "https://img/1.jpg", label: "DSC_1000" }], sections: [{ id: "s1", title: "Arrival", objectId: "o1" }] },
      { id: asExhibitId("ex-b"), slug: "b", title: "Maps", objects: [] },
    ],
  };
  const entries = buildCmdEntries(library, () => [], { slug: "a" });
  const place = (ref: string, open = "a") => placeOfLink(ref, library, entries, open);
  it("names the item, the exhibit, the section or the website", () => {
    expect(place("archie:a/#/o/o1")).toEqual({ name: "DSC_1000", what: "Image", where: "this exhibit" });
    expect(place("archie:a/#/o/o1", "b")?.where).toBe("Letters");
    expect(place("archie:b/")).toEqual({ name: "Maps", what: "Exhibit", where: "" });
    expect(place("archie:a/#/s/s1")).toEqual({ name: "Arrival", what: "Section", where: "this exhibit" });
    expect(place("https://example.org/x?y=1")).toEqual({ name: "example.org", what: "Website", where: "" });
  });
  it("is nowhere for a thing that is gone", () => {
    for (const ref of ["archie:gone/", "archie:a/#/o/o9", "archie:a/#/a/x", "archie:a/#/s/s9", "somewhere"]) expect(place(ref), ref).toBeNull();
  });
});
