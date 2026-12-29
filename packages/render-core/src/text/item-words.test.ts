import { describe, it, expect } from "vitest";
import { itemWords, whereFound } from "./item-words.js";
import { valueText } from "./given-value.js";
import { valueWords } from "./markup.js";
import { searchIn } from "./match.js";

describe("itemWords", () => {
  it("gives the title, the description and every detail value, one on each line, as written", () => {
    expect(itemWords({
      label: "Été at the Harbour", summary: "Two boats.",
      metadata: [{ value: "1887" }, { value: "Boats" }, { value: "Harbours" }],
    })).toBe("Été at the Harbour\nTwo boats.\n1887\nBoats\nHarbours");
  });

  it("leaves no empty line for what an item does not have", () => {
    expect(itemWords({ label: "Letter" })).toBe("Letter");
    expect(itemWords({ label: "Letter", summary: "", metadata: [{ value: "" }, { value: "1890" }] })).toBe("Letter\n1890");
  });

  it("has the words of a museum's HTML, each value on one line, and none of its code", () => {
    const item = { label: "Page", summary: `<p>Held by <a href="https://a.example/">Bod<b>ley</b></a></p>\n<p>Smith &amp; Sons<br/>&#233;t&eacute;</p>`,
      metadata: [{ value: `<span><!-- <b>no</b> --><script>let no = "<i>";</script>MS 1</span>` }, { value: "<unknown>" }, { value: "a <b> c" }] };
    expect(itemWords(item)).toBe("Page\nHeld by Bodley Smith & Sons ét&eacute;\nMS 1\n<unknown>\na <b> c");
    expect(whereFound(item, "sons")).toBe("Description: Held by Bodley Smith & Sons ét&eacute;");
    expect(whereFound(item, "href")).toBeNull();
    for (const value of [item.summary, item.metadata[0]!.value]) expect(valueWords(value)).toBe(valueText(value).replace(/\s+/g, " ")); // what a person reads
  });

  it("lets a search find an item by a date that is only in its details", () => {
    const words = itemWords({ label: "Letter", metadata: [{ value: "3 May 1887" }] });
    expect(searchIn([words], "1887").finds(words)).toBe(true);
  });
});

describe("whereFound", () => {
  const letter = { label: "Letter to Ada", summary: `${"Two sheets of thin paper, ".repeat(4)}with a pressed fern`, metadata: [{ property: "dcterms:date", value: "3 May 1887" }, { label: "Box", value: "12" }] };
  it("says which detail has the words that the title has not", () => {
    expect(whereFound(letter, "1887")).toBe("Date: 3 May 1887");
    expect(whereFound(letter, "12")).toBe("Box: 12");
    expect(whereFound(letter, "ada 1887")).toBe("Date: 3 May 1887");
    expect(whereFound(letter, "fern")).toBe("Description: … thin paper, with a pressed fern");
  });
  it("names the credit, which stands beside the picture", () => {
    const photo = { label: "Quay", requiredStatement: { label: "Attribution", value: "Tollmar Studio" } };
    expect(itemWords(photo)).toBe("Quay\nTollmar Studio");
    expect(whereFound(photo, "tollmar")).toBe("Credit: Tollmar Studio");
  });
  it("says nothing when the title has them all, or nothing was typed", () => {
    expect(whereFound(letter, "ada letter")).toBeNull();
    expect(whereFound(letter, " ")).toBeNull();
  });
});
