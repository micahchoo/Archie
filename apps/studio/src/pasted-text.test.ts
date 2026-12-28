// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { markdownOfHtml } from "./pasted-text.js";

describe("what is pasted into a passage", () => {
  it("keeps the paragraphs, bold, headings and links of Word", () => {
    expect(markdownOfHtml(`<html><head><style>p.MsoNormal {margin:0}</style></head><body><!--StartFragment-->
      <h1>The <b>harvest</b><o:p></o:p></h1>
      <p class=MsoNormal><b>Every
      hand</b><b> helped</b>, and the horse was called <b>Captain</b>.<o:p></o:p></p>
      <p class=MsoNormal><o:p>&nbsp;</o:p></p>
      <p class=MsoNormal>See <a href="https://e.org/a_(b)"><span>the [old] mill</span></a>.</p><!--EndFragment--></body></html>`))
      .toBe("### The harvest\n\n**Every hand helped**, and the horse was called **Captain**.\n\nSee [the old mill](https://e.org/a_%28b%29).");
  });
  it("reads the bold of Google Docs, and keeps a list together", () => {
    expect(markdownOfHtml(`<b style="font-weight:normal"><p><span style="font-weight:700">Bread</span><span style="font-weight:400"> and milk</span></p><ul><li><p>one</p></li><li></li><li><p>two</p></li></ul><p>After</p></b>`))
      .toBe("**Bread** and milk\n\n- one\n- two\n\nAfter");
  });
  it("takes no address that could run, and leaves a page without form to its plain text", () => {
    expect(markdownOfHtml(`<p>A <a href="javascript:alert(1)">trap</a></p><script>x</script>`)).toBe("A trap");
    expect(markdownOfHtml(`<div style="font-family:monospace"><div>code **as typed**</div></div>`)).toBe("");
    expect(markdownOfHtml(`<img src="x.png">`)).toBe("");
  });
});
