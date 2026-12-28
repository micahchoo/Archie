import { describe, expect, it } from "vitest";
import { isHttpUrl } from "./http-url.js";

describe("an address that may become a link", () => {
  it.each([
    ["https://example.org/x", true],
    ["http://creativecommons.org/licenses/by/4.0/", true],
    ["HTTPS://EXAMPLE.ORG", true],
    ["  https://example.org ", true],
    ["javascript:alert(1)", false],
    ["JavaScript:alert(1)", false],
    [" \u0001javascript:alert(1)", false],
    ["java\nscript:alert(1)", false],
    ["java\tscript:alert(1)", false],
    ["javascript://example.org/%0Aalert(1)", false],
    ["data:text/html,<script>alert(1)</script>", false],
    ["vbscript:x", false],
    ["blob:https://example.org/1", false],
    ["file:///etc/passwd", false],
    ["//example.org", false],
    ["example.org", false],
    ["Public domain, we think", false],
    ["", false],
    [undefined, false],
    [{ href: "https://example.org" }, false],
  ])("%j: %s", (value, link) => { expect(isHttpUrl(value)).toBe(link); });
});
