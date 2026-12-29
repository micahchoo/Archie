import { describe, expect, it } from "vitest";
import { buildSearchFile } from "../publish/search-file.js";
import { valueParts, valueText } from "./given-value.js";
import { isMarkup, valueWords } from "./markup.js";

const HOME = `<span><a href="https://digital.bodleian.ox.ac.uk/objects/1/">View on Digital Bodleian</a></span>`;

it("a visitor's search reads the words of a value, on one line, and not its HTML", () => {
  const library = { id: "l", title: "L", exhibits: [{ id: "e", slug: "e", title: "E", metadata: [{ label: "Homepage", value: HOME }], objects: [{ id: "o", source: "a.jpg", label: "Page", summary: "<p>One</p><p>Two</p>" }] }] };
  const file = buildSearchFile(library as unknown as Parameters<typeof buildSearchFile>[0], () => [], "https://x/");
  expect([file.exhibits![0]!.words, file.items[0]!.words]).toEqual(["View on Digital Bodleian", "Page\nOne Two"]);
});

describe("a value that a museum gave, with HTML in it", () => {
  it("is its words, and each link", () => {
    expect(valueParts(HOME)).toEqual([{ text: "View on Digital Bodleian", href: "https://digital.bodleian.ox.ac.uk/objects/1/" }]);
    expect(valueParts(`<p>Held by <a target="_blank" href='https://a.example/?q=1&amp;r=2'><b>Bodley</b></a>, <i>Oxford</i></p>`)).toEqual([
      { text: "Held by " }, { text: "Bodley", href: "https://a.example/?q=1&r=2" }, { text: ", Oxford" },
    ]);
  });
  it("ends a line where the HTML does, and nowhere else", () => {
    expect(valueText("<p>One\n   line</p>\n<p>Two<br/>Three</p>")).toBe("One line\n\nTwo\nThree");
  });
  it("reads the characters that HTML writes with a name or a number", () => {
    expect(valueText("<p>Smith &amp; Sons&nbsp;&copy; &#233;t&#xE9; &lt;b&gt; &unknown; &#x110000;</p>")).toBe("Smith & Sons\u00a0© été <b> &unknown; &#x110000;");
  });
  it("has nothing that the standard says to remove", () => {
    expect(valueText(`<p>A<script>alert("</p>")</script><style>p{}</style><!-- <b>no</b> --><![CDATA[no]]><?no no?><form><input value="no"></form>B</p>`)).toBe("AB");
    for (const href of ["javascript:alert(1)", " java&#10;script:alert(1)", "data:text/html,x", "/relative"]) expect(valueParts(`<a href="${href}">Press</a>`)).toEqual([{ text: "Press" }]);
    expect(valueParts(`<a href="mailto:desk@a.example">Write</a>`)).toEqual([{ text: "Write", href: "mailto:desk@a.example" }]);
  });
  it("keeps the words of a picture, and a link that has only a picture", () => {
    expect(valueText(`<p><img src="https://a.example/l.png" alt="Logo"/> Bodley</p>`)).toBe("Logo Bodley");
    expect(valueParts(`<a href="https://a.example/"><img src="l.png"/></a>`)).toEqual([{ text: "https://a.example/", href: "https://a.example/" }]);
  });
  it("leaves a text without HTML as it is", () => {
    for (const text of ["<unknown>", "A <b>bold</b> word", "<b>Bold</b> word", "a < b > c", "1 &amp; 2", "Line\n  two ", "<Smith, J.>", "<>", ""]) {
      expect(isMarkup(text)).toBe(false);
      expect(valueText(text)).toBe(text);
    }
    expect(isMarkup(HOME)).toBe(true);
  });
  it("needs no element that ends", () => expect(valueText(`<img src="a.png" alt="Logo"/>`)).toBe("Logo"));
  it("reads the same words for a search when an attribute has a mark in it", () => {
    for (const read of [valueText, valueWords]) expect(read('<p>See <a title="a > b" href="https://a.org/">the mill</a></p>')).toBe("See the mill");
  });
  it("is quick with a text that never ends its marks", () => {
    const start = performance.now();
    for (const bad of ["<!--", "<", "<x ", "<a href=\"", "<script>", "<p ", "<a b", "<a \"' "]) for (const end of ["</p>", "<!-- >"]) for (const read of [valueText, valueWords]) read(`<p>${bad.repeat(80_000)}${end}`);
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});
