// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { passageMarkdown, passageNodes } from "./passage-text.js";

const through = (markdown: string) => { const el = document.createElement("div"); el.append(...passageNodes(markdown)); return el; };

describe("a passage, written in place", () => {
  it("comes back as it was, with its marks, links and paragraphs", () => {
    const text = "A **bold** claim.\n\nSee [the leaf](archie:book/#/o/1), [a site](https://example.org/x) and ![a picture](p.png).\n- one\n- two";
    expect(passageMarkdown(through(text))).toBe(text);
  });
  it("shows a link by its name", () => {
    expect(through("See [the leaf](archie:book/#/o/1).").textContent).toBe("See the leaf.");
  });
  it("gives a link no address that could run, and keeps the text as it was", () => {
    const text = "[a](javascript:alert`1`) [b](https://example.org/x) [c](archie:book/)", el = through(text);
    expect([...el.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["#", "https://example.org/x", "archie:book/"]);
    expect(passageMarkdown(el)).toBe(text);
  });
  it("reads the lines that a browser makes, and drops the empty ones at the end", () => {
    const el = document.createElement("div");
    el.innerHTML = "One<br>Two<div>Three</div><br><br>";
    expect(passageMarkdown(el)).toBe("One\nTwo\nThree");
  });
  it("counts a line as a visitor sees it, whichever elements the browser made for it", () => {
    const el = document.createElement("div");
    for (const [html, text] of [
      ["one<div><br></div><div>two</div>", "one\n\ntwo"],
      ["<div>one</div>two", "one\ntwo"],
      ["one<br><div>two</div>", "one\ntwo"],
      ["<div>one<br><br></div><div>two</div>", "one\n\ntwo"],
      ["<div><div>one</div></div><div>two</div>", "one\ntwo"],
    ]) { el.innerHTML = html!; expect(passageMarkdown(el), html).toBe(text); }
  });
  it("drops a link whose name was deleted", () => {
    const el = through("See [x](archie:a) here");
    el.querySelector("a")!.textContent = "";
    expect(passageMarkdown(el)).toBe("See  here");
  });
});
