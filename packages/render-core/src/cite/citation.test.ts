import { describe, it, expect } from "vitest";
import { apaText, citationFor, cslItemFor, citationText, cslName, yearOf, bibtexText } from "./citation.js";
import type { RightsFields } from "../model/model.js";

// V102 (Archie-3ea1). The CSL item is the part that must be RIGHT — it is the interchange format a
// reader pastes into Zotero — so most of these pin the field MAPPING (quire `page.js`'s shape), not
// the prose. The rendered string is built from the item, so testing it also guards the mapping.

// The real voynich shape: an institutional credit, a licence, and Dublin Core entries.
const voynich: RightsFields = {
  rights: "http://creativecommons.org/publicdomain/mark/1.0/",
  requiredStatement: {
    label: "Source",
    value: "Beinecke Rare Book & Manuscript Library, Yale University — MS 408 (public domain)",
  },
  metadata: [
    { property: "dcterms:subject", label: "Subject", value: "Beinecke MS 408 — the Voynich manuscript" },
    { property: "dcterms:date", label: "Date", value: "ca. 1404–1438" },
    { property: "dcterms:creator", label: "Creator", value: "Moseley, Christopher" },
    { property: "dcterms:publisher", label: "Publisher", value: "Beinecke Rare Book & Manuscript Library" },
  ],
};

describe("cslName", () => {
  it("takes the family name that the author put first, as a catalogue does", () => {
    expect(cslName("Moseley, Christopher")).toEqual({ family: "Moseley", given: "Christopher" });
    expect(cslName("van der Berg, Jan P.")).toEqual({ family: "van der Berg", given: "Jan P." });
  });

  it("leaves every other name as it is: the last word is not always a family name", () => {
    for (const name of ["Christopher Moseley", "Riverside Study Group", "Unknown scribe", "Inês Duarte"]) expect(cslName(name)).toEqual({ family: name });
    for (const name of ["Riverside Study Group, Fort Worth", "Smith, Jones, Brown", "Workshop, 1874"]) expect(cslName(name)).toEqual({ family: name });
  });

  it("keeps an INSTITUTION whole — CSL's literal-name case", () => {
    // "Beinecke Rare Book & Manuscript Library" split family-last would cite an author named
    // "Library", which is worse than not splitting at all.
    expect(cslName("Beinecke Rare Book & Manuscript Library")).toEqual({
      family: "Beinecke Rare Book & Manuscript Library",
    });
  });

  it("keeps a single-token name whole", () => {
    expect(cslName("Anonymous")).toEqual({ family: "Anonymous" });
  });

});

describe("apaText", () => {
  const apa = (creator: string, title = "The flood") => apaText(cslItemFor({ title, rights: { metadata: [{ property: "dcterms:creator", value: creator }] } }));
  it("turns only a name that is certainly a person's, and ends each part with one full stop", () => {
    expect(apa("Riverside Study Group")).toBe("Riverside Study Group. The flood.");
    expect(apa("Moseley, Christopher")).toBe("Moseley, C. The flood.");
    expect(apa("Harbour Works Co.", "Who rang the bell?")).toBe("Harbour Works Co. Who rang the bell?");
  });
});

describe("yearOf", () => {
  it("takes the first 4-digit year out of free text", () => {
    expect(yearOf("ca. 1404–1438")).toBe(1404);
  });

  it("is undefined rather than a guess when there is no year", () => {
    // A wrong year in a citation is worse than an absent one — no "n.d.", no fabrication.
    for (const bad of [undefined, "", "undated", "15th century"]) expect(yearOf(bad)).toBeUndefined();
  });
});

describe("cslItemFor — quire's field mapping", () => {
  it("maps Dublin Core onto author / publisher", () => {
    const item = cslItemFor({ title: "f1r", containerTitle: "Voynich folios", rights: voynich });
    expect(item.author).toEqual([{ family: "Moseley", given: "Christopher" }]);
    expect(item.publisher).toBe("Beinecke Rare Book & Manuscript Library");
    expect(item["container-title"]).toBe("Voynich folios");
  });

  it("has the year in which the website was published, and never that of the thing in the picture", () => {
    expect(cslItemFor({ title: "f1r", rights: voynich }).issued).toBeUndefined(); // the vellum is of 1404: the exhibit is not
    expect(cslItemFor({ title: "f1r", rights: voynich, publishedAt: "2026-12-28T10:00:00Z" }).issued).toEqual({ "date-parts": [[2026]] });
  });

  it("has the words of a credit and a name that came as HTML", () => {
    const item = cslItemFor({ title: "x", rights: { requiredStatement: { label: "S", value: '<p>Held by <a href="https://a.example/">Bodley</a></p>' }, metadata: [{ property: "dcterms:creator", value: "<span>Ada Lovelace</span>" }] } });
    expect([item.note, item.author]).toEqual(["Held by Bodley", [{ family: "Ada Lovelace" }]]);
  });

  it("carries the requiredStatement — a MUST-display credit must survive being pasted", () => {
    const item = cslItemFor({ title: "f1r", rights: voynich });
    expect(item.note).toBe(voynich.requiredStatement!.value);
    expect(item.rights).toBe("http://creativecommons.org/publicdomain/mark/1.0/");
  });

  it("carries the URL it is given and never invents one", () => {
    const withUrl = cslItemFor({ title: "f1r", url: "https://host/#/voynich/a/01KVPP7FN3KRAF8B45HJQKYSZG" });
    expect(withUrl.URL).toBe("https://host/#/voynich/a/01KVPP7FN3KRAF8B45HJQKYSZG");
    expect(cslItemFor({ title: "f1r" }).URL).toBeUndefined();
  });

  it("omits every field it has no source for", () => {
    // The bare case: an exhibit with no rights at all. Absent, not empty-string — an empty CSL field
    // renders as stray punctuation in every downstream formatter.
    const item = cslItemFor({ title: "Screenshots" });
    expect(item).toEqual({ id: "Screenshots", type: "graphic", title: "Screenshots" });
  });

  it("matches a verbatim entry by LABEL when it carries no property", () => {
    // Imported manifests routinely carry label-only metadata (Archie-c6bf's import mapping).
    const item = cslItemFor({ title: "x", rights: { metadata: [{ label: "Creator", value: "Lovelace, Ada" }] } });
    expect(item.author).toEqual([{ family: "Lovelace", given: "Ada" }]);
  });

  it("takes a narrative section as a chapter", () => {
    expect(cslItemFor({ title: "Section 3", type: "chapter" }).type).toBe("chapter");
  });
});

describe("citationText", () => {
  it("renders the full reference in order", () => {
    const { text } = citationFor({
      title: "f1r",
      containerTitle: "Voynich folios",
      url: "https://host/#/voynich/o/ex-voynich.o1",
      rights: voynich,
      publishedAt: "2026-12-28T10:00:00Z",
    });
    expect(text).toBe(
      "Christopher Moseley. “f1r.” Voynich folios. Beinecke Rare Book & Manuscript Library, 2026. " +
        "Beinecke Rare Book & Manuscript Library, Yale University — MS 408 (public domain). " +
        "http://creativecommons.org/publicdomain/mark/1.0/. " +
        "https://host/#/voynich/o/ex-voynich.o1",
    );
  });

  it("degrades to just the title when nothing else is known", () => {
    // No empty brackets, no "n.d.", nothing for the reader to delete.
    expect(citationText(cslItemFor({ title: "Screenshots" }))).toBe("“Screenshots.”");
  });

  it("does not double a full stop the credit already ends with", () => {
    const text = citationText(cslItemFor({ title: "x", rights: { requiredStatement: { label: "S", value: "© OSM contributors, ODbL." } } }));
    expect(text).toContain("© OSM contributors, ODbL.");
    expect(text).not.toContain("ODbL..");
  });

  it("does not double the mark at the end of a note that is a sentence", () => {
    expect(["She left.", "Who left?", "Left"].map((title) => citationText(cslItemFor({ title })))).toEqual(["“She left.”", "“Who left?”", "“Left.”"]);
    expect(apaText(cslItemFor({ title: "She left." }))).toBe("She left.");
  });

  it("is built FROM the CSL item, so the two cannot disagree", () => {
    const { csl, text } = citationFor({ title: "f1r", rights: voynich });
    expect(text).toBe(citationText(csl));
  });
});

describe("the reference of a part of an exhibit", () => {
  const flood: RightsFields = {
    rights: "http://creativecommons.org/licenses/by/4.0/",
    requiredStatement: { label: "Credit", value: "Tarrant County River Archive" },
    metadata: [{ property: "dcterms:creator", value: "Riverside Study Group" }],
  };
  const part = { title: "The first night", containerTitle: "The Flood of 1911" };
  const FLOOD = "Tarrant County River Archive. http://creativecommons.org/licenses/by/4.0/.";
  const BEINECKE = "Beinecke Rare Book & Manuscript Library, Yale University — MS 408 (public domain). http://creativecommons.org/publicdomain/mark/1.0/";

  it("a text of the exhibit has the exhibit's author, credit and licence", () => {
    const { csl, text } = citationFor({ ...part, rights: flood, type: "chapter" });
    expect(text).toBe(`Riverside Study Group. “The first night.” The Flood of 1911. ${FLOOD}`);
    expect(csl.rights).toBe(flood.rights);
  });
  it("a note that says who wrote it has that name first, and the exhibit's author with the exhibit", () => {
    const { csl, text } = citationFor({ ...part, authors: ["Odile Tarrant"], rights: flood });
    expect(text).toBe(`Odile Tarrant. “The first night.” In The Flood of 1911, by Riverside Study Group. ${FLOOD}`);
    expect(csl["container-author"]).toEqual([{ family: "Riverside Study Group" }]);
    expect(apaText(csl)).toBe("Odile Tarrant. The first night. In Riverside Study Group, The Flood of 1911.");
    expect(bibtexText(csl)).toContain("bookauthor = {{Riverside Study Group}}");
    expect(citationFor({ ...part, authors: ["Riverside Study Group"], rights: flood }).text).toBe(`Riverside Study Group. “The first night.” The Flood of 1911. ${FLOOD}`);
  });
  it("a note on an item with a credit of its own has that one first", () => {
    const { csl, text } = citationFor({ ...part, rights: flood, item: voynich });
    expect(text).toBe(`Riverside Study Group. “The first night.” The Flood of 1911. Item: ${BEINECKE}. Exhibit: ${FLOOD}`);
    expect(csl.rights).toBeUndefined(); // two licences: neither is the one of the whole reference
    expect(citationFor({ ...part, rights: flood, item: flood }).text).toBe(`Riverside Study Group. “The first night.” The Flood of 1911. ${FLOOD}`);
    expect(citationFor({ ...part, rights: {}, item: voynich }).text).toBe(`“The first night.” The Flood of 1911. Item: ${BEINECKE}.`);
  });
  it("an item has its own first, and the exhibit's under the exhibit's name: its author did not say that it is the item's", () => {
    expect(citationFor({ ...part, rights: {}, exhibit: flood }).text).toBe(`“The first night.” In The Flood of 1911, by Riverside Study Group. Exhibit: ${FLOOD}`);
    expect(citationFor({ ...part, rights: { rights: voynich.rights!, requiredStatement: voynich.requiredStatement! }, exhibit: flood }).text).toBe(`“The first night.” In The Flood of 1911, by Riverside Study Group. ${BEINECKE}. Exhibit: ${FLOOD}`);
    expect(citationFor({ ...part, rights: flood, exhibit: {} }).text).toBe(`Riverside Study Group. “The first night.” The Flood of 1911. ${FLOOD}`);
  });
});

describe("bibtexText", () => {
  it("groups an institutional author in braces BibTeX reads, not printed ones", () => {
    const bib = bibtexText({ id: "x", type: "graphic", title: "f1r", author: [{ family: "Yale University" }] });
    expect(bib).toContain("author = {{Yale University}}");
  });

  it("still escapes special characters inside each author name", () => {
    const bib = bibtexText({ id: "x", type: "graphic", title: "f1r", author: [{ family: "Rare Book & Manuscript Library" }, { given: "A_da", family: "Lovelace" }] });
    expect(bib).toContain("author = {{Rare Book \\& Manuscript Library} and A\\_da Lovelace}");
  });
});
