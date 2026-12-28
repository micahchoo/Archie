import { describe, expect, it } from "vitest";
import { cssImage, renderMarkdown, safeColour } from "../index.js";

describe("safeColour", () => {
  it.each(["#3a6b4c", "#6F4FD8", "#abc", "#abcd", "#3a6b4c80", "teal", "RebeccaPurple", "rgb(58, 107, 76)", "rgba(58,107,76,.5)",
    "rgb(58 107 76 / 50%)", "hsl(120deg 30% 40%)", "oklch(0.6 0.1 -20)"])("keeps %s", (colour) => {
    expect(safeColour(colour)).toBe(colour);
  });
  it("keeps a colour without the space around it", () => { expect(safeColour(" #abc\n")).toBe("#abc"); });
  it.each(["red;background:url(https://tracker.test/a.png)", "red;position:fixed;inset:0", "url(https://tracker.test/a.png)", "var(--ink)",
    "rgb(var(--x) 1 2)", "rgb(1 2 3);color:red", "rgb(1,2,3)}", "#abcde", "#12345g", "red/**/", "inherit", "blurple", "constructor", "", "rgb(1 2)",
    `#fff${" ".repeat(100)}`, 7, null, {}])("refuses %s", (colour) => {
    expect(safeColour(colour)).toBeUndefined();
  });
});

describe("cssImage", () => {
  it("keeps an address one address", () => {
    expect(cssImage("https://a.test/x (1).png?a=b;c")).toBe('url("https://a.test/x (1).png?a=b;c")');
    expect(cssImage('data:,x"),url("https://tracker.test/a.png')).toBe('url("data:,x%22),url(%22https://tracker.test/a.png")');
    expect(cssImage("a\\\n")).toBe('url("a%5C%0A")');
  });
});

describe("a note's words", () => {
  it("cannot bring styles", () => {
    const html = renderMarkdown('<p style="position:fixed;inset:0;background:url(https://tracker.test/a.png)">Words</p><style>*{display:none}</style>');
    expect(html).toContain("Words");
    expect(html).not.toMatch(/style|tracker/);
  });
});
