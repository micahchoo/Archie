import { describe, it, expect } from "vitest";
import { sanitizeHtml, renderMarkdown } from "./sanitize.js";
import { stripMarkdown } from "./strip-markdown.js";

// Body sanitization (CONTEXT named cut §151; gate: before the first user-authored-HTML exhibit).
// Note bodies may be HTML/markdown; render through this. Donor: field-studio sanitize*.

describe("sanitizeHtml", () => {
  it("keeps safe formatting markup", () => {
    expect(sanitizeHtml("<p>A <strong>bold</strong> <em>note</em></p>")).toBe("<p>A <strong>bold</strong> <em>note</em></p>");
  });
  it("strips <script> entirely", () => {
    expect(sanitizeHtml('<b>hi</b><script>alert(1)</script>')).toBe("<b>hi</b>");
  });
  it("strips event-handler attributes (onerror/onclick)", () => {
    const out = sanitizeHtml('<img src="x" onerror="alert(1)"><b onclick="evil()">t</b>');
    expect(out).not.toContain("onerror");
    expect(out).not.toContain("onclick");
  });
  it("keeps safe links and their text", () => {
    const out = sanitizeHtml('<a href="https://example.org">link</a>');
    expect(out).toContain("https://example.org");
    expect(out).toContain("link");
  });
  it("unwraps an anchor whose href was stripped — no dead, link-colored link (javascript:)", () => {
    expect(sanitizeHtml('<a href="javascript:evil()">click</a>')).toBe("click");
  });
  it("returns empty string for empty / non-string input", () => {
    expect(sanitizeHtml("")).toBe("");
    expect(sanitizeHtml(undefined as unknown as string)).toBe("");
  });
});

describe("renderMarkdown", () => {
  it("renders bold + emphasis markdown to HTML", () => {
    const out = renderMarkdown("**A herbal-quire folio.** A single _composite_ plant.");
    expect(out).toContain("<strong>A herbal-quire folio.</strong>");
    expect(out).toContain("<em>composite</em>");
  });
  it("sanitizes — markdown cannot smuggle script", () => {
    const out = renderMarkdown("ok <script>alert(1)</script> [x](javascript:alert(1))");
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("javascript:");
  });
  it("degrades a stray un-rewritten internal `archie:` cite to plain text (defense in depth)", () => {
    // After Bug 1+3 no production path feeds a raw archie: ref here, but if one slips through it must
    // read as honest text, not a dead link-colored anchor (the original 'renders nothing special' symptom).
    const out = renderMarkdown("See [the target](archie:bidar/#/a/abc123).");
    expect(out).toContain("the target"); // label survives as text
    expect(out).not.toContain("archie:"); // internal scheme never reaches display
    expect(out).not.toContain("<a"); // unwrapped — no dead anchor element
  });
  it("keeps an empty line between two paragraphs, and leaves lists, headings and code as they were", () => {
    expect(renderMarkdown("One.\n\n**Two.**\n\n\nThree.  \nA line.")).toBe("One.<br><br><strong>Two.</strong><br><br>Three.<br>A line.");
    expect(renderMarkdown("### Head\n\nText\n\n- a\n- b")).toBe("<h3>Head</h3>Text<br><ul><li>a</li><li>b</li></ul>");
    expect(renderMarkdown("```\na\n\nb\n```")).toContain("a\n\nb");
  });

  it.each([
    ["a file name", "See scan_0042_final.tif, DSC_1000 and DSC_1001.", "See scan_0042_final.tif, DSC_1000 and DSC_1001."],
    ["a name with accents", "été_1887_été", "été_1887_été"],
    ["a mark without a pair", "_a and b_c, 1 _ 2 _ 3", "_a and b_c, 1 _ 2 _ 3"],
    ["a bare address", "https://x.org/_old_/a_b_c?q=_d_, and more", "https://x.org/_old_/a_b_c?q=_d_, and more"],
    ["a link", "[DSC_1_b](https://x.org/_old_/a_b_c)", '<a href="https://x.org/_old_/a_b_c">DSC_1_b</a>'],
    ["a picture", "![my_old_map](https://x.org/_a_/my_old_map.jpg)", '<img src="https://x.org/_a_/my_old_map.jpg" alt="my_old_map">'],
    ["a link in HTML", '<a href="https://x.org/_a_/b_c_d">it</a>', '<a href="https://x.org/_a_/b_c_d">it</a>'],
    ["code", "`_a_ b_c_d`", "<code>_a_ b_c_d</code>"],
    ["a list", "- DSC_1_a\n- _old_", "<ul><li>DSC_1_a</li><li><em>old</em></li></ul>"],
  ])("keeps the underscores of %s", (_, md, html) => expect(renderMarkdown(md)).toBe(html));
  it.each([
    ["_old_ and (_sic_), _DSC_1000_.", "<em>old</em> and (<em>sic</em>), <em>DSC_1000</em>."],
    ["__very__ _one __in__ one_", "<strong>very</strong> <em>one <strong>in</strong> one</em>"],
    ["___both___ and **_both_**", "<strong><em>both</em></strong> and <strong><em>both</em></strong>"],
    ["_see https://x.org/a_b_", "<em>see https://x.org/a_b</em>"],
    ["_two\nlines_", "<em>two<br>lines</em>"],
  ])("a pair of underscores round words still marks them: %s", (md, html) => expect(renderMarkdown(md)).toBe(html));

  it("ends a line where the author ended it, as in a letter or a poem", () => {
    expect(renderMarkdown("Dear Anna,\nthe **bell**\r\nis cracked.\n\nYours,\nT.")).toBe("Dear Anna,<br>the <strong>bell</strong><br>is cracked.<br><br>Yours,<br>T.");
    expect(renderMarkdown("> one\n> two")).toBe("<blockquote>one<br>two</blockquote>");
    expect(renderMarkdown("| a | b |\n| 1 | 2 |")).toBe("| a | b |<br>| 1 | 2 |");
  });
  it("adds no line round a heading, a list or code", () => {
    expect(renderMarkdown("### Head\nText\n- a\n- b\nEnd")).toBe("<h3>Head</h3>Text<ul><li>a</li><li>b</li></ul>\nEnd");
    expect(renderMarkdown("Text\n\n```\na\nb\n```")).toContain(">a\nb<");
    expect(renderMarkdown("One  \nTwo<br>\nThree")).toBe("One<br>Two<br>\nThree");
  });
  // Enter in the story makes an empty line, so every list that was typed there has one between its points.
  it("makes one list of points with only empty lines between them", () => {
    expect(renderMarkdown("1. one\n\n2. two\n \n\n3. three")).toBe("<ol><li>one</li><li>two</li><li>three</li></ol>");
    expect(renderMarkdown("- one\r\n\r\n- two\r\n\r\n- three")).toBe("<ul><li>one</li><li>two</li><li>three</li></ul>");
    expect(renderMarkdown("- one\n\n1. first")).toBe("<ul><li>one</li></ul><br><ol><li>first</li></ol>");
    expect(renderMarkdown("- one\n\n* other")).toBe("<ul><li>one</li></ul><br><ul><li>other</li></ul>");
    expect(renderMarkdown("> one\n\n> two")).toBe("<blockquote>one</blockquote><br><blockquote>two</blockquote>");
    expect(renderMarkdown("```\n1. one\n\n2. two\n```")).toContain(">1. one\n\n2. two<");
  });
  it("counts on from the number that the author wrote", () => {
    expect(renderMarkdown("1. one\n\nWhy it is so.\n\n2. two\n3. three")).toBe('<ol><li>one</li></ol><br><br>Why it is so.<br><ol start="2"><li>two</li><li>three</li></ol>');
    expect(renderMarkdown("```\n2. two\n```")).toContain(">2. two<");
    expect(renderMarkdown("In\n2. two `2. x` 7. y")).toContain('<ol start="2"><li>two <code>2. x</code> 7. y</li></ol>');
  });
  it("leaves a text that is written in HTML to its own tags", () => {
    expect(renderMarkdown("<p>one\ntwo</p>\n<table>\n<tr><td>1</td></tr>\n</table>")).not.toContain("<br>");
  });

  it("returns empty string for empty / non-string input", () => {
    expect(renderMarkdown("")).toBe("");
    expect(renderMarkdown(undefined as unknown as string)).toBe("");
  });
});

describe("stripMarkdown", () => {
  it("strips emphasis + heading markers to plain text", () => {
    expect(stripMarkdown("**Bold.** A _note_ on `code` and #1.")).toBe("Bold. A note on code and 1.");
  });
  it("keeps link text, drops the url", () => {
    expect(stripMarkdown("see [the catalog](https://example.org)")).toBe("see the catalog");
  });
  it("returns empty string for non-string input", () => {
    expect(stripMarkdown(undefined as unknown as string)).toBe("");
  });
});
