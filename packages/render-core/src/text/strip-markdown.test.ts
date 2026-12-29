import { describe, expect, it } from "vitest";
import { stripMarkdown } from "./strip-markdown.js";

describe("stripMarkdown", () => {
  it.each([
    ["Compare DSC_1000 with scan_0042_final.tif", "Compare DSC_1000 with scan_0042_final.tif"],
    ["_private and x_y stay", "_private and x_y stay"],
    ["a _ b _ c", "a _ b _ c"],
    ["été_1887_été", "été_1887_été"],
  ])("keeps an underscore that marks nothing: %s", (md, text) => expect(stripMarkdown(md)).toBe(text));
  it.each([
    ["an _old_ map", "an old map"],
    ["a __very old__ map, (_sic_)", "a very old map, (sic)"],
    ["___both___ and **_both_** and _one __in__ one_", "both and both and one in one"],
    ["_two\nlines_ of [_DSC_1000_](https://x/a_b_c)", "two lines of DSC_1000"],
  ])("takes away a pair that marks words: %s", (md, text) => expect(stripMarkdown(md)).toBe(text));
});
